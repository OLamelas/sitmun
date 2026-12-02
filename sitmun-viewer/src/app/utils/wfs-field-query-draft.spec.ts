import { of, Subject } from 'rxjs';
import { WfsFieldQueryDraft, WfsQueryBinding } from './wfs-field-query-draft';
import { FieldQueryResponse } from '../services/wfs-field-query.service';

const portal: WfsQueryBinding = {
  field: '{}portal', queryTaskId: 72, inputs: [{parameter: 'street', fromField: '{}street'}],
  trigger: {mode: 'onDependencyChange', watchFields: ['{}street']},
  result: {mode: 'select', itemsPath: '', valuePath: 'id', labelPath: 'name', targetField: '{}portal'}
};

describe('WFS draft queries', () => {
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
      assign: (_target, input) => { value = input; },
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

  it('fills only from a complete one-row SQL list and cancels proposals when the input changes', () => {
    let street = 'A';
    const response = new Subject<FieldQueryResponse>();
    const assign = jest.fn();
    const draft = new WfsFieldQueryDraft([{
      ...portal, trigger: {mode: 'manual'},
      result: {mode: 'fill', itemsPath: '', valuePath: 'id', targetField: '{}portal'}
    }], {
      field: () => street, coordinate: () => undefined, read: () => response,
      scope: () => 'SQL',
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => ({presence: 'value', text: '0012'}),
      assign, notify: jest.fn()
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
    expect(draft.state('{}portal')?.confirmation?.value).toBe('0013');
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
      result: {mode: 'fill', itemsPath: '', valuePath: 'id', targetField: '{}portal'}
    }], {
      field: () => 'A', coordinate: () => undefined, read: () => of(response),
      scope: () => scope,
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => undefined,
      assign, notify: jest.fn()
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
      result: {mode: 'fill', itemsPath: 'result', valuePath: 'id', targetField: '{}portal'}
    }], {
      field: () => 'A', coordinate: () => undefined, read: () => of(response),
      scope: () => scope,
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => undefined,
      assign, notify: jest.fn()
    });
    apiDraft.update();
    apiDraft.execute('{}portal');
    expect(assign).toHaveBeenCalledWith('{}portal', '0013');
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
      result: {mode: 'fill', itemsPath: '', valuePath: 'id', targetField: '{}portal'}
    }], {
      field: () => 'A', coordinate: () => undefined, read: () => of({body: rows, truncated: false}),
      scope: () => 'SQL',
      normalize: (_target, value) => typeof value === 'string' ? value : undefined,
      currentTarget: () => undefined,
      assign, notify: jest.fn()
    });
    draft.update();
    draft.execute('{}portal');
    expect(draft.state('{}portal')?.status).toBe('invalidResponse');
    expect(assign).not.toHaveBeenCalled();
    draft.destroy();
  });
});
