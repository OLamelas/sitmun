import { Observable, Subscription } from 'rxjs';
import type { FieldQueryResponse } from '../services/wfs-field-query.service';
import type { AttributeInput } from './feature-attribute-draft';
import { InvalidQueryInputError, QueryResponseFormatError, QueryScalar, queryObject, queryPath, queryRows, queryScalar } from './wfs-field-query-response';

export interface WfsQueryInput {
  parameter: string;
  fromField?: string;
  fromSearch?: boolean;
  coordinate?: 'x' | 'y' | 'crs';
  crs?: string;
}

export interface WfsQueryBinding {
  field: string;
  queryTaskId: number;
  inputs: WfsQueryInput[];
  trigger: {
    mode: 'manual' | 'onOpen' | 'onDependencyChange' | 'debounce';
    watchFields?: string[];
    watchGeometry?: boolean;
    minLength?: number;
    delayMs?: number;
  };
  result: {
    mode: 'show' | 'select' | 'fill';
    itemsPath: string;
    valuePath?: string;
    labelPath?: string;
    targetField?: string;
    displayPaths?: string[];
  };
}

export interface WfsComparisonSource {
  label: string;
  queryTaskId: number;
  inputs: WfsQueryInput[];
  itemsPath: string;
  keyPath: string;
  countPath?: string;
  columns: {label: string; path: string}[];
}

export interface WfsComparisonPanel {
  title: string;
  trigger?: WfsQueryBinding['trigger'];
  left: WfsComparisonSource;
  right: WfsComparisonSource;
  actions?: WfsComparisonAction[];
}

export interface WfsComparisonAction {
  label: string;
  taskId: number;
  source: 'left' | 'right';
  maxItems: number;
  parameters: Record<string, string>;
  reconciliation?: WfsComparisonSource;
}

export interface WfsFieldQueries {
  version: 1;
  cartographyId: number;
  featureType: string;
  bindings: WfsQueryBinding[];
  panels?: WfsComparisonPanel[];
  /** Legacy single panel; read only so previously saved configurations keep working. */
  panel?: WfsComparisonPanel;
}

/** Panels of a configuration, including the legacy single-panel shape. */
export function wfsPanels(config: WfsFieldQueries | undefined): WfsComparisonPanel[] {
  if (!config) return [];
  return config.panels ?? (config.panel ? [config.panel] : []);
}

export interface WfsQueryInputs {
  field(identity: string): QueryScalar | undefined;
  coordinate(input: WfsQueryInput): QueryScalar | undefined;
}

interface DraftPort extends WfsQueryInputs {
  geometry?(): string | undefined;
  read(id: number, inputs: Record<string, QueryScalar>): Observable<FieldQueryResponse>;
  scope(id: number): 'SQL' | 'API' | undefined;
  normalize(target: string, value: QueryScalar): string | undefined;
  currentTarget(target: string): AttributeInput | undefined;
  assign(target: string, value: string): void;
  notify(): void;
}

interface Slot {
  binding: WfsQueryBinding;
  search: string;
  status: 'idle' | 'waiting' | 'loading' | 'empty' | 'ready' | 'invalidResponse' | 'error' | 'ambiguous';
  options: {label: QueryScalar; value: string}[];
  selectedIndex: number;
  rows: QueryScalar[][];
  rejected: number;
  truncated: boolean;
  confirmation?: {value: string; previous: AttributeInput};
  pending: boolean;
  edited: boolean;
  original?: (QueryScalar | undefined)[];
  previous?: (QueryScalar | undefined)[];
  originalGeometry?: string;
  previousGeometry?: string;
  request?: Subscription;
}

const MAX_OPTIONS = 200;

export function queryInputValues(inputs: readonly WfsQueryInput[], context: WfsQueryInputs, search?: string) {
  return inputs.map((input) => {
    const value = input.fromField ? context.field(input.fromField)
      : input.fromSearch ? search : context.coordinate(input);
    return typeof value === 'string' && !value.trim() ? undefined : value;
  });
}

export function queryParameters(inputs: readonly WfsQueryInput[], values: readonly (QueryScalar | undefined)[]) {
  if (values.some((value) => value === undefined)) return undefined;
  return Object.fromEntries(inputs.map((input, index) => [input.parameter, values[index]!]));
}

/** Owned by one visible draft. Responses and confirmations die with the draft or their inputs. */
export class WfsFieldQueryDraft {
  private readonly slots: Slot[];
  private updating = false;
  private enabled = true;

