import {HttpClient} from '@angular/common/http';
import {ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, inject} from '@angular/core';
import {MatDialog} from '@angular/material/dialog';

import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {Subject, Subscription, firstValueFrom, of} from 'rxjs';

import {CartographyService} from '@app/domain';
import {WfsAttributeSchema, WfsPermissionRow, wfsPermissionRows} from '@app/domain/task/models/wfs-attribute-policy';
import {WfsFieldQueries, WfsQueryPanel, WfsQuerySource, WfsQueryTask, WfsWriteTask, readWfsFieldQueries, wfsConfigWith, wfsPanels, wfsQueryRows} from '@app/domain/task/models/wfs-field-queries';
import {DataGridComponent} from '@app/frontend-gui/src/lib/data-grid/data-grid.component';
import {WfsAttributeSchemaService, WfsAttributeSchemaState} from '@app/services/wfs-attribute-schema.service';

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
      @if (catalogError) { <p role="alert">{{ 'wfsQuery.catalogError' | translate }}</p> }
      @if (schemaError) { <p role="alert">{{ 'wfsQuery.schemaUnavailable' | translate }}</p> }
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
export class WfsQueryPanelsComponent implements OnChanges, OnDestroy {
  @Input() cartographyId: number | null = null;
  @Input() policy: unknown;
  @Input() fieldQueries: unknown;
  @Input() queryConfigurationAvailable?: boolean;
  @Output() readonly fieldQueriesChange = new EventEmitter<WfsFieldQueries | null>();
  readonly MAX_PANELS = MAX_PANELS;
  readonly refresh = new Subject<boolean>();
  readonly getRows = () => of(this.panels);
  private readonly http = inject(HttpClient);
  private readonly schemaService = inject(WfsAttributeSchemaService);
  private readonly cartographies = inject(CartographyService);
  private readonly translate = inject(TranslateService);
  private readonly dialog = inject(MatDialog);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private schemaSubscription?: Subscription;
  private revision = 0;
  private alive = true;
  private schemaState: WfsAttributeSchemaState = {cartographyId: null, loading: false, error: false};
  private queryTasks?: WfsQueryTask[];
  private writeTasks?: WfsWriteTask[];
  private catalogsRevision?: number;
  private catalogsCartographyId?: number | null;
  catalogError = false;
  stale = false;
  columns = this.createColumns();

  ngOnDestroy(): void {
    this.alive = false;
    this.revision++;
    this.schemaSubscription?.unsubscribe();
  }

  get schema(): WfsAttributeSchema | undefined {
    return this.schemaState.cartographyId === this.cartographyId ? this.schemaState.schema : undefined;
  }
  get loading(): boolean {
    return this.schemaState.cartographyId === this.cartographyId && this.schemaState.loading;
  }
  get schemaError(): boolean {
    return this.schemaState.cartographyId === this.cartographyId && this.schemaState.error;
  }
  get error(): boolean { return this.catalogError || this.schemaError; }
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
    this.revision++;
    if (changes['cartographyId']) {
      this.catalogError = false;
      this.queryTasks = undefined;
      this.writeTasks = undefined;
      this.catalogsRevision = undefined;
      this.catalogsCartographyId = undefined;
      this.stale = false;
      this.schemaState = {cartographyId: this.cartographyId, loading: false, error: false};
      this.schemaSubscription?.unsubscribe();
      this.schemaSubscription = this.schemaService.state$.subscribe((state) => this.onSchemaState(state));
      void this.schemaService.load(this.cartographyId);
    }
    if (changes['fieldQueries'] || changes['queryConfigurationAvailable'] || changes['cartographyId']) {
      this.columns = this.createColumns();
      this.refresh.next(true);
      this.updateStale();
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
    if (!selected.length || !this.canConfigure) return;
    this.emitPanels(this.panels.filter((panel) => !selected.includes(panel)));
  }

  private onSchemaState(state: WfsAttributeSchemaState): void {
    if (!this.alive || state.cartographyId !== this.cartographyId) return;
    const schemaChanged = state.schema !== this.schemaState.schema;
    this.schemaState = state;
    if (schemaChanged) {
      this.revision++;
      this.queryTasks = undefined;
      this.writeTasks = undefined;
      this.catalogsRevision = undefined;
      this.catalogsCartographyId = undefined;
      this.catalogError = false;
    }
    this.updateStale();
    this.changeDetector.markForCheck();
  }

  private updateStale(): void {
    this.stale = !!(this.schema && this.config && this.config.featureType !== this.schema.featureType);
  }

