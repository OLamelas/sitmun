import { Observable, Subscription } from 'rxjs';
import type { FieldQueryResponse } from '../services/wfs-field-query.service';
import type { AttributeInput } from './feature-attribute-draft';
import { InvalidQueryInputError, QueryResponseFormatError, QueryScalar, queryObject, queryPath, queryRows, queryScalar } from './wfs-field-query-response';
import type { QueryGeometry } from './wfs-query-geometry';

export interface WfsQueryInput {
  parameter: string;
  fromField?: string;
  fromSearch?: boolean;
  coordinate?: 'x' | 'y' | 'crs';
  crs?: string;
}

export interface WfsQueryBinding {
  id: string;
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
    mode: 'select' | 'map' | 'fill';
    itemsPath: string;
    labelPath?: string;
    geometryPath?: string;
    geometryCrs?: string;
    targets: {targetField: string; valuePath: string}[];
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
  version: 2;
  cartographyId: number;
  featureType: string;
  bindings: WfsQueryBinding[];
  panels?: WfsComparisonPanel[];
  /** Legacy single panel; read only so previously saved configurations keep working. */
  panel?: WfsComparisonPanel;
}

export interface LegacyWfsFieldQueries {
  version: 1;
  cartographyId: number;
  featureType: string;
  bindings: Array<Omit<WfsQueryBinding, 'id' | 'result'> & {field: string; result: {
    mode: 'show' | 'select' | 'fill'; itemsPath: string; valuePath?: string; labelPath?: string;
    targetField?: string; displayPaths?: string[];
  }}>;
  panels?: WfsComparisonPanel[];
  panel?: WfsComparisonPanel;
}

export function normalizeWfsFieldQueries(raw: WfsFieldQueries | LegacyWfsFieldQueries, editingTaskId: number): WfsFieldQueries {
  if (raw.version === 2) return raw;
  const bindings = raw.bindings.filter((binding) =>
    (binding.result.mode === 'select' || binding.result.mode === 'fill') &&
    typeof binding.result.targetField === 'string' && typeof binding.result.valuePath === 'string')
    .map((binding) => ({
      id: `legacy-${editingTaskId}-${encodeURIComponent(binding.field)}`,
      queryTaskId: binding.queryTaskId,
      inputs: binding.inputs,
      trigger: binding.trigger,
      result: {
        mode: binding.result.mode as 'select' | 'fill',
        itemsPath: binding.result.itemsPath,
        labelPath: binding.result.mode === 'select' ? binding.result.labelPath : undefined,
        targets: [{targetField: binding.result.targetField!, valuePath: binding.result.valuePath!}]
      }
    }));
  return {version: 2, cartographyId: raw.cartographyId, featureType: raw.featureType, bindings,
    ...(raw.panels?.length ? {panels: [...raw.panels, ...(raw.panel ? [raw.panel] : [])]} : {panel: raw.panel})};
}

/** Panels of a configuration, including the legacy single-panel shape. */
export function wfsPanels(config: WfsFieldQueries | undefined): WfsComparisonPanel[] {
  if (!config) return [];
  const panels = config.panels ?? [];
  return config.panel && !panels.includes(config.panel) ? [...panels, config.panel] : panels.length ? panels : [];
}

export interface WfsComparisonParameters {
  left?: Record<string, QueryScalar>;
  right?: Record<string, QueryScalar>;
}

export interface WfsComparisonSnapshot extends WfsComparisonParameters {
  geometry?: string;
}

export interface WfsComparisonInput extends WfsComparisonSnapshot {
  mode: WfsQueryBinding['trigger']['mode'];
  changedFields: string[];
  geometryChanged: boolean;
}

