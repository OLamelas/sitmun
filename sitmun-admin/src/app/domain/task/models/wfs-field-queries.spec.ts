import {WfsQueryBinding, compatibleWfsBindings, readWfsFieldQueries} from './wfs-field-queries';
import {TaskPropertiesContract} from './task-properties';

function binding(id: string, target: string, origin?: string): WfsQueryBinding {
  return {id, queryTaskId: 1, inputs: origin ? [{parameter: 'q', fromField: origin}] : [],
    trigger: {mode: 'manual'}, result: {mode: 'select', itemsPath: '', labelPath: 'label',
      targets: [{targetField: target, valuePath: 'id'}]}};
}

describe('WFS field-query configuration', () => {
  it('allows dependencies but rejects cycles, duplicate IDs and duplicate destination fields', () => {
    const street = binding('street-query', '{}street');
    const portal = binding('portal-query', '{}portal', '{}street');
    expect(compatibleWfsBindings([street, portal])).toBe(true);
    expect(compatibleWfsBindings([binding('street-query', '{}street', '{}portal'), portal])).toBe(false);
    expect(compatibleWfsBindings([street, {...portal, id: 'street-query'}])).toBe(false);
    expect(compatibleWfsBindings([street, {...portal, result: {...portal.result,
      targets: [{targetField: '{}street', valuePath: 'label'}]}}])).toBe(false);
  });

  it('normalizes legacy select/fill bindings to one-target version 2 and omits Show', () => {
    const config = readWfsFieldQueries({version: 1, cartographyId: 8, featureType: '{urn:a}roads', bindings: [
      {field: '{urn:a}name', queryTaskId: 5, inputs: [], trigger: {mode: 'manual'},
        result: {mode: 'select', itemsPath: 'results', valuePath: 'code', labelPath: 'name', targetField: '{urn:a}name'}},
      {field: '{urn:a}other', queryTaskId: 6, inputs: [], trigger: {mode: 'manual'},
        result: {mode: 'show', itemsPath: '', displayPaths: ['other']}}
    ]}, 42);
    expect(config).toMatchObject({version: 2, cartographyId: 8, featureType: '{urn:a}roads', bindings: [{
      id: expect.stringMatching(/^legacy-42-[0-9a-f]{8}$/), queryTaskId: 5, inputs: [], trigger: {mode: 'manual'},
      result: {mode: 'select', itemsPath: 'results', labelPath: 'name',
        targets: [{targetField: '{urn:a}name', valuePath: 'code'}]}
    }]});
  });

  it('accepts map geometry configuration only with a safe path and optional EPSG', () => {
    const raw = {version: 2, cartographyId: 8, featureType: '{urn:a}roads', bindings: [{
      ...binding('map-query', '{}street'),
      result: {mode: 'map', itemsPath: 'items', labelPath: 'name', geometryPath: 'shape.geometry',
        geometryCrs: 'EPSG:25831', targets: [{targetField: '{}street', valuePath: 'properties.code'}]}
    }]};
    expect(readWfsFieldQueries(raw)?.bindings[0].result).toMatchObject({
      mode: 'map', geometryPath: 'shape.geometry', geometryCrs: 'EPSG:25831'
    });
    expect(readWfsFieldQueries({...raw, bindings: [{
      ...raw.bindings[0], result: {...raw.bindings[0].result, geometryPath: 'shape.__proto__'}
    }]})).toBeUndefined();
  });

  it('removes query configuration while preserving edition scope and other settings', () => {
    const properties = {scope: 'feat-edit', wfsAttributePolicy: {version: 2}, extras: {keep: true},
      wfsFieldQueries: {version: 2, bindings: [binding('street-query', '{}street')]}};
    expect(TaskPropertiesContract.withWfsFieldQueries(properties, null)).toEqual({
      scope: 'feat-edit', wfsAttributePolicy: {version: 2}, extras: {keep: true}
    });
    expect(properties.wfsFieldQueries.bindings).toHaveLength(1);
  });
});
