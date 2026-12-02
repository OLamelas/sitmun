import {WfsQueryBinding, compatibleWfsBindings, readWfsPendingQueries, withoutPendingQuery} from './wfs-field-queries';
import {TaskPropertiesContract} from './task-properties';

function binding(field: string, origin?: string): WfsQueryBinding {
  return {field, queryTaskId: 1, inputs: origin ? [{parameter: 'q', fromField: origin}] : [],
    trigger: {mode: 'manual'}, result: {mode: 'select', itemsPath: '', valuePath: 'id', labelPath: 'label', targetField: field}};
}

describe('WFS field-query configuration', () => {
  it('allows street → portal but rejects a cycle or a second writer to the same target', () => {
    const street = binding('{}street');
    const portal = binding('{}portal', '{}street');
    expect(compatibleWfsBindings([street, portal])).toBe(true);
    expect(compatibleWfsBindings([binding('{}street', '{}portal'), portal])).toBe(false);
    expect(compatibleWfsBindings([street, portal, {...portal, field: '{}label'}])).toBe(false);
  });

  it('removes query configuration while preserving edition scope and other settings', () => {
    const properties = {scope: 'feat-edit', wfsAttributePolicy: {version: 2}, extras: {keep: true},
      wfsFieldQueries: {version: 1, bindings: [binding('{}street')]}};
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
});
