import {HttpClient} from '@angular/common/http';
import {ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, ViewChild, inject} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';
import {MAT_CHECKBOX_DEFAULT_OPTIONS, MatCheckboxModule} from '@angular/material/checkbox';
import {MatDialog} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import {MatTooltipModule} from '@angular/material/tooltip';
import {ICellRendererAngularComp} from '@ag-grid-community/angular';
import {ICellRendererParams, IHeaderParams} from '@ag-grid-community/core';
import {IHeaderAngularComp} from '@ag-grid-community/angular';
import {TranslatePipe, TranslateService} from '@ngx-translate/core';
import {EMPTY, Subject, Subscription, catchError, defer, firstValueFrom, of, switchMap} from 'rxjs';
import {CartographyService} from '@app/domain';
import {CartographyParameter} from '@app/domain/cartography/models/cartography-parameter.model';
import {WfsAttributePolicy, WfsAttributeSchema, WfsPermissionRow, isCompatibleWfsPolicy, wfsPermissionRows, wfsPolicyFromRows} from '@app/domain/task/models/wfs-attribute-policy';
import {WfsAttributeSchemaService} from '@app/services/wfs-attribute-schema.service';
import {WfsFieldQueries, WfsPendingQuery, WfsQueryBinding, WfsQueryPanel, WfsQueryTask, compatibleWfsBindings, readWfsFieldQueries, readWfsPendingQueries, withoutPendingQuery, wfsConfigWith, wfsPanels, wfsQueryRows} from '@app/domain/task/models/wfs-field-queries';
import {DataGridComponent} from '@app/frontend-gui/src/lib/data-grid/data-grid.component';
import {WfsQueryDialogComponent} from './wfs-query-dialog.component';

function newBindingId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID() : `binding-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

type QueryCellParams = ICellRendererParams<WfsPermissionRow> & {
  label: (row: WfsPermissionRow) => string;
  enabled: (row: WfsPermissionRow) => boolean;
  binding: (row: WfsPermissionRow) => WfsQueryBinding | undefined;
  pending: (row: WfsPermissionRow) => WfsPendingQuery | undefined;
  assign: (row: WfsPermissionRow) => void;
  configure: (row: WfsPermissionRow) => void;
  remove: (row: WfsPermissionRow) => void;
  stop: (row: WfsPermissionRow) => void;
};

@Component({
  selector: 'app-wfs-query-cell',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe],
  template: `
    @if (params.data; as row) {
      @if (params.binding(row); as binding) {
        <span>{{ params.label(row) }}</span>
        <button mat-icon-button type="button" [disabled]="!params.enabled(row)"
          [attr.aria-label]="'wfsQuery.configure' | translate" [matTooltip]="'wfsQuery.configure' | translate"
          (click)="$event.stopPropagation(); params.configure(row)"><mat-icon>edit</mat-icon></button>
        <button mat-icon-button type="button" [disabled]="!params.enabled(row)"
          [attr.aria-label]="'wfsQuery.removeQuery' | translate" [matTooltip]="'wfsQuery.removeQuery' | translate"
          (click)="$event.stopPropagation(); params.remove(row)"><mat-icon>delete</mat-icon></button>
      } @else if (params.pending(row)) {
        <span>{{ params.label(row) }}</span>
        <span role="status">{{ 'wfsQuery.pending' | translate }}</span>
        <button mat-icon-button type="button" [disabled]="!params.enabled(row)"
          [attr.aria-label]="'wfsQuery.configure' | translate" [matTooltip]="'wfsQuery.configure' | translate"
          (click)="$event.stopPropagation(); params.configure(row)"><mat-icon>edit</mat-icon></button>
        <button mat-icon-button type="button" [disabled]="!params.enabled(row)"
          [attr.aria-label]="'wfsQuery.stopPending' | translate" [matTooltip]="'wfsQuery.stopPending' | translate"
          (click)="$event.stopPropagation(); params.stop(row)"><mat-icon>delete</mat-icon></button>
      } @else {
        <button mat-icon-button type="button" [disabled]="!params.enabled(row)"
          [attr.aria-label]="'wfsQuery.assign' | translate" [matTooltip]="'wfsQuery.assign' | translate"
          (click)="$event.stopPropagation(); params.assign(row)">
          <mat-icon fontSet="material-icons-round">add_circle_outline</mat-icon>
        </button>
      }
    }
  `
})
export class WfsQueryCellComponent implements ICellRendererAngularComp {
  params!: QueryCellParams;
  agInit(params: QueryCellParams): void { this.params = params; }
  refresh(params: QueryCellParams): boolean { this.params = params; return true; }
}

type PermissionCellParams = ICellRendererParams<WfsPermissionRow> & {
  kind: 'editable' | 'visible' | 'generated';
  toggle: (row: WfsPermissionRow, kind: 'editable' | 'visible' | 'generated', checked: boolean) => void;
};

// Keep the checkbox bound to the current permissions while confirmation is pending.
const permissionCheckboxOptions = {provide: MAT_CHECKBOX_DEFAULT_OPTIONS, useValue: {clickAction: 'noop'}};

@Component({
  selector: 'app-wfs-permission-checkbox',
  standalone: true,
  imports: [MatCheckboxModule, TranslatePipe],
  viewProviders: [permissionCheckboxOptions],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <mat-checkbox #checkbox="matCheckbox" [checked]="params.data?.[params.kind] === true"
      [disabled]="!params.data || (params.kind === 'editable' && !params.data.visible)"
      [aria-label]="('wfsAttributePolicy.' + params.kind | translate) + ' ' + (params.data?.name || '') + ' ' + (params.data?.namespace || '')"
      (click)="!checkbox.disabled && params.data && params.toggle(params.data, params.kind, !checkbox.checked)" />
  `
})
export class WfsPermissionCheckboxComponent implements ICellRendererAngularComp {
  @Input() params!: PermissionCellParams;
  agInit(params: PermissionCellParams): void { this.params = params; }
  refresh(params: PermissionCellParams): boolean { this.params = params; return true; }
}

