import { queryGeometry } from './wfs-query-geometry';

describe('WFS query GeoJSON validation', () => {
  const identity = (coordinates: number[]) => coordinates;

  it.each([
    ['Point', [2, 41]],
    ['LineString', [[0, 0], [1, 1]]],
    ['Polygon', [[[0, 0], [1, 0], [1, 1], [0, 0]]]],
    ['MultiPoint', [[0, 0], [1, 1]]],
    ['MultiLineString', [[[0, 0], [1, 1]]]],
    ['MultiPolygon', [[[[0, 0], [1, 0], [1, 1], [0, 0]]]]]
  ] as const)('accepts and reprojects %s', (type, coordinates) => {
    const reproject = jest.fn((point: number[]) => [point[0] + 10, point[1] + 20]);
    const geometry = queryGeometry({type, coordinates}, 'EPSG:25831', 'EPSG:25832', reproject);
    expect(geometry.type).toBe(type);
    expect(reproject).toHaveBeenCalled();
  });

  it('accepts GeoJSON text and enforces standard longitude/latitude bounds', () => {
    expect(queryGeometry('{"type":"Point","coordinates":[2,41]}', undefined, 'EPSG:4326', identity))
      .toEqual({type: 'Point', coordinates: [2, 41]});
    expect(() => queryGeometry({type: 'Point', coordinates: [181, 41]}, undefined, 'EPSG:4326', identity))
      .toThrow('invalidResponse');
  });

  it.each([
    {type: 'GeometryCollection', geometries: []},
    {type: 'Point', coordinates: [1, Number.NaN]},
    {type: 'LineString', coordinates: [[1, 1]]},
    {type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [1, 0]]]}
  ])('rejects invalid or unsupported geometry %#', (geometry) => {
    expect(() => queryGeometry(geometry, undefined, 'EPSG:4326', identity)).toThrow('invalidResponse');
  });

  it('rejects unknown CRS and failed reprojection', () => {
    const projectionKnown = (code: string) => code === 'EPSG:4326';
    expect(() => queryGeometry({type: 'Point', coordinates: [1, 1]}, 'EPSG:9999999', 'EPSG:4326', identity, projectionKnown))
      .toThrow('invalidResponse');
    expect(() => queryGeometry({type: 'Point', coordinates: [1, 1]}, 'EPSG:25831', 'EPSG:4326',
      () => { throw new Error('unknown projection'); })).toThrow('unknown projection');
  });
});
