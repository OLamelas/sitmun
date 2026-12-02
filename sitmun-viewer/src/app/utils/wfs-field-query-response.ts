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
export function queryPath(value: unknown, path: string): unknown {
  if (path.length > 256 || (path !== '' && path.split('.').some((part) =>
    !part || ['__proto__', 'prototype', 'constructor'].includes(part)))) {
    throw new QueryResponseFormatError('invalidResponse');
  }
  const resolved = getByPath(value, path);
  if (resolved === undefined) throw new QueryResponseFormatError('invalidResponse');
  return resolved;
}

export function queryRows(response: unknown, path: string): QueryObject[] {
  const value = queryPath(response, path);
  if (!Array.isArray(value) || !value.every(isObject)) throw new QueryResponseFormatError('invalidResponse');
  return value;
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