type PermissionHeaderParams = IHeaderParams & {
  kind: 'visible' | 'editable';
  all: (kind: 'visible' | 'editable') => boolean;
  some: (kind: 'visible' | 'editable') => boolean;
  eligible: (kind: 'visible' | 'editable') => boolean;
  toggle: (kind: 'visible' | 'editable', checked: boolean) => void;
  updates: Subject<boolean>;
};

@Component({
  selector: 'app-wfs-permission-header',
  standalone: true,
  imports: [MatCheckboxModule, TranslatePipe],
  viewProviders: [permissionCheckboxOptions],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <mat-checkbox [checked]="checked" [indeterminate]="indeterminate" [disabled]="disabled"
      [aria-label]="('wfsAttributePolicy.' + (params.kind === 'visible' ? 'allVisible' : 'allEditable')) | translate"
      (click)="$event.stopPropagation(); toggle()" />
    <span (click)="sort($event)">{{ params.displayName }}{{ sortIndicator }}</span>
  `
})
export class WfsPermissionHeaderComponent implements IHeaderAngularComp, OnDestroy {
  params!: PermissionHeaderParams;
  checked = false;
  indeterminate = false;
  disabled = true;
  sortIndicator = '';
  private readonly changeDetector = inject(ChangeDetectorRef);
  private subscription?: Subscription;
  private readonly update = () => {
    this.checked = this.params.all(this.params.kind);
    this.indeterminate = this.params.some(this.params.kind);
    this.disabled = !this.params.eligible(this.params.kind);
    this.params.eGridHeader.setAttribute('aria-checked', this.indeterminate ? 'mixed' : String(this.checked));
    this.params.eGridHeader.setAttribute('aria-disabled', String(this.disabled));
    this.changeDetector.markForCheck();
  };
  private readonly onHeaderKeydown = (event: KeyboardEvent) => {
    if (event.key !== ' ' || event.target !== this.params.eGridHeader) return;
    event.preventDefault();
    event.stopPropagation();
    this.toggle();
  };
  private readonly updateSort = () => {
    const sort = this.params.column.getSort();
    this.sortIndicator = sort === 'asc' ? ' ↑' : sort === 'desc' ? ' ↓' : '';
    this.changeDetector.markForCheck();
  };

  agInit(params: PermissionHeaderParams): void {
    this.params = params;
    params.eGridHeader.addEventListener('keydown', this.onHeaderKeydown, true);
    params.api.addEventListener('filterChanged', this.update);
    params.api.addEventListener('modelUpdated', this.update);
    params.column.addEventListener('sortChanged', this.updateSort);
    this.subscription = params.updates.subscribe(this.update);
    this.update();
    this.updateSort();
  }

  refresh(params: PermissionHeaderParams): boolean {
    this.params = params;
    this.update();
    this.updateSort();
    return true;
  }

  sort(event: MouseEvent): void {
    if (this.params.enableSorting) this.params.progressSort(event.shiftKey);
  }

  toggle(): void {
    if (!this.disabled) this.params.toggle(this.params.kind, !this.checked);
  }

  ngOnDestroy(): void {
    this.params.api.removeEventListener('filterChanged', this.update);
    this.params.eGridHeader.removeEventListener('keydown', this.onHeaderKeydown, true);
    this.params.eGridHeader.removeAttribute('aria-checked');
    this.params.eGridHeader.removeAttribute('aria-disabled');
    this.params.api.removeEventListener('modelUpdated', this.update);
    this.params.column.removeEventListener('sortChanged', this.updateSort);
    this.subscription?.unsubscribe();
  }
}

@Component({
  selector: 'app-wfs-attribute-permissions',
  standalone: true,
  imports: [TranslatePipe, MatButtonModule, MatCheckboxModule, DataGridComponent, WfsQueryCellComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <p>{{ 'wfsAttributePolicy.help' | translate }}</p>
    <p>{{ 'wfsAttributePolicy.presentationWarning' | translate }}</p>
    <button mat-raised-button color="primary" class="sitmun-mat-button-margin" type="button"
      [disabled]="!cartographyId || loading" [attr.aria-busy]="loading" (click)="load()">{{ 'wfsAttributePolicy.load' | translate }}</button>
    @if (loading) { <p role="status">{{ 'common.loading' | translate }}</p> }
    @if (error) { <p role="alert">{{ 'wfsAttributePolicy.loadError' | translate }}</p> }
    @if (incompatiblePolicy) { <p role="alert">{{ 'wfsAttributePolicy.incompatible' | translate }}</p> }
    @if (queryConfigurationAvailable === false && cartographyId) {
      <p role="status">{{ 'wfsQuery.saveLayerFirst' | translate }}</p>
    }
    @if (queryWarning) { <p role="alert">{{ ('wfsQuery.' + queryWarning) | translate }}</p> }
    @if (queryError) { <p role="alert">{{ 'wfsQuery.catalogError' | translate }}</p> }
    @if (crossTaskConflicts.length) {
      <p role="alert">{{ 'wfsQuery.crossTaskConflict' | translate }} {{ crossTaskConflicts.join(', ') }}</p>
    }
    @if (fieldQueries && queryWarning && queryConfigurationAvailable) {
      <button mat-button type="button" (click)="removeAllQueries()">{{ 'wfsQuery.removeConfiguration' | translate }}</button>
      @if (config && (!schema || queryWarning === 'obsolete')) {
        <ul>
          @for (binding of config.bindings; track binding.id) {
            @for (target of binding.result.targets; track target.targetField) {
              <li><code>{{ target.targetField }}</code>
                <button mat-button type="button" (click)="removeRowBindingByIdentity(target.targetField)">
                  {{ 'wfsQuery.remove' | translate }}
                </button>
              </li>
            }
          }
        </ul>
      }
    }
    @if (schema && !loading && !incompatiblePolicy) {
      @if (obsoleteAttributes.length) {
        <p>{{ 'wfsAttributePolicy.obsolete' | translate }}</p>
        <ul>
          @for (identity of obsoleteAttributes; track identity) {
            <li><code>{{ identity }}</code></li>
          }
        </ul>
      }
      <app-data-grid [columnDefs]="columns" [getAll]="getRows" [eventRefreshSubscription]="refresh"
        [globalSearch]="true" [actionButton]="false" [hideDuplicateButton]="true"
        [hideSearchReplaceButton]="true" [hideReplaceButton]="true" changeTracking="disabled" />
    }
  `
})
export class WfsAttributePermissionsComponent implements OnChanges, OnDestroy {
  @ViewChild(DataGridComponent) grid?: DataGridComponent;
  @Input() cartographyId: number | null = null;
  @Input() taskContext: unknown;
  @Input() formats: readonly {value: string; description: string}[] = [];
  @Input() policy: unknown;
  @Input() autoLoadSavedPolicy = false;
  @Input() queryConfigurationAvailable?: boolean;
  @Input() fieldQueries: unknown;
  @Input() pendingQueries?: WfsPendingQuery[];
  @Output() readonly policyChange = new EventEmitter<WfsAttributePolicy>();
  @Output() readonly fieldQueriesChange = new EventEmitter<WfsFieldQueries | null>();
  @Output() readonly pendingQueriesChange = new EventEmitter<WfsPendingQuery[]>();
  private readonly http = inject(HttpClient);
  private readonly cartographies = inject(CartographyService);
  private readonly translate = inject(TranslateService);
  private readonly dialog = inject(MatDialog);
  private readonly schemas = inject(WfsAttributeSchemaService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private revision = 0;
  private metadataSubscription?: Subscription;
  private schemaSubscription?: Subscription;
  private autoLoadTimeout?: ReturnType<typeof setTimeout>;
  private schemaLoading = false;
  private parameters: CartographyParameter[] = [];
  private queryTasks?: WfsQueryTask[];
  private queryCatalogRequest?: Promise<WfsQueryTask[] | undefined>;
  private queryLoading = false;
  schema?: WfsAttributeSchema;
  rows: WfsPermissionRow[] = [];
  loading = false;
  error = false;
  incompatiblePolicy = false;
  queryError = false;
  crossTaskConflicts: string[] = [];
  readonly refresh = new Subject<boolean>();
  readonly getRows = () => of(this.rows);
  columns = this.createColumns();

  get config(): WfsFieldQueries | undefined { return readWfsFieldQueries(this.fieldQueries); }
  get panels(): WfsQueryPanel[] { return wfsPanels(this.config); }
  private get pending(): WfsPendingQuery[] { return readWfsPendingQueries(this.pendingQueries); }
  get canConfigureQueries(): boolean {
    const config = this.config;
    return !!this.schema && (!this.fieldQueries ||
      config?.cartographyId === this.cartographyId && config.featureType === this.schema.featureType);
  }

  get queryWarning(): string | undefined {
    if (!this.fieldQueries) return undefined;
    const config = this.config;
    if (!config || config.cartographyId !== this.cartographyId || this.schema && config.featureType !== this.schema.featureType) return 'stale';
    if (this.error) return 'schemaUnavailable';
    if (!compatibleWfsBindings(config.bindings)) return 'conflict';
    if (this.schema && config.bindings.some((binding) => {
      const fields = wfsQueryRows(this.schema!, this.rows);
      return !binding.result.targets.every((target) => fields.some((row) =>
        row.identity === target.targetField && row.editable && !row.generated)) ||
        binding.inputs.some((input) => input.fromField && !fields.some((row) => row.identity === input.fromField));
    })) return 'obsolete';
    const ids = [...config.bindings.map((binding) => binding.queryTaskId),
      ...this.panels.flatMap((panel) => [panel.left.queryTaskId, panel.right.queryTaskId])];
    const actionIds = this.panels.flatMap((panel) => panel.actions ?? []).map((action) => action.taskId);
    if (new Set(actionIds).size !== actionIds.length) return 'conflict';
    return this.queryTasks && ids.some((id) => !this.queryTasks?.some((item) => item.id === id)) ? 'obsolete' : undefined;
  }
  get obsoleteAttributes(): string[] {
    if (!this.schema || !isCompatibleWfsPolicy(this.policy, this.schema)) return [];
    return [...new Set([...(this.policy.obsoleteAttributes ?? []), ...(this.policy.version === 2 ? this.policy.obsoleteHiddenAttributes ?? [] : []),
      ...(this.policy.version === 2 ? this.policy.obsoleteGeneratedAttributes ?? [] : [])])];
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['cartographyId'] && !changes['taskContext']) {
      if (changes['policy'] && this.schema) {
        this.incompatiblePolicy = this.policy != null && !isCompatibleWfsPolicy(this.policy, this.schema);
        this.rows = wfsPermissionRows(this.policy, this.schema);
        this.sortRows();
        this.refresh.next(true);
      }
      if (changes['formats'] || changes['queryConfigurationAvailable']) this.columns = this.createColumns();
      if (changes['fieldQueries'] || changes['pendingQueries']) this.refresh.next(true);
      if (changes['fieldQueries'] && this.fieldQueries && this.queryConfigurationAvailable && !this.queryTasks) {
        void this.loadQueryCatalog();
      }
      return;
    }
    if (this.autoLoadTimeout) clearTimeout(this.autoLoadTimeout);
    this.revision++;
    this.metadataSubscription?.unsubscribe();
    this.schema = undefined;
    this.rows = [];
    this.parameters = [];
    this.loading = false;
    this.error = false;
    this.incompatiblePolicy = false;
    this.queryTasks = undefined;
    this.queryCatalogRequest = undefined;
    this.queryError = false;
    this.crossTaskConflicts = [];
    this.queryLoading = false;
    this.schemaLoading = false;
    this.columns = this.createColumns();
    this.schemaSubscription?.unsubscribe();
    this.schemaSubscription = this.schemas.state$.subscribe((state) => {
      if (state.cartographyId !== this.cartographyId) return;
      this.schemaLoading = state.loading;
      this.error = state.error;
      if (state.schema) {
        this.schema = state.schema;
        this.incompatiblePolicy = this.policy != null && !isCompatibleWfsPolicy(this.policy, state.schema);
        this.rows = wfsPermissionRows(this.policy, state.schema);
        this.sortRows();
      }
      this.refresh.next(true);
      this.changeDetector.markForCheck();
    });
    const openingTask = changes['cartographyId']?.firstChange || !!changes['taskContext'];
    if (openingTask && this.autoLoadSavedPolicy) {
      this.autoLoadTimeout = setTimeout(() => {
        this.autoLoadTimeout = undefined;
        if (this.autoLoadSavedPolicy) void this.load(false);
      });
    }
    if (this.cartographyId && this.fieldQueries) void this.loadQueryCatalog();
  }

