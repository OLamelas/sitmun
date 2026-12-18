import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';
import { AgGridModule } from '@ag-grid-community/angular';
import { ClientSideRowModelModule } from '@ag-grid-community/client-side-row-model';
import { CommunityFeaturesModule, ModuleRegistry } from '@ag-grid-community/core';
import type { ColDef, GridOptions, IRowNode, RowSelectionOptions } from '@ag-grid-community/core';
import { MatCardModule } from '@angular/material/card';

ModuleRegistry.registerModules([CommunityFeaturesModule, ClientSideRowModelModule]);

@Component({
  selector: 'app-data-grid-wrapper',
  standalone: true,
  imports: [AgGridModule, MatCardModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./data-grid-wrapper.component.scss'],
  template: `
    <mat-card appearance="outlined">
      <mat-card-content class="grid-container" role="region" [attr.aria-label]="ariaLabel">
        <ag-grid-angular
          class="ag-theme-material"
          [attr.aria-label]="ariaLabel"
          [rowData]="rowData"
          [columnDefs]="columnDefs"
          [gridOptions]="gridOptions"
          [rowSelection]="rowSelection"
          [getRowId]="getGridRowId"
          [animateRows]="true"
          [pagination]="false"
          [domLayout]="domLayout"
          (rowDataUpdated)="clearSelectionOnDataUpdate($event)"
          (selectionChanged)="emitSelection($event)">
        </ag-grid-angular>
      </mat-card-content>
    </mat-card>
  `
})
export class DataGridWrapperComponent<T extends object> {
  @Input() rowData: T[] = [];
  @Input() columnDefs: ColDef<T>[] = [];
  @Input() isRowSelectable: (data: T) => boolean = () => true;
  @Input() getRowId?: (data: T) => string | undefined;
  @Input() ariaLabel = 'Data grid';
  @Output() selectionChange = new EventEmitter<T[]>();
  readonly domLayout: 'autoHeight' = 'autoHeight';
  private readonly generatedRowIds = new WeakMap<T, string>();
  private nextGeneratedRowId = 0;

  readonly rowSelection: RowSelectionOptions<T> = {
    mode: 'multiRow',
    checkboxes: true,
    headerCheckbox: true,
    enableClickSelection: false,
    isRowSelectable: (node: IRowNode<T>) => this.canSelectNode(node)
  };
  gridOptions: GridOptions<T> = {
    defaultColDef: {
      resizable: true,
      sortable: false,
      filter: false,
      wrapText: true,
      autoHeight: true,
      minWidth: 120,
      suppressHeaderMenuButton: true
    },
    selectionColumnDef: {width: 108, resizable: false}
  };
  readonly canSelectNode = (node: IRowNode<T>): boolean => !!node.data && this.isRowSelectable(node.data);
  readonly getGridRowId = (params: {data: T}): string => {
    const data = params.data;
    const rows = Array.isArray(this.rowData) ? this.rowData : [];
    const supplied = this.getRowId?.(data);
    if (supplied !== undefined && !rows.some(
      (other) => other !== data &&
        (this.getRowId?.(other) === supplied || this.generatedRowIds.get(other) === supplied))) {
      return supplied;
    }
    let id = this.generatedRowIds.get(data);
    if (id === undefined || rows.some((other) => this.getRowId?.(other) === id)) {
      do {
        id = `row:${this.nextGeneratedRowId++}`;
      } while (rows.some((other) => this.getRowId?.(other) === id));
      this.generatedRowIds.set(data, id);
    }
    return id;
  };

  emitSelection(event: {api: {getSelectedRows(): T[]}}): void {
    this.selectionChange.emit(event.api.getSelectedRows());
  }

  clearSelectionOnDataUpdate(event: {api: {deselectAll(): void}}): void {
    event.api.deselectAll();
  }
}
