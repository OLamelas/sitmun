import { Observable, of, Subject } from 'rxjs';
import { comparisonInputObserved, deriveComparisonInput, normalizeWfsFieldQueries, WfsFieldQueryDraft, WfsQueryBinding } from './wfs-field-query-draft';
import { FieldQueryResponse } from '../services/wfs-field-query.service';
import { queryGeometry } from './wfs-query-geometry';

const portal: WfsQueryBinding = {
  id: 'portal-query', queryTaskId: 72, inputs: [{parameter: 'street', fromField: '{}street'}],
  trigger: {mode: 'onDependencyChange', watchFields: ['{}street']},
  result: {mode: 'select', itemsPath: '', labelPath: 'name', targets: [{targetField: '{}portal', valuePath: 'id'}]}
};

describe('WFS draft queries', () => {
  it('derives changed fields and observed trigger reasons from panel snapshots', () => {
    const source = (inputs: WfsQueryBinding['inputs']) => ({label: 'Source', queryTaskId: 1, inputs,
      itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]});
    const panel = {
      title: 'Comparison',
      trigger: {mode: 'onDependencyChange' as const, watchFields: ['{}street'], watchGeometry: true},
      left: source([{parameter: 'street', fromField: '{}street'}, {parameter: 'district', fromField: '{}district'},
        {parameter: 'x', coordinate: 'x' as const, crs: 'EPSG:25831'}]),
      right: source([])
    };
    const first = {left: {street: 'A', district: 'D1', x: 1}, right: {}, geometry: 'P1'};
    const unobserved = deriveComparisonInput(panel, {left: {street: 'A', district: 'D2', x: 1}, right: {}, geometry: 'P1'}, first);
    expect(unobserved.changedFields).toEqual(['{}district']);
    expect(unobserved.geometryChanged).toBe(false);
    expect(comparisonInputObserved(panel, unobserved)).toBe(false);

    const watched = deriveComparisonInput(panel, {left: {street: 'B', district: 'D1', x: 1}, right: {}, geometry: 'P1'}, first);
    expect(watched.changedFields).toEqual(['{}street']);
    expect(comparisonInputObserved(panel, watched)).toBe(true);

    const geometry = deriveComparisonInput(panel, {left: {street: 'A', district: 'D1', x: 1}, right: {}, geometry: 'P2'}, first);
    expect(geometry.geometryChanged).toBe(true);
    expect(comparisonInputObserved(panel, geometry)).toBe(true);
    expect(comparisonInputObserved({...panel, trigger: {mode: 'onDependencyChange', watchFields: ['{}street'],
      watchGeometry: false}}, geometry)).toBe(false);

    const unusedGeometry = {...panel, left: source([{parameter: 'street', fromField: '{}street'}]),
      right: source([])};
    expect(deriveComparisonInput(unusedGeometry,
      {left: {street: 'A'}, right: {}, geometry: 'P2'}, {left: {street: 'A'}, right: {}, geometry: 'P1'})
      .geometryChanged).toBe(false);
  });

  it('normalizes legacy choose/fill definitions deterministically and omits show mode', () => {
    const legacy = {version: 1 as const, cartographyId: 5, featureType: '{urn:a}roads', bindings: [
      {...portal, field: '{}portal', result: {mode: 'select' as const, itemsPath: '', valuePath: 'id',
        labelPath: 'label', targetField: '{}portal'}},
      {...portal, field: '{}name', result: {mode: 'show' as const, itemsPath: '', displayPaths: ['name']}}
    ]};
    const first = normalizeWfsFieldQueries(legacy, 14);
    const second = normalizeWfsFieldQueries(legacy, 14);
    expect(first.version).toBe(2);
    expect(first.bindings).toHaveLength(1);
    expect(first.bindings[0].id).toBe(second.bindings[0].id);
    expect(first.bindings[0].result.targets).toEqual([{targetField: '{}portal', valuePath: 'id'}]);
  });

  it('invalidates the dependent value, ignores stale responses and assigns the selected result immediately', () => {
    let street = 'A';
    let value: string | undefined = '0012';
    const requests: Subject<FieldQueryResponse>[] = [];
    const draft = new WfsFieldQueryDraft([portal], {
      field: () => street,
      coordinate: () => undefined,
      read: () => {
        const request = new Subject<FieldQueryResponse>();
        requests.push(request);
        return request;
      },
      scope: () => 'API',
      normalize: (_target, input) => typeof input === 'string' ? input : undefined,
      currentTarget: () => value === undefined ? undefined : {presence: 'value', text: value},
       assign: (values) => { value = values[0].value; },
      notify: () => {}
    });
    draft.update();
    street = 'B';
    draft.update();
    expect(draft.pending('{}portal')).toBe(true);
    expect(value).toBe('0012');
    street = 'C';
    draft.update();
    requests[0].next({body: [{id: '0013', name: 'Obsolete'}], truncated: false});
    requests[1].next({body: [{id: '0013', name: 'Also obsolete'}], truncated: false});
    expect(draft.state('{}portal')?.status).toBe('loading');
    requests[2].next({body: [{id: '0014', name: '14'}], truncated: false});
    expect(value).toBe('0012');
    draft.choose('{}portal', 0);
    expect(value).toBe('0014');
    expect(draft.pending('{}portal')).toBe(false);
    draft.destroy();
  });

  it('does not run initial triggers after a refresh, but still reacts to later dependency changes', () => {
    let street = 'A';
    const read = jest.fn(() => of({body: [{id: '0012', name: '12'}], truncated: false}));
    const draft = new WfsFieldQueryDraft([portal], {
      field: () => street,
      coordinate: () => undefined,
      read,
      scope: () => 'API',
      normalize: (_target, input) => typeof input === 'string' ? input : undefined,
      currentTarget: () => undefined,
      assign: () => undefined,
      notify: () => undefined
    }, false);

    draft.update();
    expect(read).not.toHaveBeenCalled();

    street = 'B';
    draft.update();
    expect(read).toHaveBeenCalledTimes(1);
    draft.destroy();
  });

  it('cancels a pending query on apply and does not repeat it when queries resume', () => {
    const response = new Subject<FieldQueryResponse>();
    const teardown = jest.fn();
    const read = jest.fn(() => new Observable<FieldQueryResponse>((observer) => {
      const subscription = response.subscribe(observer);
      return () => {
        teardown();
        subscription.unsubscribe();
      };
    }));
    const draft = new WfsFieldQueryDraft([portal], {
      field: () => 'A',
      coordinate: () => undefined,
      read,
      scope: () => 'API',
      normalize: (_target, input) => typeof input === 'string' ? input : undefined,
      currentTarget: () => undefined,
      assign: () => undefined,
      notify: () => undefined
    });

    draft.update();
    expect(draft.state(portal.id)?.status).toBe('loading');
    draft.setEnabled(false);
    expect(teardown).toHaveBeenCalledTimes(1);
    draft.setEnabled(true);
    draft.update();
    response.next({body: [{id: '0012', name: 'stale'}], truncated: false});
    expect(read).toHaveBeenCalledTimes(1);
    expect(draft.state(portal.id)?.status).toBe('idle');
    draft.destroy();
  });

  it('cancels an active map selection without rerunning its opening query', () => {
    const selection = new Subject<number | undefined>();
    const teardown = jest.fn();
    const binding: WfsQueryBinding = {
      ...portal,
      inputs: [],
      trigger: {mode: 'onOpen'},
      result: {mode: 'map', itemsPath: 'items', geometryPath: 'geometry',
        targets: [{targetField: '{}portal', valuePath: 'code'}]}
    };
    const selectMap = jest.fn(() => new Observable<number | undefined>((observer) => {
      const subscription = selection.subscribe(observer);
      return () => {
        teardown();
        subscription.unsubscribe();
      };
    }));
    const draft = new WfsFieldQueryDraft([binding], {
      field: () => undefined,
      coordinate: () => undefined,
      read: () => of({body: {items: [{geometry: {type: 'Point', coordinates: [2, 41]}, code: '0012'}]}, truncated: false}),
      scope: () => 'API',
      normalize: (_target, input) => typeof input === 'string' ? input : undefined,
      currentTarget: () => undefined,
      assign: () => undefined,
      notify: () => undefined,
      selectMap,
      parseGeometry: (raw, crs) => queryGeometry(raw, crs, 'EPSG:4326', (point) => point)
    });

    draft.update();
    expect(selectMap).toHaveBeenCalledTimes(1);
    draft.setEnabled(false);
    expect(teardown).toHaveBeenCalledTimes(1);
    draft.setEnabled(true);
    draft.update();
    expect(selectMap).toHaveBeenCalledTimes(1);
    draft.destroy();
  });

  it('fills only from a complete one-row SQL list and cancels proposals when the input changes', () => {
    let street = 'A';
    const response = new Subject<FieldQueryResponse>();
    const assign = jest.fn();
    const draft = new WfsFieldQueryDraft([{
      ...portal, trigger: {mode: 'manual'},
      result: {mode: 'fill', itemsPath: '', targets: [{targetField: '{}portal', valuePath: 'id'}]}
    }], {
      field: () => street, coordinate: () => undefined, read: () => response,
      scope: () => 'SQL',
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => ({presence: 'value', text: '0012'}),
       assign: (values) => assign(...values), notify: jest.fn()
    });
    draft.update();
    draft.execute('{}portal');
    response.next({body: [{id: '0013'}], truncated: true});
    expect(draft.state('{}portal')?.status).toBe('ambiguous');
    expect(assign).not.toHaveBeenCalled();
    draft.execute('{}portal');
    response.next({body: [{id: '0013'}, {id: '0014'}], truncated: false});
    expect(draft.state('{}portal')?.status).toBe('ambiguous');
    expect(assign).not.toHaveBeenCalled();
    draft.execute('{}portal');
    response.next({body: [], truncated: false});
    expect(draft.state('{}portal')?.status).toBe('empty');
    expect(assign).not.toHaveBeenCalled();
    draft.execute('{}portal');
    response.next({body: [{id: '0013'}], truncated: false});
    expect(draft.state('{}portal')?.confirmation?.values[0].value).toBe('0013');
    street = 'B';
    draft.update();
    draft.confirm('{}portal', true);
    expect(assign).not.toHaveBeenCalled();
    draft.destroy();
  });

  it('rejects invalid SQL fill rows and preserves API single-object behavior', () => {
    let response: FieldQueryResponse = {body: [{other: '0013'}], truncated: false};
    let scope: 'SQL' | 'API' = 'SQL';
    const assign = jest.fn();
    const draft = new WfsFieldQueryDraft([{
      ...portal, trigger: {mode: 'manual'},
      result: {mode: 'fill', itemsPath: '', targets: [{targetField: '{}portal', valuePath: 'id'}]}
    }], {
      field: () => 'A', coordinate: () => undefined, read: () => of(response),
      scope: () => scope,
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => undefined,
       assign: (values) => assign(...values), notify: jest.fn()
    });
    draft.update();
    draft.execute('{}portal');
    expect(draft.state('{}portal')?.status).toBe('invalidResponse');
    expect(assign).not.toHaveBeenCalled();
    scope = 'API';
    response = {body: {result: {id: '0013'}}, truncated: false};
    // API bindings retain their explicit object path contract.
    const apiDraft = new WfsFieldQueryDraft([{
      ...portal, trigger: {mode: 'manual'},
      result: {mode: 'fill', itemsPath: 'result', targets: [{targetField: '{}portal', valuePath: 'id'}]}
    }], {
      field: () => 'A', coordinate: () => undefined, read: () => of(response),
      scope: () => scope,
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => undefined,
       assign: (values) => assign(...values), notify: jest.fn()
    });
    apiDraft.update();
    apiDraft.execute('{}portal');
    expect(assign).toHaveBeenCalledWith({targetField: '{}portal', value: '0013'});
    draft.destroy();
    apiDraft.destroy();
  });

  it.each([
    ['missing result path', [{other: '0013'}]],
    ['incompatible destination value', [{id: 13}]]
  ])('does not fill an SQL result with a %s', (_reason, rows) => {
    const assign = jest.fn();
    const draft = new WfsFieldQueryDraft([{
      ...portal, trigger: {mode: 'manual'},
      result: {mode: 'fill', itemsPath: '', targets: [{targetField: '{}portal', valuePath: 'id'}]}
    }], {
      field: () => 'A', coordinate: () => undefined, read: () => of({body: rows, truncated: false}),
      scope: () => 'SQL',
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => undefined,
      assign: (values) => assign(...values), notify: jest.fn()
    });
    draft.update();
    draft.execute('{}portal');
    expect(draft.state('{}portal')?.status).toBe('invalidResponse');
    expect(assign).not.toHaveBeenCalled();
    draft.destroy();
  });

  it('validates every destination before applying a single selection', () => {
    const assign = jest.fn();
    const binding: WfsQueryBinding = {
      ...portal,
      trigger: {mode: 'manual'},
      result: {mode: 'select', itemsPath: '', labelPath: 'label', targets: [
        {targetField: '{}portal', valuePath: 'portal'}, {targetField: '{}name', valuePath: 'name'}
      ]}
    };
    const draft = new WfsFieldQueryDraft([binding], {
      field: () => 'A', coordinate: () => undefined,
      read: () => of({body: [{portal: '0012', name: 'Main', label: '12'}, {portal: 13, name: 'Invalid', label: '13'}], truncated: false}),
      scope: () => 'API',
      normalize: (_target, input) => typeof input === 'string' ? input : undefined,
      currentTarget: () => undefined, assign, notify: jest.fn()
    });
    draft.update();
    draft.execute(binding.id);
    expect(draft.state('{}portal')?.options).toHaveLength(1);
    draft.choose('{}name', 0);
    expect(assign).toHaveBeenCalledWith([
      {targetField: '{}portal', value: '0012'}, {targetField: '{}name', value: 'Main'}
    ]);
    draft.destroy();
  });

  it('validates all map destinations and geometries before selecting one atomic result', () => {
    const assign = jest.fn();
    const selection = new Subject<number | undefined>();
    const selectMap = jest.fn((_bindingId: string, _candidates: readonly any[]) => selection);
    const binding: WfsQueryBinding = {
      ...portal,
      inputs: [],
      trigger: {mode: 'onOpen'},
      result: {mode: 'map', itemsPath: 'items', geometryPath: 'geometry',
        targets: [{targetField: '{}portal', valuePath: 'code'}, {targetField: '{}name', valuePath: 'name'}]}
    };
    const draft = new WfsFieldQueryDraft([binding], {
      field: () => undefined, coordinate: () => undefined,
      read: () => of({body: {items: [
        {geometry: {type: 'Point', coordinates: [2, 41]}, code: '0012', name: 'Main'},
        {geometry: {type: 'Unknown', coordinates: []}, code: '0013', name: 'Invalid shape'},
        {geometry: {type: 'Point', coordinates: [3, 42]}, code: '0014', name: 7}
      ]}, truncated: false}),
      scope: () => 'API',
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => undefined, assign, notify: jest.fn(), selectMap,
      parseGeometry: (raw, crs) => queryGeometry(raw, crs, 'EPSG:4326', (point) => point)
    });
    draft.update();
    expect(selectMap).toHaveBeenCalledWith(binding.id, [{
      label: '{}portal: 0012 · {}name: Main',
      geometry: {type: 'Point', coordinates: [2, 41]},
      values: [{targetField: '{}portal', value: '0012'}, {targetField: '{}name', value: 'Main'}]
    }]);
    expect(draft.state('{}portal')?.status).toBe('selecting');
    expect(draft.state('{}portal')?.rejected).toBe(2);
    selection.next(0);
    selection.complete();
    expect(assign).toHaveBeenCalledWith([
      {targetField: '{}portal', value: '0012'}, {targetField: '{}name', value: 'Main'}
    ]);
    draft.destroy();
  });

  it('confirms one multi-target fill as a single atomic change', () => {
    const assign = jest.fn();
    const binding: WfsQueryBinding = {
      ...portal,
      trigger: {mode: 'manual'},
      result: {mode: 'fill', itemsPath: '', targets: [
        {targetField: '{}portal', valuePath: 'portal'}, {targetField: '{}name', valuePath: 'name'}
      ]}
    };
    const current = new Map([
      ['{}portal', {presence: 'value' as const, text: '0010'}],
      ['{}name', {presence: 'value' as const, text: 'Old name'}]
    ]);
    const draft = new WfsFieldQueryDraft([binding], {
      field: () => 'A', coordinate: () => undefined,
      read: () => of({body: [{portal: '0012', name: 'New name'}], truncated: false}),
      scope: () => 'SQL',
      normalize: (_target, input) => typeof input === 'string' ? input : undefined,
      currentTarget: (target) => current.get(target), assign, notify: jest.fn()
    });
    draft.update();
    draft.execute(binding.id);
    expect(draft.state('{}portal')?.confirmation?.values).toEqual([
      {targetField: '{}portal', value: '0012'}, {targetField: '{}name', value: 'New name'}
    ]);
    draft.confirm(binding.id, false);
    expect(assign).not.toHaveBeenCalled();
    draft.execute(binding.id);
    draft.confirm(binding.id, true);
    expect(assign).toHaveBeenCalledWith([
      {targetField: '{}portal', value: '0012'}, {targetField: '{}name', value: 'New name'}
    ]);
    draft.destroy();
  });
});