  ngOnDestroy(): void {
    if (this.autoLoadTimeout) clearTimeout(this.autoLoadTimeout);
    this.revision++;
    this.metadataSubscription?.unsubscribe();
    this.schemaSubscription?.unsubscribe();
    this.refresh.complete();
  }

  async load(refresh = true): Promise<void> {
    if (!this.cartographyId || this.loading) return;
    const revision = ++this.revision;
    const id = this.cartographyId;
    this.metadataSubscription?.unsubscribe();
    this.loading = true;
    this.error = false;
    try {
      const schema = await this.schemas.load(id, refresh && !this.schemaLoading);
      if (this.revision !== revision || this.cartographyId !== id) return;
      if (!schema) {
        this.error = true;
        return;
      }
      this.schema = schema;
      this.incompatiblePolicy = this.policy != null && !isCompatibleWfsPolicy(this.policy, schema);
      this.rows = wfsPermissionRows(this.policy, schema);
      if (isCompatibleWfsPolicy(this.policy, schema)) {
        const current = new Set(this.rows.map((row) => row.identity));
        const editable = new Set(this.rows.filter((row) => !row.generated).map((row) => row.identity));
        const updated = {...this.policy};
        let changed = false;
        for (const [active, obsolete] of [['editableAttributes', 'obsoleteAttributes'],
          ['hiddenAttributes', 'obsoleteHiddenAttributes'], ['generatedAttributes', 'obsoleteGeneratedAttributes']] as const) {
          if (updated.version === 1 && active !== 'editableAttributes') continue;
          const values = updated[active] ?? [];
          const eligible = active === 'editableAttributes' ? editable : current;
          const missing = values.filter((identity) => !eligible.has(identity));
          if (!missing.length) continue;
          updated[active] = values.filter((identity) => eligible.has(identity));
          updated[obsolete] = [...new Set([...(updated[obsolete] ?? []), ...missing])];
          changed = true;
        }
        if (changed) {
          this.policy = updated;
          this.policyChange.emit(updated);
        }
      }
      this.parameters = [];
      this.sortRows();
      this.loading = false;
      this.refresh.next(true);
      // Metadata only enriches existing rows; it never determines permissions.
      this.metadataSubscription = defer(() => this.cartographies.fetchRawById(id)).pipe(
        switchMap((layer) => layer.getRelationArrayEx(CartographyParameter, 'parameters')),
        catchError(() => EMPTY)
      ).subscribe((parameters) => {
        if (this.revision !== revision || this.cartographyId !== id) return;
        this.parameters = parameters.filter((parameter) => parameter.type === 'INFO');
        this.sortRows();
        this.refresh.next(true);
      });
    } catch {
      if (this.revision === revision) this.error = true; // Never emit or erase saved policy on failure.
    } finally { if (this.revision === revision) this.loading = false; }
  }