/** Derives current panel inputs and the fields/geometry that changed since the previous snapshot. */
export function deriveComparisonInput(
  panel: WfsComparisonPanel,
  current: WfsComparisonSnapshot,
  previous?: WfsComparisonSnapshot
): WfsComparisonInput {
  const changedFields = new Set<string>();
  let geometryChanged = false;
  if (previous) {
    for (const side of ['left', 'right'] as const) {
      for (const input of panel[side].inputs) {
        const before = previous[side]?.[input.parameter];
        const after = current[side]?.[input.parameter];
        if (!Object.is(before, after)) {
          if (input.fromField) changedFields.add(input.fromField);
          else if (input.coordinate) geometryChanged = true;
        }
      }
    }
    const usesGeometry = [panel.left, panel.right]
      .some((source) => source.inputs.some((input) => !!input.coordinate));
    if (usesGeometry && previous.geometry !== current.geometry) geometryChanged = true;
  }
  return {mode: panel.trigger?.mode ?? 'manual',
    left: current.left, right: current.right, geometry: current.geometry,
    changedFields: [...changedFields], geometryChanged};
}

export function comparisonInputObserved(panel: WfsComparisonPanel, input: WfsComparisonInput): boolean {
  const trigger = panel.trigger;
  if (trigger?.mode !== 'onDependencyChange') return false;
  return input.changedFields.some((field) => trigger.watchFields?.includes(field))
    || (input.geometryChanged && !!trigger.watchGeometry);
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
  assign(values: {targetField: string; value: string}[]): void;
  selectMap?(bindingId: string, candidates: readonly MapQueryCandidate[]): Observable<number | undefined>;
  parseGeometry?(raw: unknown, sourceCrs?: string): QueryGeometry;
  notify(): void;
}

export interface MapQueryCandidate {
  label: string;
  geometry: QueryGeometry;
  values: {targetField: string; value: string}[];
}

interface Slot {
  binding: WfsQueryBinding;
  search: string;
  status: 'idle' | 'waiting' | 'loading' | 'empty' | 'ready' | 'selecting' | 'invalidResponse' | 'error' | 'ambiguous';
  options: {label: QueryScalar | string; values: {targetField: string; value: string}[]; geometry?: QueryGeometry}[];
  selectedIndex: number;
  rejected: number;
  truncated: boolean;
  confirmation?: {values: {targetField: string; value: string}[]; previous: (AttributeInput | undefined)[]};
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

  constructor(
    bindings: readonly WfsQueryBinding[],
    private readonly port: DraftPort,
    private readonly runInitialTriggers = true
  ) {
    this.slots = bindings.map((binding) => ({
      binding, search: '', status: 'idle', options: [], selectedIndex: -1, rejected: 0, truncated: false,
      pending: false, edited: false
    }));
  }

  state(field: string): Slot | undefined {
    return this.slots.find((slot) => slot.binding.id === field ||
      slot.binding.result.targets.some((target) => target.targetField === field));
  }

  pending(target: string): boolean {
    return this.slots.some((slot) => slot.binding.result.targets.some((item) => item.targetField === target) && slot.pending);
  }