  constructor(bindings: readonly WfsQueryBinding[], private readonly port: DraftPort) {
    this.slots = bindings.map((binding) => ({
      binding, search: '', status: 'idle', options: [], selectedIndex: -1, rows: [], rejected: 0, truncated: false,
      pending: false, edited: false
    }));
  }

  state(field: string): Slot | undefined {
    return this.slots.find((slot) => slot.binding.field === field);
  }

  pending(target: string): boolean {
    return this.slots.some((slot) => slot.binding.result.targetField === target && slot.pending);
  }

  targetEdited(target: string): void {
    for (const slot of this.slots.filter((item) => item.binding.result.targetField === target)) {
      slot.edited = true;
      slot.confirmation = undefined;
      slot.selectedIndex = -1;
    }
  }

  search(field: string, text: string): void {
    const slot = this.state(field);
    if (!slot || !this.enabled) return;
    slot.search = text;
    this.update();
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return;
    this.enabled = enabled;
    if (!enabled) this.slots.forEach((slot) => this.clear(slot));
  }

  update(): void {
    if (this.updating || !this.enabled) return;
    const runs = new Set<Slot>();
    this.updating = true;
    try {
      // Bindings may be listed in any order. At most one pass per edge is needed
      // to propagate target changes through a validated acyclic graph.
      for (let pass = 0; pass <= this.slots.length; pass++) {
        if (!this.slots.map((slot) => this.updateSlot(slot, runs)).some(Boolean)) break;
      }
    } finally {
      this.updating = false;
    }
    for (const slot of runs) this.schedule(slot);
    this.port.notify();
  }

  private updateSlot(slot: Slot, runs: Set<Slot>): boolean {
    const { inputs, result, trigger } = slot.binding;
    const values = queryInputValues(inputs, this.port, slot.search);
    const previous = slot.previous;
    const changed = inputs.map((_input, index) => values[index] !== previous?.[index]);
    const geometry = inputs.some((input) => input.coordinate) ? this.port.geometry?.() : undefined;
    const geometryChanged = !!previous && geometry !== slot.previousGeometry;
    if (previous && !changed.some(Boolean) && !geometryChanged) return false;
    if (!previous) slot.originalGeometry = geometry;
    slot.original ??= values;
    slot.previous = values;
    slot.previousGeometry = geometry;
    this.clear(slot);
    if (!queryParameters(inputs, values)) slot.status = 'waiting';
    if (previous && result.mode === 'select' && result.targetField
      && (geometryChanged || inputs.some((input, index) => !input.fromSearch && changed[index]))) {
      const original = slot.originalGeometry === geometry &&
        values.every((value, index) => value === slot.original![index] || inputs[index].fromSearch);
      slot.pending = !original || slot.edited;
    }
    if ((!previous && (trigger.mode === 'onOpen' || trigger.mode === 'onDependencyChange')) ||
        trigger.mode === 'debounce' ||
        (trigger.mode === 'onDependencyChange' && (geometryChanged && trigger.watchGeometry ||
          inputs.some((input, index) => changed[index]
            && (input.fromField ? trigger.watchFields?.includes(input.fromField) : input.coordinate && trigger.watchGeometry))))) {
      runs.add(slot);
    }
    return true;
  }

  private schedule(slot: Slot): void {
    const trigger = slot.binding.trigger;
    if (trigger.mode !== 'debounce') {
      this.execute(slot.binding.field);
      return;
    }
    if (slot.search.trim().length < (trigger.minLength ?? 1)) {
      slot.status = 'waiting';
      return;
    }
    const scheduled = new Subscription();
    slot.request = scheduled;
    const timer = setTimeout(() => {
      if (slot.request === scheduled) this.execute(slot.binding.field);
    }, trigger.delayMs);
    scheduled.add(() => clearTimeout(timer));
  }