  presentation(row: WfsPermissionRow): CartographyParameter | undefined {
    const matches = this.parameters.filter((parameter) => parameter.name === row.name);
    return matches.length === 1 ? matches[0] : undefined;
  }

  private sortRows(): void {
    this.rows.sort((a, b) => Number(this.presentation(a)?.order ?? Number.MAX_SAFE_INTEGER) - Number(this.presentation(b)?.order ?? Number.MAX_SAFE_INTEGER));
  }

  private createColumns() {
    const readOnly = (header: string, field: string) => ({
      headerName: this.translate.instant(header), field, editable: false, cellClass: 'read-only-cell'
    });
    return [
      ...(['editable', 'visible', 'generated'] as const).map((kind) => ({
        ...readOnly(`wfsAttributePolicy.${kind}`, kind), cellClass: 'sitmun-centered-cell',
        cellRenderer: WfsPermissionCheckboxComponent, filter: false,
        ...(kind === 'generated' ? {} : {
          headerComponent: WfsPermissionHeaderComponent,
          headerComponentParams: {kind, all: (type: 'visible' | 'editable') => this.allFiltered(type),
            some: (type: 'visible' | 'editable') => this.someFiltered(type),
            eligible: (type: 'visible' | 'editable') => this.filteredRows(type).length > 0,
            toggle: (type: 'visible' | 'editable', checked: boolean) => this.toggleFiltered(type, checked),
            updates: this.refresh}
        }),
        cellRendererParams: {kind, toggle: (row: WfsPermissionRow, type: typeof kind, checked: boolean) =>
          this.setPermission(row, type, checked)}
      })),
      readOnly('common.form.name', 'name'),
      {...readOnly('common.form.label', 'label'), valueGetter: ({data}: {data?: WfsPermissionRow}) =>
        data ? this.presentation(data)?.value || data.name : ''},
      readOnly('wfsAttributePolicy.namespace', 'namespace'),
      {...readOnly('wfsAttributePolicy.format', 'format'), valueGetter: ({data}: {data?: WfsPermissionRow}) => {
        const format = data ? this.presentation(data)?.format : null;
        return this.formats.find((item) => item.value === (format || 'AUTO'))?.description || format || '';
      }},
      {...readOnly('wfsAttributePolicy.order', 'order'), valueGetter: ({data}: {data?: WfsPermissionRow}) =>
        data ? this.presentation(data)?.order ?? '' : ''},
      {...readOnly('wfsQuery.linked', 'query'), minWidth: 150, cellRenderer: WfsQueryCellComponent, filter: false,
        cellRendererParams: {
          label: (row: WfsPermissionRow) => this.queryLabel(row),
          enabled: (row: WfsPermissionRow) => this.canEditQueryRow(row),
          binding: (row: WfsPermissionRow) => this.queryBinding(row),
          pending: (row: WfsPermissionRow) => this.pendingQuery(row),
          assign: (row: WfsPermissionRow) => void this.assignQuery(row),
          configure: (row: WfsPermissionRow) => void this.configureQuery(row),
          remove: (row: WfsPermissionRow) => this.removeRowBinding(row),
          stop: (row: WfsPermissionRow) => this.stopPending(row)
        }}
    ];
  }