  targetEdited(target: string): void {
    for (const slot of this.slots.filter((item) => item.binding.result.targets.some((destination) => destination.targetField === target))) {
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
    if (previous && (result.mode === 'select' || result.mode === 'map') && result.targets.length
      && (geometryChanged || inputs.some((input, index) => !input.fromSearch && changed[index]))) {
      const original = slot.originalGeometry === geometry &&
        values.every((value, index) => value === slot.original![index] || inputs[index].fromSearch);
      slot.pending = !original || slot.edited;
    }
    if ((!previous && this.runInitialTriggers &&
          (trigger.mode === 'onOpen' || trigger.mode === 'onDependencyChange' || trigger.mode === 'debounce')) ||
        (previous && trigger.mode === 'debounce') ||
        (previous && trigger.mode === 'onDependencyChange' && (geometryChanged && trigger.watchGeometry ||
          inputs.some((input, index) => changed[index]
            && (input.fromField ? trigger.watchFields?.includes(input.fromField) : input.coordinate && trigger.watchGeometry))))) {
      runs.add(slot);
    }
    return true;
  }

  private schedule(slot: Slot): void {
    const trigger = slot.binding.trigger;
    if (trigger.mode !== 'debounce') {
      this.execute(slot.binding.id);
      return;
    }
    if (slot.search.trim().length < (trigger.minLength ?? 1)) {
      slot.status = 'waiting';
      return;
    }
    const scheduled = new Subscription();
    slot.request = scheduled;
    const timer = setTimeout(() => {
      if (slot.request === scheduled) this.execute(slot.binding.id);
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
    if (this.enabled && slot?.status === 'ready' && option) {
      slot.selectedIndex = index;
      this.assign(slot, option.values);
    }
  }

  chooseMap(field: string): void {
    const slot = this.state(field);
    if (!slot || slot.binding.result.mode !== 'map') return;
    this.beginMapPick(slot);
  }

  private beginMapPick(slot: Slot): void {
    if (slot.status !== 'ready' || slot.binding.result.mode !== 'map' || !this.port.selectMap) return;
    const candidates = slot.options.flatMap((option) => option.geometry
      ? [{label: String(option.label), geometry: option.geometry, values: option.values}] : []);
    if (!candidates.length) return;
    const request = slot.request;
    slot.status = 'selecting';
    slot.request?.add(this.port.selectMap(slot.binding.id, candidates).subscribe((index) => {
      if (slot.request !== request || !this.enabled) return;
      if (index === undefined) {
        slot.status = 'ready';
        this.port.notify();
        return;
      }
      if (!candidates[index]) return;
      this.assign(slot, candidates[index].values);
      this.clear(slot);
      this.port.notify();
    }));
    this.port.notify();
  }

  confirm(field: string, accepted: boolean): void {
    const slot = this.state(field);
    if (!slot?.confirmation || !this.enabled) return;
    const { values, previous } = slot.confirmation;
    slot.confirmation = undefined;
    const unchanged = slot.binding.result.targets.every((target, index) => {
      const current = this.port.currentTarget(target.targetField);
      const old = previous[index];
      return current === undefined ? old === undefined : old !== undefined &&
        current.presence === old.presence && current.text === old.text;
    });
    if (accepted && unchanged) this.assign(slot, values);
    this.port.notify();
  }

  destroy(): void {
    this.enabled = false;
    this.slots.forEach((slot) => this.clear(slot));
  }

  private assign(slot: Slot, values: {targetField: string; value: string}[]): void {
    slot.pending = false;
    slot.edited = true;
    this.port.assign(values);
    this.update();
  }

  private clear(slot: Slot): void {
    slot.request?.unsubscribe();
    slot.request = undefined;
    slot.confirmation = undefined;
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
          const values = result.targets.map((target) => {
            const value = this.port.normalize(target.targetField, queryScalar(row, target.valuePath));
            if (value === undefined) throw new Error('invalidValue');
            return {targetField: target.targetField, value};
          });
          if (result.mode === 'map') {
            const sourceCrs = result.geometryCrs;
            // Geometry parsing/projection is provided by the owning form, where
            // the active map CRS and projection registry are known.
            const projected = this.port.parseGeometry?.(queryPath(row, result.geometryPath!), sourceCrs);
            const label = result.labelPath ? queryScalar(row, result.labelPath)
              : values.map((item) => `${item.targetField}: ${item.value}`).join(' · ');
            slot.options.push({values, label, geometry: projected});
          } else {
            slot.options.push({values, label: queryScalar(row, result.labelPath!)});
          }
        } catch { slot.rejected++; }
      }
      slot.status = !rows.length ? 'empty' : slot.options.length ? 'ready' : 'invalidResponse';
      if (result.mode === 'map' && slot.status === 'ready') this.beginMapPick(slot);
    } catch {
      slot.status = 'invalidResponse';
    }
  }

  private fill(slot: Slot, response: FieldQueryResponse): void {
    const { itemsPath, targets } = slot.binding.result;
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
    const values = targets.map((target) => {
      const value = this.port.normalize(target.targetField, queryScalar(row, target.valuePath));
      if (value === undefined) throw new Error('invalidValue');
      return {targetField: target.targetField, value};
    });
    slot.status = 'ready';
    const previous = targets.map((target) => this.port.currentTarget(target.targetField));
    const overwrites = values.some((item, index) => {
      const current = previous[index];
      return current !== undefined && !(current.presence === 'value' && current.text === item.value);
    });
    if (!overwrites) {
      const changed = values.filter((item, index) => {
        const current = previous[index];
        return current === undefined || current.presence !== 'value' || current.text !== item.value;
      });
      if (changed.length) this.assign(slot, changed);
    } else {
      slot.confirmation = {values, previous};
    }
  }
}
