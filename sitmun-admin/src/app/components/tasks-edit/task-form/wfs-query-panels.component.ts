import {HttpClient} from '@angular/common/http';
import {ChangeDetectionStrategy, Component, EventEmitter, Input, OnChanges, Output, SimpleChanges, inject} from '@angular/core';
import {MatDialog} from '@angular/material/dialog';

import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {Subject, firstValueFrom, of} from 'rxjs';

import {CartographyService} from '@app/domain';
import {WfsAttributeSchema, isWfsSchema, wfsPermissionRows} from '@app/domain/task/models/wfs-attribute-policy';
import {WfsFieldQueries, WfsQueryPanel, WfsQuerySource, WfsQueryTask, WfsWriteTask, readWfsFieldQueries, wfsConfigWith, wfsPanels, wfsQueryRows} from '@app/domain/task/models/wfs-field-queries';
import {DataGridComponent} from '@app/frontend-gui/src/lib/data-grid/data-grid.component';

import {WfsQueryDialogComponent} from './wfs-query-dialog.component';
import {WfsPanelActionsCellComponent} from './wfs-panel-actions-cell.component';

/** Kept in sync with the server-side limit for comparison panels. */
const MAX_PANELS = 16;

@Component({
  selector: 'app-wfs-query-panels',
  standalone: true,
  imports: [TranslatePipe, DataGridComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    @if (queryConfigurationAvailable === false && cartographyId) {
      <p role="status">{{ 'wfsQuery.saveLayerFirst' | translate }}</p>
    } @else {
      <p>{{ 'wfsQuery.panelsHelp' | translate }}</p>
      <p>{{ 'wfsQuery.xmlPathHelp' | translate }}</p>
      @if (stale) { <p role="alert">{{ 'wfsQuery.stale' | translate }}</p> }
      @if (conflict) { <p role="alert">{{ 'wfsQuery.conflict' | translate }}</p> }
      @if (error) { <p role="alert">{{ 'wfsQuery.catalogError' | translate }}</p> }
      @if (loading) { <p role="status">{{ 'common.loading' | translate }}</p> }
      <app-data-grid [columnDefs]="columns" [getAll]="getRows" [eventRefreshSubscription]="refresh"
        [globalSearch]="true" [readOnly]="!canConfigure" [addButton]="panels.length < MAX_PANELS"
        [deleteButton]="true" [actionButton]="false" [hideDuplicateButton]="true"
        [hideExportButton]="true" [hideSearchReplaceButton]="true" [hideReplaceButton]="true"
        [changeHeightButton]="true" changeTracking="disabled"
        (add)="addPanel()" (remove)="removePanels($event)" />
    }
  `
})
export class WfsQueryPanelsComponent implements OnChanges {
  @Input() cartographyId: number | null = null;
  @Input() policy: unknown;
  @Input() fieldQueries: unknown;
  @Input() queryConfigurationAvailable?: boolean;
  @Output() readonly fieldQueriesChange = new EventEmitter<WfsFieldQueries | null>();
  readonly MAX_PANELS = MAX_PANELS;
  readonly refresh = new Subject<boolean>();
  readonly getRows = () => of(this.panels);
  private readonly http = inject(HttpClient);
  private readonly cartographies = inject(CartographyService);
  private readonly translate = inject(TranslateService);
  private readonly dialog = inject(MatDialog);
  schema?: WfsAttributeSchema;
  loading = false;
  error = false;
  stale = false;
  private queryTasks?: WfsQueryTask[];
  private writeTasks?: WfsWriteTask[];
  columns = this.createColumns();

  get config(): WfsFieldQueries | undefined { return readWfsFieldQueries(this.fieldQueries); }
  get panels(): WfsQueryPanel[] { return wfsPanels(this.config); }
  get canConfigure(): boolean {
    return this.queryConfigurationAvailable !== false && !!this.cartographyId && !this.loading;
  }

  get conflict(): boolean {
    const ids = this.panels.flatMap((panel) => panel.actions ?? []).map((action) => action.taskId);
    return new Set(ids).size !== ids.length;
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['cartographyId']) {
      this.schema = undefined;
      this.stale = false;
      this.error = false;
    }
    if (changes['fieldQueries'] || changes['queryConfigurationAvailable']) {
      this.columns = this.createColumns();
      this.refresh.next(true);
    }
  }

  async addPanel(): Promise<void> {
    await this.openPanelDialog();
  }

  async editPanel(panel: WfsQueryPanel): Promise<void> {
    const index = this.panels.indexOf(panel);
    if (index >= 0) await this.openPanelDialog(index, panel);
  }

  removePanels(selected: WfsQueryPanel[]): void {
    if (!selected.length) return;
    this.emitPanels(this.panels.filter((panel) => !selected.includes(panel)));
  }

  private async openPanelDialog(index?: number, selected?: WfsQueryPanel): Promise<void> {
    if (!this.canConfigure) return;
    if (!this.schema) await this.loadSchema();
    if (!this.schema) return;
    if (this.config && this.config.featureType !== this.schema.featureType) {
      this.stale = true;
      return;
    }
    const [tasks, writeTasks] = await Promise.all([this.loadQueryCatalog(), this.loadWriteCatalog()]);
    if (!tasks || !writeTasks) return;
    const original = this.config;
    const panels = this.panels;
    const others = panels.filter((_panel, current) => current !== index);
    const fields = wfsQueryRows(this.schema, wfsPermissionRows(this.policy, this.schema));
    const geometries = this.schema.attributes.filter((field) => field.geometry);
    const point = geometries.length === 1 && geometries[0].type.endsWith('}PointPropertyType');
    const data = {kind: 'panel' as const, panel: selected, others, fields, tasks, point, writeTasks};
    const dialog = this.dialog.open(WfsQueryDialogComponent, {data, width: '46rem'});
    const result = await firstValueFrom(dialog.afterClosed());
    if (!result || this.config !== original) return;
    const updated = result.remove ? panels.filter((_panel, current) => current !== index)
      : index === undefined ? [...panels, result.panel!]
        : panels.map((panel, current) => current === index ? result.panel! : panel);
    this.emitPanels(updated);
  }

  private emitPanels(panels: WfsQueryPanel[]): void {
    const config = this.config;
    const featureType = this.schema?.featureType ?? config?.featureType;
    if (!this.cartographyId || featureType === undefined) return;
    const next = wfsConfigWith(this.cartographyId, featureType, config?.bindings ?? [], panels);
    this.fieldQueriesChange.emit(next);
  }

  private async loadSchema(): Promise<void> {
    const id = this.cartographyId;
    if (!id || this.loading) return;
    this.loading = true;
    this.error = false;
    try {
      const schema = await firstValueFrom(this.http.get<WfsAttributeSchema>(
        this.cartographies.resourceService.getResourceUrl(`cartographies/${id}/wfs-attribute-schema`)));
      if (this.cartographyId !== id) return;
      if (!isWfsSchema(schema)) throw new Error('Invalid WFS schema');
      this.schema = schema;
    } catch {
      if (this.cartographyId === id) this.error = true; // Keep the saved panels editable when discovery fails.
    } finally {
      if (this.cartographyId === id) this.loading = false;
    }
  }

  private async loadQueryCatalog(): Promise<WfsQueryTask[] | undefined> {
    if (this.queryTasks) return this.queryTasks;
    try {
      return this.queryTasks = await firstValueFrom(this.http.get<WfsQueryTask[]>(
        this.cartographies.resourceService.getResourceUrl('wfs-query-catalog')));
    } catch {
      this.error = true;
      return undefined;
    }
  }

  private async loadWriteCatalog(): Promise<WfsWriteTask[] | undefined> {
    if (this.writeTasks) return this.writeTasks;
    try {
      return this.writeTasks = await firstValueFrom(this.http.get<WfsWriteTask[]>(
        this.cartographies.resourceService.getResourceUrl('wfs-action-catalog')));
    } catch {
      this.error = true;
      return undefined;
    }
  }

  private createColumns() {
    const readOnly = (header: string) => ({headerName: this.translate.instant(header), editable: false, cellClass: 'read-only-cell'});
    return [
      {headerName: '', headerCheckboxSelection: true, headerCheckboxSelectionFilteredOnly: true,
        checkboxSelection: (params: {data?: WfsQueryPanel}) => !!params.data, filter: false, sortable: false,
        editable: false, lockPosition: true, suppressMovable: true, resizable: false,
        width: 56, minWidth: 56, maxWidth: 56, flex: 0,
        cellStyle: {padding: '0', display: 'flex', alignItems: 'center', justifyContent: 'center'}},
      {...readOnly('common.form.title'), field: 'title', flex: 1, minWidth: 180,
        valueGetter: ({data}: {data?: WfsQueryPanel}) => data?.title?.trim() || this.translate.instant('wfsQuery.panel')},
      {...readOnly('wfsQuery.leftSource'), flex: 1, minWidth: 160,
        valueGetter: ({data}: {data?: WfsQueryPanel}) => this.sourceLabel(data?.left)},
      {...readOnly('wfsQuery.rightSource'), flex: 1, minWidth: 160,
        valueGetter: ({data}: {data?: WfsQueryPanel}) => this.sourceLabel(data?.right)},
      {headerName: this.translate.instant('wfsQuery.actions'), colId: 'panelActions',
        width: 120, minWidth: 120, maxWidth: 140, flex: 0, sortable: false, filter: false,
        editable: false, cellRenderer: WfsPanelActionsCellComponent,
        cellStyle: {padding: '0 8px', display: 'flex', alignItems: 'center', justifyContent: 'center'},
        cellRendererParams: {
          edit: (panel: WfsQueryPanel) => void this.editPanel(panel),
          remove: (panel: WfsQueryPanel) => this.removePanels([panel]),
          enabled: () => this.canConfigure
        }}
    ];
  }

  private sourceLabel(source?: WfsQuerySource): string {
    return source?.label?.trim() || (source?.queryTaskId ? `#${source.queryTaskId}` : '');
  }
}
