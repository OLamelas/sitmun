import { DataGridWrapperComponent } from './data-grid-wrapper.component';

describe('DataGridWrapperComponent', () => {
  it('configures checkbox-only multiple selection without filtering or sorting', () => {
    const component = new DataGridWrapperComponent<{id: string}>();

    expect(component.rowSelection).toMatchObject({
      mode: 'multiRow',
      checkboxes: true,
      headerCheckbox: true,
      enableClickSelection: false
    });
    expect(typeof component.rowSelection.isRowSelectable).toBe('function');
    expect(component.gridOptions.defaultColDef).toMatchObject({sortable: false, filter: false});
    expect(component.gridOptions.selectionColumnDef).toMatchObject({width: 108, resizable: false});
    expect(component.domLayout).toBe('autoHeight');
  });

  it('uses supplied row identity and selectable predicate, then emits selected data', () => {
    const component = new DataGridWrapperComponent<{id: string; valid: boolean}>();
    const row = {id: 'feature.1', valid: false};
    const selection = jest.fn();
    component.getRowId = (data) => data.id;
    component.isRowSelectable = (data) => data.valid;
    component.selectionChange.subscribe(selection);

    expect(component.getGridRowId({data: row})).toBe('feature.1');
    expect(component.canSelectNode({data: row} as never)).toBe(false);
    component.emitSelection({api: {getSelectedRows: () => [row]}});
    expect(selection).toHaveBeenCalledWith([row]);
  });

  it('clears selected rows whenever input data refreshes', () => {
    const component = new DataGridWrapperComponent<object>();
    const deselectAll = jest.fn();

    component.clearSelectionOnDataUpdate({api: {deselectAll}});

    expect(deselectAll).toHaveBeenCalledTimes(1);
  });

  it('creates stable generated identities for rows without a caller-provided key', () => {
    const component = new DataGridWrapperComponent<object>();
    const row = {};

    expect(component.getGridRowId({data: row})).toBe(component.getGridRowId({data: row}));
    expect(component.getGridRowId({data: {}})).not.toBe(component.getGridRowId({data: {}}));
  });

  it('gives duplicate or colliding keys distinct ids while keeping unique supplied ids', () => {
    type Row = {id?: string};
    const component = new DataGridWrapperComponent<Row>();
    const first = {id: 'duplicate'};
    const second = {id: 'duplicate'};
    const missing = {};
    const suppliedCollision = {id: 'row:0'};
    component.rowData = [first, second, missing, suppliedCollision];
    component.getRowId = (row) => row.id;

    const ids = [first, second, missing, suppliedCollision].map(
      (row) => component.getGridRowId({data: row}));
    expect(new Set(ids).size).toBe(4);
    expect(ids[3]).not.toBe(ids[0]);
    expect(component.getGridRowId({data: first})).toBe(ids[0]);
    expect(component.getGridRowId({data: second})).toBe(ids[1]);
    expect(component.getGridRowId({data: missing})).toBe(ids[2]);
  });
});
