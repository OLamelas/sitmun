import { queryScalar } from './wfs-field-query-response';

type Row = Record<string, unknown>;
export interface QueryComparisonRow {
  status: 'matched' | 'leftOnly' | 'rightOnly' | 'unknown' | 'invalid';
  key?: string;
  left?: Row;
  right?: Row;
}

function keyOf(row: Row, path: string): string | undefined {
  try {
    const key = queryScalar(row, path);
    return typeof key === 'string' && key.trim() !== '' ? key : undefined;
  } catch {
    return undefined;
  }
}

function countKeys(rows: readonly Row[], path: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = keyOf(row, path);
    if (key !== undefined) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

/** An incomplete opposing source cannot prove that a key is absent. */
export function compareQueryRows(
  left: readonly Row[], right: readonly Row[], leftPath: string, rightPath: string,
  leftComplete: boolean, rightComplete: boolean
): QueryComparisonRow[] {
  const leftCounts = countKeys(left, leftPath);
  const rightCounts = countKeys(right, rightPath);
  const rightByKey = new Map<string, Row>();
  for (const row of right) {
    const key = keyOf(row, rightPath);
    if (key !== undefined && rightCounts.get(key) === 1) rightByKey.set(key, row);
  }
  const result: QueryComparisonRow[] = [];
  const matched = new Set<string>();
  for (const row of left) {
    const key = keyOf(row, leftPath);
    if (key === undefined || leftCounts.get(key)! > 1 || (rightCounts.get(key) ?? 0) > 1) {
      result.push({status: 'invalid', left: row});
    } else if (rightByKey.has(key)) {
      result.push({status: 'matched', key, left: row, right: rightByKey.get(key)!});
      matched.add(key);
    } else {
      result.push({status: rightComplete ? 'leftOnly' : 'unknown', key, left: row});
    }
  }
  for (const row of right) {
    const key = keyOf(row, rightPath);
    if (key === undefined || rightCounts.get(key)! > 1 || (leftCounts.get(key) ?? 0) > 1) {
      result.push({status: 'invalid', right: row});
    } else if (!matched.has(key)) {
      result.push({status: leftComplete ? 'rightOnly' : 'unknown', key, right: row});
    }
  }
  return result;
}