  private canEditQueryRow(row: WfsPermissionRow): boolean {
    return this.queryConfigurationAvailable === true && this.canConfigureQueries && !this.queryLoading
      && (!!this.pendingQuery(row) || this.queryBinding(row) !== undefined
        || wfsQueryRows(this.schema!, this.rows).some((field) => field.identity === row.identity));
  }

  queryBinding(row: WfsPermissionRow): WfsQueryBinding | undefined {
    return this.config?.bindings.find((item) =>
      item.result.targets.some((target) => target.targetField === row.identity));
  }

  pendingQuery(row: WfsPermissionRow): WfsPendingQuery | undefined {
    return this.pending.find((item) => item.field === row.identity);
  }

  queryLabel(row: WfsPermissionRow): string {
    const binding = this.queryBinding(row);
    if (binding) return this.queryTasks?.find((task) => task.id === binding.queryTaskId)?.name ?? `#${binding.queryTaskId}`;
    const pending = this.pendingQuery(row);
    if (pending) return pending.taskName;
    return this.translate.instant('wfsQuery.assign');
  }

  private loadQueryCatalog(): Promise<WfsQueryTask[] | undefined> {
    if (this.queryTasks) return Promise.resolve(this.queryTasks);
    if (this.queryCatalogRequest) return this.queryCatalogRequest;
    const revision = this.revision;
    this.queryLoading = true;
    this.queryError = false;
    const request = (async (): Promise<WfsQueryTask[] | undefined> => {
      try {
        const catalog = await firstValueFrom(this.http.get<WfsQueryTask[]>(
          this.cartographies.resourceService.getResourceUrl('wfs-query-catalog')));
        if (revision !== this.revision) return undefined;
        this.queryTasks = catalog;
        if (this.schema && this.cartographyId && this.fieldQueries) {
          void this.loadCrossTaskConflicts(revision, this.cartographyId, this.schema.featureType);
        }
        return catalog;
      } catch {
        if (revision === this.revision) this.queryError = true;
        return undefined;
      } finally {
        if (this.queryCatalogRequest === request) this.queryCatalogRequest = undefined;
        if (revision === this.revision) {
          this.queryLoading = false;
          this.refresh.next(true);
          this.changeDetector.markForCheck();
        }
      }
    })();
    this.queryCatalogRequest = request;
    return request;
  }

