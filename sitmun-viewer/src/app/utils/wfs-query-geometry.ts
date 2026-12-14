import { QueryResponseFormatError } from './wfs-field-query-response';

export interface QueryGeometry {
  type: 'Point' | 'LineString' | 'Polygon' | 'MultiPoint' | 'MultiLineString' | 'MultiPolygon';
  coordinates: unknown;
}

const MAX_POSITIONS = 20000;
const MAX_RING_POSITIONS = 2048;
const MAX_ABS_COORDINATE = 1e9;

/** Parse and validate supported GeoJSON, then reproject it as one selectable result. */
export function queryGeometry(
  raw: unknown,
  sourceCrs: string | undefined,
  mapCrs: string,
  reproject: (point: number[], from: string, to: string) => number[],
  projectionKnown?: (code: string) => boolean
): QueryGeometry {
  let geometry = raw;
  if (typeof geometry === 'string') {
    try { geometry = JSON.parse(geometry) as unknown; }
    catch { throw new QueryResponseFormatError('invalidResponse'); }
  }
  if (!geometry || typeof geometry !== 'object' || Array.isArray(geometry)) {
    throw new QueryResponseFormatError('invalidResponse');
  }
  const candidate = geometry as {type?: unknown; coordinates?: unknown};
  const type = candidate.type;
  if (!['Point', 'LineString', 'Polygon', 'MultiPoint', 'MultiLineString', 'MultiPolygon'].includes(String(type))) {
    throw new QueryResponseFormatError('invalidResponse');
  }
  const from = sourceCrs ?? 'EPSG:4326';
  if (!/^EPSG:[1-9]\d{0,6}$/.test(from) || !/^EPSG:[1-9]\d{0,6}$/.test(mapCrs)) {
    throw new QueryResponseFormatError('invalidResponse');
  }
  if (projectionKnown && (!projectionKnown(from) || !projectionKnown(mapCrs))) {
    throw new QueryResponseFormatError('invalidResponse');
  }
  let count = 0;
  const mapPosition = (value: unknown): number[] => {
    if (!Array.isArray(value) || value.length < 2 || value.length > 3 ||
        !value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
      throw new QueryResponseFormatError('invalidResponse');
    }
    const position = value as number[];
    if (++count > MAX_POSITIONS || position.some((item) => Math.abs(item) > MAX_ABS_COORDINATE) ||
        from === 'EPSG:4326' && (Math.abs(position[0]) > 180 || Math.abs(position[1]) > 90)) {
      throw new QueryResponseFormatError('invalidResponse');
    }
    let projected = position;
    if (from !== mapCrs) {
      projected = reproject(position, from, mapCrs);
      if (!Array.isArray(projected) || projected.length < 2 ||
          !projected.slice(0, 2).every((item) => Number.isFinite(item) && Math.abs(item) <= MAX_ABS_COORDINATE)) {
        throw new QueryResponseFormatError('invalidResponse');
      }
    }
    return position.length === 3 ? [projected[0], projected[1], position[2]] : [projected[0], projected[1]];
  };
  const positions = (value: unknown, min: number): number[][] => {
    if (!Array.isArray(value) || value.length < min) throw new QueryResponseFormatError('invalidResponse');
    return value.map(mapPosition);
  };
  const lines = (value: unknown): number[][][] => {
    if (!Array.isArray(value) || !value.length) throw new QueryResponseFormatError('invalidResponse');
    return value.map((line) => positions(line, 2));
  };
  const rings = (value: unknown): number[][][] => {
    if (!Array.isArray(value) || !value.length) throw new QueryResponseFormatError('invalidResponse');
    return value.map((ring) => {
      const points = positions(ring, 4);
      if (points.length > MAX_RING_POSITIONS ||
          points[0][0] !== points.at(-1)![0] || points[0][1] !== points.at(-1)![1] ||
          !validLinearRing(points)) {
        throw new QueryResponseFormatError('invalidResponse');
      }
      return points;
    });
  };
  const coordinates = (() => {
    switch (type) {
      case 'Point': return mapPosition(candidate.coordinates);
      case 'LineString': return positions(candidate.coordinates, 2);
      case 'Polygon': return rings(candidate.coordinates);
      case 'MultiPoint':
        if (!Array.isArray(candidate.coordinates) || !candidate.coordinates.length) throw new QueryResponseFormatError('invalidResponse');
        return candidate.coordinates.map(mapPosition);
      case 'MultiLineString': return lines(candidate.coordinates);
      case 'MultiPolygon':
        if (!Array.isArray(candidate.coordinates) || !candidate.coordinates.length) throw new QueryResponseFormatError('invalidResponse');
        return candidate.coordinates.map(rings);
      default: throw new QueryResponseFormatError('invalidResponse');
    }
  })();
  return {type: type as QueryGeometry['type'], coordinates};
}

function validLinearRing(ring: readonly number[][]): boolean {
  let twiceArea = 0;
  for (let index = 0; index < ring.length - 1; index++) {
    const [x1, y1] = ring[index];
    const [x2, y2] = ring[index + 1];
    twiceArea += x1 * y2 - x2 * y1;
    for (let other = index + 1; other < ring.length - 1; other++) {
      if (other === index || other === index + 1 || index === 0 && other === ring.length - 2) continue;
      if (segmentsIntersect(ring[index], ring[index + 1], ring[other], ring[other + 1])) return false;
    }
  }
  return twiceArea !== 0;
}

function segmentsIntersect(a: number[], b: number[], c: number[], d: number[]): boolean {
  const orient = (p: number[], q: number[], r: number[]) =>
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 * o2 < 0 && o3 * o4 < 0;
}
