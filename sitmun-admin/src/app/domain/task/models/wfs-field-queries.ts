import type {WfsAttributeSchema, WfsPermissionRow} from './wfs-attribute-policy';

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

export interface WfsQuerySource {
  label: string;
  queryTaskId: number;
  inputs: WfsQueryInput[];
  itemsPath: string;
  keyPath: string;
  countPath?: string;
  columns: {label: string; path: string}[];
}

export interface WfsQueryAction {
  label: string;
  taskId: number;
  source: 'left' | 'right';
  maxItems: number;
  parameters: Record<string, string>;
  reconciliation?: WfsQuerySource;
  checks?: Record<string, string>;
}

export interface WfsQueryPanel {
  title: string;
  trigger?: WfsQueryTrigger;
  left: WfsQuerySource;
  right: WfsQuerySource;
  actions?: WfsQueryAction[];
}
export type WfsQueryTrigger = WfsQueryBinding['trigger'];
/** Builds a configuration keeping the given bindings and panels, or null when both are empty. */
export function wfsConfigWith(cartographyId: number | null, featureType: string | undefined,
    bindings: WfsQueryBinding[], panels: WfsQueryPanel[]): WfsFieldQueries | null {
  if (!cartographyId || featureType === undefined) return null;
  if (!bindings.length && !panels.length) return null;
  const config: WfsFieldQueries = {version: 2, cartographyId, featureType, bindings};
  if (panels.length) config.panels = panels;
  return config;
}

export interface WfsFieldQueries {
  version: 2;
  cartographyId: number;
  featureType: string;
  bindings: WfsQueryBinding[];
  panels?: WfsQueryPanel[];
  /** Legacy single panel; read only so previously saved configurations keep working. */
  panel?: WfsQueryPanel;
}

function samePanel(first: WfsQueryPanel, second: WfsQueryPanel): boolean {
  return first === second || JSON.stringify(first) === JSON.stringify(second);
}

/** Panels of a configuration, including the legacy single-panel shape without duplicates. */
export function wfsPanels(config: WfsFieldQueries | undefined): WfsQueryPanel[] {
  if (!config) return [];
  const panels = config.panels ?? [];
  if (!config.panel) return [...panels];
  return panels.some((panel) => samePanel(panel, config.panel!))
    ? [...panels] : [...panels, config.panel];
}

/** Assignment confirmed in the picker but not yet configured. Admin draft state only. */
export interface WfsPendingQuery { field: string; queryTaskId: number; taskName: string; }

export function readWfsPendingQueries(raw: unknown): WfsPendingQuery[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry): entry is WfsPendingQuery => !!entry && typeof entry.field === 'string'
    && Number.isInteger(entry.queryTaskId) && typeof entry.taskName === 'string');
}

export function withoutPendingQuery(pending: readonly WfsPendingQuery[], field: string): WfsPendingQuery[] {
  return pending.filter((entry) => entry.field !== field);
}

export interface WfsQueryTask {
  id: number;
  name: string;
  scope: 'SQL' | 'API';
  parameters: {name: string; required: boolean; dataType: string}[];
}

export type WfsWriteTask = Omit<WfsQueryTask, 'scope'>;