  private async openPanelDialog(index?: number, selected?: WfsQueryPanel): Promise<void> {
    if (!this.canConfigure) return;
    const cartographyId = this.cartographyId;
    if (!cartographyId) return;
    const sourceConfig = this.fieldQueries;
    const original = this.config;
    if (!this.schema && !original) return;
    if (!this.schema) await this.schemaService.load(cartographyId);
    if (!this.alive || this.cartographyId !== cartographyId || this.fieldQueries !== sourceConfig
        || !this.canConfigure) return;
    const schema = this.schema;
    if (!schema && !original) return;
    if (schema && original && original.featureType !== schema.featureType) {
      this.stale = true;
      return;
    }
    const revision = this.revision;
    const originalJson = JSON.stringify(this.fieldQueries);
    const catalogs = await this.loadCatalogs(revision, cartographyId);
    if (!catalogs || !this.alive || this.cartographyId !== cartographyId || this.revision !== revision
        || this.fieldQueries !== sourceConfig || !this.canConfigure) return;
    const panels = this.panels;
    const others = panels.filter((_panel, current) => current !== index);
    const fields = schema ? wfsQueryRows(schema, wfsPermissionRows(this.policy, schema)) : this.savedFields(original);
    const geometries = schema?.attributes.filter((field) => field.geometry) ?? [];
    const point = geometries.length === 1 && geometries[0].type.endsWith('}PointPropertyType');
    const data = {kind: 'panel' as const, panel: selected, others, fields, tasks: catalogs.tasks,
      point, writeTasks: catalogs.writeTasks};
    const dialog = this.dialog.open(WfsQueryDialogComponent, {data, width: '46rem'});
    const result = await firstValueFrom(dialog.afterClosed());
    if (!result || !this.alive || this.cartographyId !== cartographyId || this.revision !== revision
        || this.fieldQueries !== sourceConfig || JSON.stringify(this.fieldQueries) !== originalJson
        || !this.canConfigure) return;
    const updated = result.remove ? panels.filter((_panel, current) => current !== index)
      : index === undefined ? [...panels, result.panel!]
        : panels.map((panel, current) => current === index ? result.panel! : panel);
    this.emitPanels(updated);
  }

  private savedFields(config: WfsFieldQueries | undefined): WfsPermissionRow[] {
    const identities = new Set<string>();
    const panels = [...this.panels, ...(config?.panel ? [config.panel] : [])];
    for (const panel of panels) {
      for (const source of [panel.left, panel.right]) {
        for (const input of source.inputs) if (input.fromField) identities.add(input.fromField);
      }
      for (const action of panel.actions ?? []) {
        if (action.reconciliation) {
          for (const input of action.reconciliation.inputs) if (input.fromField) identities.add(input.fromField);
        }
      }
    }
    return [...identities].map((identity) => {
      const separator = identity.indexOf('}');
      return {name: separator >= 0 ? identity.slice(separator + 1) : identity,
        namespace: separator > 1 ? identity.slice(1, separator) : '',
        identity, visible: true, editable: true, generated: false};
    });
  }

  private emitPanels(panels: WfsQueryPanel[]): void {
    const config = this.config;
    const featureType = this.schema?.featureType ?? config?.featureType;
    if (!this.cartographyId || featureType === undefined) return;
    const next = wfsConfigWith(this.cartographyId, featureType, config?.bindings ?? [], panels);
    this.fieldQueriesChange.emit(next);
  }

  private async loadCatalogs(revision: number, cartographyId: number):
    Promise<{tasks: WfsQueryTask[]; writeTasks: WfsWriteTask[]} | undefined> {
    if (this.queryTasks && this.writeTasks && this.catalogsRevision === revision
        && this.catalogsCartographyId === cartographyId) {
      return {tasks: this.queryTasks, writeTasks: this.writeTasks};
    }
    try {
      const [tasks, writeTasks] = await Promise.all([
        firstValueFrom(this.http.get<WfsQueryTask[]>(this.cartographies.resourceService.getResourceUrl('wfs-query-catalog'))),
        firstValueFrom(this.http.get<WfsWriteTask[]>(this.cartographies.resourceService.getResourceUrl('wfs-action-catalog')))
      ]);
      if (!this.alive || this.cartographyId !== cartographyId || this.revision !== revision) return undefined;
      this.queryTasks = tasks;
      this.writeTasks = writeTasks;
      this.catalogsRevision = revision;
      this.catalogsCartographyId = cartographyId;
      this.catalogError = false;
      this.changeDetector.markForCheck();
      return {tasks, writeTasks};
    } catch {
      if (this.alive && this.cartographyId === cartographyId && this.revision === revision) {
        this.catalogError = true;
        this.changeDetector.markForCheck();
      }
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
