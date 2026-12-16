import { countedQueryRows, queryKey, queryObject, queryRows, queryScalar } from './wfs-field-query-response';

describe('WFS field query response', () => {
  it('reads root and nested lists of objects without altering text identifiers', () => {
    const rows = [{codi: '0012', adreca: {nom: '12 bis'}}];
    expect(queryRows(rows, '')).toEqual(rows);
    expect(queryRows({dades: {portals: rows}}, 'dades.portals')).toEqual(rows);
    expect(queryScalar(rows[0], 'codi')).toBe('0012');
    expect(queryScalar(rows[0], 'adreca.nom')).toBe('12 bis');
  });

  it('uses the locator dot-path semantics, including a literal dollar property', () => {
    expect(queryObject({'$': {id: '0012'}}, '$')).toEqual({id: '0012'});
    expect(queryObject({result: {id: '0012'}}, 'result')).toEqual({id: '0012'});
  });

  it('distinguishes an empty list from an incompatible response', () => {
    expect(queryRows({dades: {portals: []}}, 'dades.portals')).toEqual([]);
    expect(() => queryRows({error: 'not found'}, 'dades.portals')).toThrow('invalidResponse');
    expect(() => queryRows([{id: 1}, null], '')).toThrow('invalidResponse');
  });

  it('uses the API total to distinguish an empty or single XML row from an incomplete result', () => {
    const row = {debi: {luso: 'Comercial', sfc: '71'}};
    expect(countedQueryRows({control: {cudnp: '0'}}, 'lrcdnp.rcdnp', 'control.cudnp'))
      .toEqual({rows: [], complete: true});
    expect(countedQueryRows({control: {cudnp: '1'}, lrcdnp: {rcdnp: row}}, 'lrcdnp.rcdnp', 'control.cudnp'))
      .toEqual({rows: [row], complete: true});
    expect(countedQueryRows({control: {cudnp: '8'}, lrcdnp: {rcdnp: [row]}}, 'lrcdnp.rcdnp', 'control.cudnp'))
      .toEqual({rows: [row], complete: false});
  });

  it('accepts only an explicitly shaped object for unique results', () => {
    expect(queryObject({result: {id: '0012'}}, 'result')).toEqual({id: '0012'});
    expect(() => queryObject([{id: '0012'}], '')).toThrow('invalidResponse');
    expect(() => queryObject({result: null}, 'result')).toThrow('invalidResponse');
  });

  it('accepts zero and false but rejects missing, unsafe or non-scalar values', () => {
    expect(queryScalar({zero: 0, no: false}, 'zero')).toBe(0);
    expect(queryScalar({zero: 0, no: false}, 'no')).toBe(false);
    expect(() => queryScalar({id: 9007199254740992}, 'id')).toThrow('invalidResponse');
    expect(() => queryScalar({id: null}, 'id')).toThrow('invalidResponse');
    expect(() => queryScalar({id: {}}, 'id')).toThrow('invalidResponse');
    expect(() => queryScalar({}, 'constructor.name')).toThrow('invalidResponse');
  });

  it('composes scalar keys from templates and rejects malformed templates', () => {
    const row = {rc: {pc1: '7467102', pc2: 'FE0176N', car: '0001', cc1: 'T', cc2: 'Q'}};
    expect(queryKey(row, 'rc.car')).toBe('0001');
    expect(queryKey(row, '{rc.pc1}{rc.pc2}{rc.car}{rc.cc1}{rc.cc2}')).toBe('7467102FE0176N0001TQ');
    expect(queryKey(row, '{rc.pc1}-{rc.car}')).toBe('7467102-0001');
    expect(() => queryKey(row, '{rc.pc1')).toThrow('invalidResponse');
    expect(() => queryKey(row, '{rc.missing}')).toThrow('invalidResponse');
    expect(() => queryKey(row, 'rc/car')).toThrow('invalidResponse');
  });
});