  private async loadCrossTaskConflicts(revision: number, cartography: number, featureType: string): Promise<void> {
    try {
      const url = this.cartographies.resourceService.getResourceUrl(`cartographies/${cartography}/wfs-query-conflicts`);
      const conflicts = await firstValueFrom(this.http.get<string[]>(url, {params: {featureType}}));
      if (revision === this.revision) {
        this.crossTaskConflicts = conflicts;
        this.changeDetector.markForCheck();
      }
    } catch {
      // The saved configuration remains editable when this advisory check is unavailable.
    }
  }

  private configWith(bindings: WfsQueryBinding[], panels: WfsQueryPanel[]): WfsFieldQueries | null {
    const featureType = this.schema?.featureType ?? this.config?.featureType;
    return wfsConfigWith(this.cartographyId, featureType, bindings, panels);
  }

  /** Assignment and task replacement share the complete query configuration dialog. */
  async assignQuery(row: WfsPermissionRow): Promise<void> {
    await this.openBindingDialog(row);
  }

  async configureQuery(row: WfsPermissionRow): Promise<void> {
    await this.openBindingDialog(row);
  }

  private async openBindingDialog(row: WfsPermissionRow): Promise<void> {
    if (!this.canEditQueryRow(row)) return;
    const revision = this.revision;
    const schema = this.schema!;
    const tasks = await this.loadQueryCatalog();
    if (!tasks || this.revision !== revision || this.schema !== schema || !this.queryConfigurationAvailable) return;
    const originalRaw = this.fieldQueries;
    const original = this.config;
    const pending = this.pendingQuery(row);
    const existing = this.queryBinding(row);
    const binding: WfsQueryBinding = existing ?? {
      id: newBindingId(),
      queryTaskId: pending?.queryTaskId ?? 0,
      inputs: [],
      trigger: {mode: 'manual'},
      result: {mode: 'select', itemsPath: '', labelPath: '',
        targets: [{targetField: row.identity, valuePath: ''}]}
    };
    const fields = wfsQueryRows(schema, this.rows);
    const targets = fields.filter((field) => field.editable && !field.generated);
    const geometries = schema.attributes.filter((field) => field.geometry);
    const point = geometries.length === 1 && geometries[0].type.endsWith('}PointPropertyType');
    const data = {kind: 'binding' as const, row, binding, lockTask: !!pending,
      others: (original?.bindings ?? []).filter((item) => item.id !== binding.id), fields, targets, tasks, point};
    const dialog = this.dialog.open(WfsQueryDialogComponent, {data, width: '46rem'});
    const result = await firstValueFrom(dialog.afterClosed());
    if (!result?.binding || this.revision !== revision || this.fieldQueries !== originalRaw ||
        !this.queryConfigurationAvailable) return;
    const bindings = [...(original?.bindings ?? []).filter((item) => item.id !== binding.id), result.binding];
    this.emitQueries(this.configWith(bindings, this.panels));
    if (pending) this.emitPending(withoutPendingQuery(this.pending, row.identity));
  }