function legacyBindingId(taskId: number | undefined, field: string): string {
  let hash = 2166136261;
  for (const character of `${taskId ?? 0}:${field}`) {
    hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  }
  return `legacy-${taskId ?? 0}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function readWfsFieldQueries(raw: unknown, editingTaskId?: number): WfsFieldQueries | undefined {
  const config = raw as (Omit<Partial<WfsFieldQueries>, 'version'> & {version?: number; bindings?: unknown[]}) | undefined;
  if ((config?.version !== 1 && config?.version !== 2) || !Number.isInteger(config.cartographyId) ||
      typeof config.featureType !== 'string' || !Array.isArray(config.bindings)) return undefined;
  let bindings: WfsQueryBinding[];
  if (config.version === 1) {
    bindings = config.bindings.flatMap((entry) => {
      const legacy = entry as {field?: string; queryTaskId?: number; inputs?: WfsQueryInput[]; trigger?: WfsQueryBinding['trigger'];
        result?: {mode?: string; itemsPath?: string; valuePath?: string; labelPath?: string; targetField?: string}};
      if (!legacy || !legacy.result || !['select', 'fill'].includes(legacy.result.mode ?? '')
          || typeof legacy.field !== 'string' || !Number.isInteger(legacy.queryTaskId)) return [];
      return [{id: legacyBindingId(editingTaskId, legacy.field),
        queryTaskId: legacy.queryTaskId!, inputs: legacy.inputs ?? [], trigger: legacy.trigger!,
        result: {mode: legacy.result.mode as 'select' | 'fill', itemsPath: legacy.result.itemsPath ?? '',
          ...(legacy.result.mode === 'select' ? {labelPath: legacy.result.labelPath} : {}),
          targets: [{targetField: legacy.result.targetField ?? '', valuePath: legacy.result.valuePath ?? ''}]}}];
    });
  } else {
    bindings = config.bindings as WfsQueryBinding[];
  }
  if (bindings.some((binding) => !binding || typeof binding.id !== 'string' || !binding.id
      || !Number.isInteger(binding.queryTaskId) || !validInputs(binding.inputs) || !binding.trigger || !binding.result
      || !['select', 'map', 'fill'].includes(binding.result.mode) || !Array.isArray(binding.result.targets)
      || binding.result.targets.some((target) => !target || typeof target.targetField !== 'string'
        || !validPath(target.valuePath))
      || binding.result.mode === 'map' && (!validPath(binding.result.geometryPath)
        || binding.result.geometryCrs !== undefined && !/^EPSG:[1-9]\d{0,6}$/.test(binding.result.geometryCrs))
      || binding.result.mode !== 'map' && (binding.result.geometryPath !== undefined || binding.result.geometryCrs !== undefined))) return undefined;
  if (config.panels !== undefined && (!Array.isArray(config.panels) || config.panels.length > 16
      || config.panels.some((panel) => !validPanel(panel)))) return undefined;
  if (config.panel && !validPanel(config.panel)) return undefined;
  const panels = config.panels ?? [];
  const mergedPanels = config.panels !== undefined || config.panel
    ? [...panels, ...(config.panel && !panels.some((panel) => samePanel(panel, config.panel!))
      ? [config.panel] : [])]
    : undefined;
  const normalized = {...config, version: 2, bindings,
    ...(mergedPanels ? {panels: mergedPanels} : {})} as WfsFieldQueries;
  delete normalized.panel;
  return normalized;
}

function validPanel(panel: WfsQueryPanel): boolean {
  return !!panel && typeof panel.title === 'string'
    && [panel.left, panel.right].every((source) => source && typeof source.label === 'string'
      && Number.isInteger(source.queryTaskId) && validInputs(source.inputs) && Array.isArray(source.columns)
      && source.columns.every((column) => column && typeof column.label === 'string')
      && typeof source.itemsPath === 'string' && typeof source.keyPath === 'string')
    && (panel.actions === undefined || Array.isArray(panel.actions) && panel.actions.length <= 8
      && panel.actions.every((action) => action && typeof action.label === 'string'
        && Number.isInteger(action.taskId) && !!action.parameters && typeof action.parameters === 'object'));
}

function validInputs(inputs: unknown): boolean {
  return Array.isArray(inputs) && inputs.every((input) => input && typeof input.parameter === 'string');
}

function validPath(path: unknown): boolean {
  return typeof path === 'string' && path.length > 0 && path.length <= 256
    && path.split('.').every((part) => part.trim() && !['__proto__', 'constructor', 'prototype'].includes(part));
}

export function wfsQueryRows(schema: WfsAttributeSchema, rows: WfsPermissionRow[]): WfsPermissionRow[] {
  return rows.filter((row) => row.visible && schema.attributes.some((field) =>
    `{${field.namespace}}${field.name}` === row.identity && !!field.scalarType));
}

/** Mirrors the server's uniqueness and acyclic dependency checks for immediate dialog feedback. */
export function compatibleWfsBindings(bindings: readonly WfsQueryBinding[]): boolean {
  const ids = new Set(bindings.map((binding) => binding.id));
  const targets = bindings.flatMap((binding) => binding.result.targets.map((target) => target.targetField));
  if (ids.size !== bindings.length || new Set(targets).size !== targets.length) return false;
  const pending = new Set(bindings);
  const remaining = new Set(targets);
  while (pending.size) {
    const ready = [...pending].filter((binding) => binding.inputs.every((input) => !remaining.has(input.fromField)));
    if (!ready.length) return false;
    for (const binding of ready) {
      pending.delete(binding);
      for (const target of binding.result.targets) remaining.delete(target.targetField);
    }
  }
  return true;
}