  execute(field: string): void {
    const slot = this.state(field);
    if (!slot || !this.enabled) return;
    this.clear(slot);
    const { inputs, queryTaskId } = slot.binding;
    const parameters = queryParameters(inputs, queryInputValues(inputs, this.port, slot.search));
    if (!parameters || slot.binding.trigger.mode === 'debounce' &&
        slot.search.trim().length < (slot.binding.trigger.minLength ?? 1)) {
      slot.status = 'waiting';
    } else {
      const request = new Subscription();
      slot.request = request;
      slot.status = 'loading';
      try {
        request.add(this.port.read(queryTaskId, parameters).subscribe({
          next: (response) => {
            if (slot.request !== request) return;
            this.result(slot, response);
            this.port.notify();
          },
          error: (error: unknown) => {
            if (slot.request !== request) return;
            slot.status = error instanceof QueryResponseFormatError ? 'invalidResponse' : 'error';
            this.port.notify();
          }
        }));
      } catch (error) {
        slot.status = error instanceof InvalidQueryInputError ? 'waiting' : 'error';
      }
    }
    this.port.notify();
  }

  choose(field: string, index: number): void {
    const slot = this.state(field);
    const option = slot?.options[index];
    const target = slot?.binding.result.targetField;
    if (this.enabled && slot?.status === 'ready' && option && target) {
      slot.selectedIndex = index;
      this.assign(slot, option.value);
    }
  }

  confirm(field: string, accepted: boolean): void {
    const slot = this.state(field);
    if (!slot?.confirmation || !slot.binding.result.targetField || !this.enabled) return;
    const { value, previous } = slot.confirmation;
    slot.confirmation = undefined;
    const current = this.port.currentTarget(slot.binding.result.targetField);
    if (accepted && current && current.presence === previous.presence && current.text === previous.text) this.assign(slot, value);
    this.port.notify();
  }

  destroy(): void {
    this.enabled = false;
    this.slots.forEach((slot) => this.clear(slot));
  }

  private assign(slot: Slot, value: string): void {
    const target = slot.binding.result.targetField;
    if (!target) return;
    slot.pending = false;
    slot.edited = true;
    this.port.assign(target, value);
    this.update();
  }

  private clear(slot: Slot): void {
    slot.request?.unsubscribe();
    slot.request = undefined;
    slot.confirmation = undefined;
    slot.rows = [];
    slot.options = [];
    slot.selectedIndex = -1;
    slot.truncated = false;
    slot.rejected = 0;
    slot.status = 'idle';
  }

  private result(slot: Slot, response: FieldQueryResponse): void {
    const result = slot.binding.result;
    try {
      if (result.mode === 'fill') {
        this.fill(slot, response);
        return;
      }
      const rows = queryRows(response.body, result.itemsPath);
      slot.truncated = response.truncated || rows.length > MAX_OPTIONS;
      for (const row of rows.slice(0, MAX_OPTIONS)) {
        try {
          if (result.mode === 'show') {
            slot.rows.push(result.displayPaths!.map((path) => queryScalar(row, path)));
          } else {
            const value = this.port.normalize(result.targetField!, queryScalar(row, result.valuePath!));
            const label = queryScalar(row, result.labelPath!);
            if (value === undefined) throw new Error('invalidValue');
            slot.options.push({value, label});
          }
        } catch { slot.rejected++; }
      }
      slot.status = !rows.length ? 'empty' : slot.rows.length || slot.options.length ? 'ready' : 'invalidResponse';
    } catch {
      slot.status = 'invalidResponse';
    }
  }

  private fill(slot: Slot, response: FieldQueryResponse): void {
    const { itemsPath, valuePath, targetField } = slot.binding.result;
    if (response.truncated) {
      slot.status = 'ambiguous';
      return;
    }
    let row: Record<string, unknown>;
    if (this.port.scope(slot.binding.queryTaskId) === 'SQL') {
      const rows = queryRows(response.body, itemsPath);
      if (!rows.length) {
        slot.status = 'empty';
        return;
      }
      if (rows.length !== 1) {
        slot.status = 'ambiguous';
        return;
      }
      row = rows[0];
    } else if (this.port.scope(slot.binding.queryTaskId) === 'API') {
      const node = queryPath(response.body, itemsPath);
      if (node === null) {
        slot.status = 'empty';
        return;
      }
      if (Array.isArray(node)) {
        slot.status = 'ambiguous';
        return;
      }
      row = queryObject(node, '');
    } else {
      slot.status = 'invalidResponse';
      return;
    }
    const value = this.port.normalize(targetField!, queryScalar(row, valuePath!));
    if (value === undefined) throw new Error('invalidValue');
    slot.status = 'ready';
    const previous = this.port.currentTarget(targetField!);
    if (previous?.presence === 'value' && previous.text === value) return;
    if (previous !== undefined) slot.confirmation = {value, previous};
    else this.assign(slot, value);
  }
}