  removeRowBinding(row: WfsPermissionRow): void {
    const original = this.config;
    const binding = this.queryBinding(row);
    if (!original || !binding) return;
    const targets = binding.result.targets.filter((target) => target.targetField !== row.identity);
    const bindings = targets.length
      ? original.bindings.map((item) => item.id === binding.id
        ? {...item, result: {...item.result, targets}} : item)
      : original.bindings.filter((item) => item.id !== binding.id);
    this.emitQueries(this.configWith(bindings, this.panels));
  }

  removeRowBindingByIdentity(identity: string): void {
    const row = this.rows.find((item) => item.identity === identity);
    if (row) this.removeRowBinding(row);
  }

  stopPending(row: WfsPermissionRow): void {
    if (!this.pendingQuery(row)) return;
    this.emitPending(withoutPendingQuery(this.pending, row.identity));
  }

  removeAllQueries(): void {
    this.emitQueries(this.configWith([], this.panels));
    if (this.pending.length) this.emitPending([]);
  }

  removeQuery(index: number): void {
    const config = this.config;
    if (!config) return;
    const bindings = config.bindings.filter((_binding, current) => current !== index);
    this.emitQueries(this.configWith(bindings, this.panels));
  }

  private emitQueries(config: WfsFieldQueries | null): void {
    this.fieldQueries = config;
    this.fieldQueriesChange.emit(config);
    this.refresh.next(true);
  }

