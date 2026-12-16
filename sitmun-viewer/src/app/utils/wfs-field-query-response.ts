import { getByPath } from './json-path';

type QueryObject = Record<string, unknown>;
export type QueryScalar = string | number | boolean;
export class QueryResponseFormatError extends Error {}
export class InvalidQueryInputError extends Error {}

function isObject(value: unknown): value is QueryObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

/** Resolve the same dot-notation paths used by locator tasks, then validate the value shape. */
export function queryPath(value: unknown, path: string, allowMissing = false): unknown {
  if (path.length > 256 || path.includes('/') || (path !== '' && path.split('.').some((part) =>
    !part || ['__proto__', 'prototype', 'constructor'].includes(part)))) {
    throw new QueryResponseFormatError('invalidResponse');
  }
  const resolved = getByPath(value, path);
  if (resolved === undefined && !allowMissing) throw new QueryResponseFormatError('invalidResponse');
  return resolved;
}

export function queryRows(response: unknown, path: string): QueryObject[] {
  const value = queryPath(response, path);
  if (!Array.isArray(value) || !value.every(isObject)) throw new QueryResponseFormatError('invalidResponse');
  return value;
}

/** A declared total lets XML sources represent zero rows or one row without an array. */
export function countedQueryRows(response: unknown, path: string, countPath: string) {
  const count = queryScalar(response, countPath);
  const value = queryPath(response, path, true);
  const rows = value == null ? [] : isObject(value) ? [value] : queryRows(response, path);
  const total = typeof count === 'string' && /^\d+$/.test(count.trim()) ? Number(count) : count;
  return {rows, complete: total === rows.length};
}

export function partialQueryRows(response: unknown, path: string): QueryObject[] {
  const value = queryPath(response, path);
  return isObject(value) ? [value] : queryRows(response, path);
}

export function queryObject(response: unknown, path: string): QueryObject {
  const value = queryPath(response, path);
  if (!isObject(value)) throw new QueryResponseFormatError('invalidResponse');
  return value;
}

export function queryScalar(response: unknown, path: string): QueryScalar {
  const value = queryPath(response, path);
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' && Number.isFinite(value)
    && (!Number.isInteger(value) || Number.isSafeInteger(value))) return value;
  throw new QueryResponseFormatError('invalidResponse');
}

/** Resolves a scalar key path or a template of `{path}` placeholders concatenated in order. */
export function queryKey(response: unknown, keyPath: string): QueryScalar {
  if (!keyPath || keyPath.length > 256 || keyPath.includes('/')) {
    throw new QueryResponseFormatError('invalidResponse');
  }
  if (!keyPath.includes('{') && !keyPath.includes('}')) return queryScalar(response, keyPath);
  const parts = keyPath.match(/\{[^{}]+\}|[^{}]+/g);
  if (!parts || parts.join('') !== keyPath || !parts.some((part) => part.startsWith('{'))) {
    throw new QueryResponseFormatError('invalidResponse');
  }
  return parts.map((part) => part.startsWith('{')
    ? String(queryScalar(response, part.slice(1, -1))) : part).join('');
}
