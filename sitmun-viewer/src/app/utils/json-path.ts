/**
 * Resolves a dot-notation path within a value. An empty path returns the value itself.
 */
export function getByPath(obj: any, path: string): any {
  if (!path || obj == null) return obj;
  return path.split('.').reduce((curr, key) => (curr == null ? undefined : curr[key]), obj);
}
