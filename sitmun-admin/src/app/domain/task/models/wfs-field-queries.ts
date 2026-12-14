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
  columns: {label: string; path: string}[];
}

export interface WfsQueryAction {
  label: string;
  taskId: number;
  source: 'left' | 'right';
  maxItems: number;
  parameters: Record<string, string>;
  reconciliation: WfsQuerySource;
  checks: Record<string, string>;
}

export interface WfsQueryPanel { title: string; left: WfsQuerySource; right: WfsQuerySource; actions?: WfsQueryAction[]; }
export interface WfsFieldQueries {
  version: 2;
  cartographyId: number;
  featureType: string;
  bindings: WfsQueryBinding[];
  panel?: WfsQueryPanel;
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
  if (config.panel && (typeof config.panel.title !== 'string' ||
      ![config.panel.left, config.panel.right].every((source) => source && typeof source.label === 'string'
        && Number.isInteger(source.queryTaskId) && validInputs(source.inputs) && Array.isArray(source.columns)
        && source.columns.every((column) => column && typeof column.label === 'string')))) return undefined;
  return {...config, version: 2, bindings} as WfsFieldQueries;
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
