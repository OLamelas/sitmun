import { compareQueryRows } from './wfs-query-comparison';

describe('WFS query comparison', () => {
  it('compares exact textual keys and preserves leading zeroes', () => {
    expect(compareQueryRows([{id: '0012'}, {id: '12'}], [{key: '0012'}], 'id', 'key', true, true))
      .toEqual([
        {status: 'matched', key: '0012', left: {id: '0012'}, right: {key: '0012'}},
        {status: 'leftOnly', key: '12', left: {id: '12'}}
      ]);
  });

  it('does not claim absence when the opposite source is incomplete', () => {
    expect(compareQueryRows([{id: 'A'}], [], 'id', 'id', true, false))
      .toEqual([{status: 'unknown', key: 'A', left: {id: 'A'}}]);
  });

  it('keeps API-only keys unknown when completeness is not declared', () => {
    expect(compareQueryRows([{id: 'A'}], [{id: 'B'}], 'id', 'id', false, false))
      .toEqual([
        {status: 'unknown', key: 'A', left: {id: 'A'}},
        {status: 'unknown', key: 'B', right: {id: 'B'}}
      ]);
  });

  it('compares composite keys built from several response fields', () => {
    const rc = {pc1: '7467102', pc2: 'FE0176N', car: '0001', cc1: 'T', cc2: 'Q'};
    const keyTemplate = '{rc.pc1}{rc.pc2}{rc.car}{rc.cc1}{rc.cc2}';
    expect(compareQueryRows([{rc}], [{ref_cat: '7467102FE0176N0001TQ'}], keyTemplate, 'ref_cat', true, true))
      .toEqual([{status: 'matched', key: '7467102FE0176N0001TQ', left: {rc}, right: {ref_cat: '7467102FE0176N0001TQ'}}]);
  });

  it('marks missing, numeric and duplicate keys as invalid instead of matching', () => {
    expect(compareQueryRows([{id: 'A'}, {id: 'A'}, {id: 12}, {}], [{id: 'A'}], 'id', 'id', true, true))
      .toEqual([
        {status: 'invalid', left: {id: 'A'}},
        {status: 'invalid', left: {id: 'A'}},
        {status: 'invalid', left: {id: 12}},
        {status: 'invalid', left: {}},
        {status: 'invalid', right: {id: 'A'}}
      ]);
  });
});
