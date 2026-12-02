import type {WfsAttributeSchema, WfsPermissionRow} from './wfs-attribute-policy';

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
  version: 1;
  cartographyId: number;
  featureType: string;
  bindings: WfsQueryBinding[];
  panel?: WfsQueryPanel;
}

/** Assignment confirmed in the picker but not yet configured. Admin draft state only. */
export interface WfsPendingQuery { field: string; queryTaskId: number; taskName: string; }

export interface WfsQueryTask {
  id: number;
  name: string;
  scope: 'SQL' | 'API';
  parameters: {name: string; required: boolean; dataType: string}[];
}

export type WfsWriteTask = Omit<WfsQueryTask, 'scope'>;

export function readWfsFieldQueries(raw: unknown): WfsFieldQueries | undefined {
  const config = raw as Partial<WfsFieldQueries> | undefined;
  if (config?.version !== 1 || !Number.isInteger(config.cartographyId) || typeof config.featureType !== 'string' ||
      !Array.isArray(config.bindings) || config.bindings.some((binding) =>
        !binding || typeof binding.field !== 'string' || !Number.isInteger(binding.queryTaskId)
        || !validInputs(binding.inputs) || !binding.trigger || !binding.result)) return undefined;
  if (config.panel && (typeof config.panel.title !== 'string' ||
      ![config.panel.left, config.panel.right].every((source) => source && typeof source.label === 'string'
        && Number.isInteger(source.queryTaskId) && validInputs(source.inputs) && Array.isArray(source.columns)
        && source.columns.every((column) => column && typeof column.label === 'string')))) return undefined;
  return config as WfsFieldQueries;
}

function validInputs(inputs: unknown): boolean {
  return Array.isArray(inputs) && inputs.every((input) => input && typeof input.parameter === 'string');
}

/** Never persisted: only well-formed draft entries survive in the admin form state. */
export function readWfsPendingQueries(raw: unknown): WfsPendingQuery[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry): entry is WfsPendingQuery => !!entry && typeof entry.field === 'string'
    && Number.isInteger(entry.queryTaskId) && typeof entry.taskName === 'string');
}

export function withoutPendingQuery(pending: readonly WfsPendingQuery[], field: string): WfsPendingQuery[] {
  return pending.filter((entry) => entry.field !== field);
}

export function wfsQueryRows(schema: WfsAttributeSchema, rows: WfsPermissionRow[]): WfsPermissionRow[] {
  return rows.filter((row) => row.visible && schema.attributes.some((field) =>
    `{${field.namespace}}${field.name}` === row.identity && !!field.scalarType));
}

/** Mirrors the server's uniqueness and acyclic dependency checks for immediate dialog feedback. */
export function compatibleWfsBindings(bindings: readonly WfsQueryBinding[]): boolean {
  const rowNames = new Set(bindings.map((binding) => binding.field));
  const targets = bindings.flatMap((binding) => binding.result.targetField ? [binding.result.targetField] : []);
  if (rowNames.size !== bindings.length || new Set(targets).size !== targets.length) return false;
  const pending = new Set(bindings);
  const remaining = new Set(targets);
  while (pending.size) {
    const ready = [...pending].filter((binding) => binding.inputs.every((input) => !remaining.has(input.fromField)));
    if (!ready.length) return false;
    for (const binding of ready) {
      pending.delete(binding);
      if (binding.result.targetField) remaining.delete(binding.result.targetField);
    }
  }
  return true;
}