  private emitPending(pending: WfsPendingQuery[]): void {
    this.pendingQueries = pending;
    this.pendingQueriesChange.emit(pending);
    this.refresh.next(true);
  }

  toggle(row: WfsPermissionRow, editable: boolean): void {
    this.setPermission(row, 'editable', editable);
  }

  private filteredRows(kind: 'visible' | 'editable'): WfsPermissionRow[] {
    const rows: WfsPermissionRow[] = [];
    this.grid?.gridApi?.forEachNodeAfterFilter((node: {data?: WfsPermissionRow}) => {
      if (node.data && (kind === 'visible' || node.data.visible)) rows.push(node.data);
    });
    return rows;
  }

  allFiltered(kind: 'visible' | 'editable'): boolean {
    const rows = this.filteredRows(kind);
    return rows.length > 0 && rows.every((row) => row[kind]);
  }

  someFiltered(kind: 'visible' | 'editable'): boolean {
    const rows = this.filteredRows(kind);
    return rows.some((row) => row[kind]) && !rows.every((row) => row[kind]);
  }

  toggleFiltered(kind: 'visible' | 'editable', checked: boolean): void {
    let changed = false;
    for (const row of this.filteredRows(kind)) changed = this.changeRow(row, kind, checked) || changed;
    if (changed) this.saveRows();
  }

  setPermission(row: WfsPermissionRow, kind: 'visible' | 'editable' | 'generated', checked: boolean): void {
    if (!this.schema || this.loading || this.incompatiblePolicy) return;
    const current = this.rows.find((item) => item.identity === row.identity);
    if (!current) return;
    if (this.changeRow(current, kind, checked)) this.saveRows();
  }

  private changeRow(row: WfsPermissionRow, kind: 'visible' | 'editable' | 'generated', checked: boolean): boolean {
    const before = [row.visible, row.editable, row.generated];
    if (kind === 'visible') {
      row.visible = checked;
      if (!checked) row.editable = false;
    } else if (kind === 'generated') {
      row.generated = checked;
      if (checked) row.editable = false;
    } else if (kind === 'editable' && row.visible) {
      row.editable = checked;
      if (checked) {
        row.generated = false;
      }
    }
    return before[0] !== row.visible || before[1] !== row.editable || before[2] !== row.generated;
  }

  private saveRows(): void {
    if (!this.schema || this.loading || this.incompatiblePolicy) return;
    const policy = wfsPolicyFromRows(this.schema.featureType, this.rows,
      isCompatibleWfsPolicy(this.policy, this.schema) ? this.policy : undefined);
    this.policy = policy;
    this.policyChange.emit(policy);
    this.refresh.next(true);
  }
}
