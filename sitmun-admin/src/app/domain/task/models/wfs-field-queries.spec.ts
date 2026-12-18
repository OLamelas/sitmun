import {WfsFieldQueries, WfsQueryBinding, WfsQueryPanel, compatibleWfsBindings, readWfsFieldQueries, readWfsPendingQueries, wfsPanels, withoutPendingQuery} from './wfs-field-queries';
import {TaskPropertiesContract} from './task-properties';

function binding(id: string, target: string, origin?: string): WfsQueryBinding {
  return {id, queryTaskId: 1, inputs: origin ? [{parameter: 'q', fromField: origin}] : [],
    trigger: {mode: 'manual'}, result: {mode: 'select', itemsPath: '', labelPath: 'label',
      targets: [{targetField: target, valuePath: 'id'}]}};
}

function panel(title: string): WfsQueryPanel {
  const source = {label: title, queryTaskId: 1, inputs: [], itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]};
  return {title, left: source, right: source};
}

const base: WfsFieldQueries = {version: 2, cartographyId: 1, featureType: '{urn:a}roads', bindings: []};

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
  it('keeps only well-formed pending assignments and withdraws a row selection', () => {
    const valid = {field: '{}street', queryTaskId: 5, taskName: 'Cens'};
    expect(readWfsPendingQueries([valid, {field: '{}broken'}, null,
      {field: '{}float', queryTaskId: 0.5, taskName: 'x'}, {field: '{}anon', queryTaskId: 7}])).toEqual([valid]);
    expect(readWfsPendingQueries(undefined)).toEqual([]);
    expect(readWfsPendingQueries('pending')).toEqual([]);
    expect(withoutPendingQuery([valid, {field: '{}portal', queryTaskId: 9, taskName: 'Y'}], '{}street'))
      .toEqual([{field: '{}portal', queryTaskId: 9, taskName: 'Y'}]);
  });

  it('reads several panels and still supports the legacy single panel', () => {
    const first = panel('First');
    const second = panel('Second');
    const modern: WfsFieldQueries = {...base, panels: [first, second]};
    expect(readWfsFieldQueries(modern)).toEqual(modern);
    expect(wfsPanels(modern)).toEqual([first, second]);

    const legacy: WfsFieldQueries = {...base, panel: first};
    expect(readWfsFieldQueries(legacy)).toEqual({...base, panels: [first]});
    expect(readWfsFieldQueries(legacy)).not.toHaveProperty('panel');
    expect(wfsPanels(legacy)).toEqual([first]);
    expect(wfsPanels(undefined)).toEqual([]);
  });

  it('deduplicates an identical mixed legacy panel and keeps differing ones in order', () => {
    const first = panel('First');
    const second = panel('Second');
    const identical = readWfsFieldQueries({...base, panels: [first], panel: panel('First')});
    expect(identical?.panels).toEqual([first]);
    const different = readWfsFieldQueries({...base, panels: [first], panel: second});
    expect(different?.panels).toEqual([first, second]);
    expect(wfsPanels({...base, panels: [first], panel: panel('First')})).toEqual([first]);
    expect(wfsPanels({...base, panels: [first], panel: second})).toEqual([first, second]);
  });

  it('rejects malformed or excessive panels without dropping the rest of the configuration', () => {
    expect(readWfsFieldQueries({...base, panels: [{...panel('Broken'), left: undefined}]})).toBeUndefined();
    expect(readWfsFieldQueries({...base, panels: Array.from({length: 17}, (_value, index) => panel(`P${index}`))}))
      .toBeUndefined();
    expect(readWfsFieldQueries({...base, panel: {title: 'Broken'}})).toBeUndefined();
    expect(readWfsFieldQueries({...base, panels: 'invalid'})).toBeUndefined();
  });
});
