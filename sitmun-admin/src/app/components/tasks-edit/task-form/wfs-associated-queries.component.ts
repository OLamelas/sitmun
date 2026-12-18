import {HttpClient} from '@angular/common/http';
import {ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges, inject} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';
import {MatDialog} from '@angular/material/dialog';
import {MatIconModule} from '@angular/material/icon';
import {MatTooltipModule} from '@angular/material/tooltip';
import {TranslatePipe} from '@ngx-translate/core';
import {firstValueFrom, Subscription} from 'rxjs';
import {CartographyService} from '@app/domain';
import {WfsAttributePolicy, WfsAttributeSchema, WfsPermissionRow, isCompatibleWfsPolicy, wfsPermissionRows} from '@app/domain/task/models/wfs-attribute-policy';
import {WfsFieldQueries, WfsQueryBinding, WfsQueryTask, compatibleWfsBindings, readWfsFieldQueries, wfsConfigWith, wfsPanels, wfsQueryRows} from '@app/domain/task/models/wfs-field-queries';
import {WfsAttributeSchemaService, WfsAttributeSchemaState} from '@app/services/wfs-attribute-schema.service';
import {WfsQueryDialogComponent} from './wfs-query-dialog.component';

function newBindingId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID() : `binding-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

@Component({
  selector: 'app-wfs-associated-queries',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [`
    .query-table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
    .query-table th, .query-table td { padding: .75rem; border-bottom: 1px solid rgba(0,0,0,.12); text-align: left; }
    .query-actions { white-space: nowrap; text-align: right !important; }
    .query-actions button { margin-left: .25rem; }
    .query-destinations { margin: 0; padding-left: 1.25rem; }
    .muted-message { color: rgba(0,0,0,.6); }
  `],
  template: `
    @if (queryConfigurationAvailable === false && cartographyId) {
      <p role="status">{{ 'wfsQuery.saveLayerFirst' | translate }}</p>
    }
    @if (loading) { <p role="status">{{ 'common.loading' | translate }}</p> }
    <button mat-button type="button" [disabled]="!cartographyId || loading" (click)="reloadSchema()">
      {{ 'wfsAttributePolicy.load' | translate }}
    </button>
    @if (schemaError) {
      <p role="alert">{{ 'wfsAttributePolicy.loadError' | translate }}</p>
    }
    @if (catalogError) { <p role="alert">{{ 'wfsQuery.catalogError' | translate }}</p> }
    @if (warning) { <p role="alert">{{ ('wfsQuery.' + warning) | translate }}</p> }
    @if (crossTaskConflicts.length) {
      <p role="alert">{{ 'wfsQuery.crossTaskConflict' | translate }} {{ crossTaskConflicts.join(', ') }}</p>
    }
    @if (config?.bindings?.length) {
      <table class="query-table">
        <thead><tr>
          <th>{{ 'wfsQuery.task' | translate }}</th>
          <th>{{ 'common.form.type' | translate }}</th>
          <th>{{ 'wfsQuery.trigger' | translate }}</th>
          <th>{{ 'wfsQuery.mode' | translate }}</th>
          <th>{{ 'wfsQuery.targets' | translate }}</th>
          <th>{{ 'wfsQuery.actions' | translate }}</th>
        </tr></thead>
        <tbody>
          @for (binding of config!.bindings; track binding.id) {
            <tr>
              <td>{{ taskName(binding.queryTaskId) }} (ID: {{ binding.queryTaskId }})</td>
              <td>{{ taskScope(binding.queryTaskId) || '—' }}</td>
              <td>{{ ('wfsQuery.' + binding.trigger.mode) | translate }}</td>
              <td>{{ ('wfsQuery.' + binding.result.mode) | translate }}</td>
              <td>
                <ul class="query-destinations">
                  @for (target of binding.result.targets; track $index) {
                    <li>{{ fieldName(target.targetField) }} <code>{{ target.targetField }}</code></li>
                  } @empty { <li role="alert">{{ 'wfsQuery.invalidResult' | translate }}</li> }
                </ul>
              </td>
              <td class="query-actions">
                <button mat-icon-button type="button" [disabled]="!canConfigure"
                  [matTooltip]="'wfsQuery.configure' | translate" [attr.aria-label]="'wfsQuery.configure' | translate"
                  (click)="configure(binding)"><mat-icon>edit</mat-icon></button>
                <button mat-icon-button type="button" [matTooltip]="'wfsQuery.removeQuery' | translate"
                  [attr.aria-label]="'wfsQuery.removeQuery' | translate" (click)="remove(binding)"><mat-icon>delete</mat-icon></button>
              </td>
            </tr>
          }
        </tbody>
      </table>
    } @else {
      <p class="muted-message">{{ 'wfsQuery.empty' | translate }}</p>
    }
    <button mat-flat-button color="primary" type="button" [disabled]="!canConfigure" (click)="add()">
      <mat-icon>add</mat-icon>{{ 'wfsQuery.add' | translate }}
    </button>
  `
})
export class WfsAssociatedQueriesComponent implements OnChanges, OnDestroy {
  @Input() cartographyId: number | null = null;
  @Input() taskId: number | null = null;
  @Input() policy: unknown;
  @Input() fieldQueries: unknown;
  @Input() queryConfigurationAvailable?: boolean;
  @Output() readonly fieldQueriesChange = new EventEmitter<WfsFieldQueries | null>();

  private readonly schemaService = inject(WfsAttributeSchemaService);
  private readonly http = inject(HttpClient);
  private readonly cartographies = inject(CartographyService);
  private readonly dialog = inject(MatDialog);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private schemaSubscription?: Subscription;
  private revision = 0;
  private alive = true;
  private schemaState: WfsAttributeSchemaState = {cartographyId: null, loading: false, error: false};
  private tasks?: WfsQueryTask[];
  private catalogLoading = false;
  catalogError = false;
  crossTaskConflicts: string[] = [];

  get schema(): WfsAttributeSchema | undefined {
    return this.schemaState.cartographyId === this.cartographyId ? this.schemaState.schema : undefined;
  }
  get loading(): boolean { return this.schemaState.cartographyId === this.cartographyId && this.schemaState.loading; }
  get schemaError(): boolean { return this.schemaState.cartographyId === this.cartographyId && this.schemaState.error; }
  get rows(): WfsPermissionRow[] {
    return this.schema ? wfsPermissionRows(this.policy, this.schema) : [];
  }
  get fields(): WfsPermissionRow[] {
    return this.schema ? wfsQueryRows(this.schema, this.rows) : [];
  }
  get targets(): WfsPermissionRow[] {
    return this.fields.filter((row) => row.editable && !row.generated);
  }
  get config(): WfsFieldQueries | undefined { return readWfsFieldQueries(this.fieldQueries, this.taskId ?? undefined); }
  get canConfigure(): boolean {
    return this.queryConfigurationAvailable === true && !!this.schema && isCompatibleWfsPolicy(this.policy, this.schema)
      && !!this.tasks && !this.catalogLoading;
  }
  get warning(): string | undefined {
    if (!this.fieldQueries) return undefined;
    const config = this.config;
    if (!config || config.cartographyId !== this.cartographyId
      || this.schema && config.featureType !== this.schema.featureType) return 'stale';
    if (this.schemaError) return 'schemaUnavailable';
    if (!compatibleWfsBindings(config.bindings)) return 'conflict';
    if (this.schema && config.bindings.some((binding) =>
      binding.result.targets.some((target) => !this.fields.some((row) =>
        row.identity === target.targetField && row.editable && !row.generated)))) return 'obsolete';
    const ids = [...config.bindings.map((binding) => binding.queryTaskId),
      ...wfsPanels(config).flatMap((panel) => [panel.left.queryTaskId, panel.right.queryTaskId])];
    return this.tasks && ids.some((id) => !this.tasks?.some((task) => task.id === id)) ? 'obsolete' : undefined;
  }

  ngOnChanges(changes: SimpleChanges): void {
    this.revision++;
    this.catalogLoading = false;
    if (changes['cartographyId']) {
      this.tasks = undefined;
      this.catalogError = false;
      this.crossTaskConflicts = [];
      this.schemaState = {cartographyId: this.cartographyId, loading: false, error: false};
      this.schemaSubscription?.unsubscribe();
      this.schemaSubscription = this.schemaService.state$.subscribe((state) => {
        if (!this.alive || state.cartographyId !== this.cartographyId) return;
        const schemaChanged = this.schemaState.schema !== state.schema;
        this.schemaState = state;
        if (schemaChanged) {
          this.revision++;
          this.catalogLoading = false;
          this.tasks = undefined;
        }
        if (state.schema && !this.tasks && !this.catalogLoading) void this.loadCatalog();
        this.changeDetector.markForCheck();
      });
      void this.schemaService.load(this.cartographyId);
    } else if (changes['policy']) {
      // Policy changes immediately recalculate valid destination options.
    }
    if (this.cartographyId && !this.tasks && !this.catalogLoading && this.schema) void this.loadCatalog();
  }

  ngOnDestroy(): void {
    this.alive = false;
    this.revision++;
    this.schemaSubscription?.unsubscribe();
  }

  async reloadSchema(): Promise<void> {
    await this.schemaService.load(this.cartographyId, true);
  }

  taskName(id: number): string { return this.tasks?.find((task) => task.id === id)?.name ?? `#${id}`; }
  taskScope(id: number): string { return this.tasks?.find((task) => task.id === id)?.scope ?? ''; }
  fieldName(identity: string): string { return this.rows.find((row) => row.identity === identity)?.name ?? identity; }

  async add(): Promise<void> {
    await this.openBinding({
      id: newBindingId(), queryTaskId: 0, inputs: [], trigger: {mode: 'manual'},
      result: {mode: 'select', itemsPath: '', labelPath: '', targets: []}
    });
  }

  async configure(binding: WfsQueryBinding): Promise<void> {
    await this.openBinding(binding);
  }

  remove(binding: WfsQueryBinding): void {
    const original = this.config;
    if (!original) return;
    const bindings = original.bindings.filter((item) => item.id !== binding.id);
    this.emit({...original, version: 2, bindings}, !!(bindings.length || wfsPanels(original).length));
  }

  private async openBinding(binding: WfsQueryBinding): Promise<void> {
    if (!this.canConfigure || !this.schema) return;
    const revision = this.revision;
    const cartographyId = this.cartographyId;
    const sourceConfig = this.fieldQueries;
    const original = this.config;
    const catalogs = await this.loadCatalog();
    if (!catalogs || !this.alive || cartographyId !== this.cartographyId
        || revision !== this.revision || !this.canConfigure) return;
    const geometries = this.schema.attributes.filter((field) => field.geometry);
    const point = geometries.length === 1 && geometries[0].type.endsWith('}PointPropertyType');
    const ref = this.dialog.open(WfsQueryDialogComponent, {data: {
      kind: 'binding', binding, others: (original?.bindings ?? []).filter((item) => item.id !== binding.id),
      fields: this.fields, targets: this.targets, tasks: this.tasks!, point
    }, width: '46rem'});
    const result = await firstValueFrom(ref.afterClosed());
    if (!result?.binding || !this.alive || cartographyId !== this.cartographyId
        || revision !== this.revision || this.fieldQueries !== sourceConfig || !this.canConfigure) return;
    const bindings = [...(original?.bindings ?? []).filter((item) => item.id !== binding.id), result.binding];
    this.emit({...(original ?? {}), version: 2, cartographyId: this.cartographyId!,
      featureType: this.schema.featureType, bindings}, true);
  }

  private async loadCatalog(): Promise<boolean> {
    if (this.tasks) return true;
    if (this.catalogLoading) return false;
    const revision = this.revision;
    const cartographyId = this.cartographyId;
    this.catalogLoading = true;
    this.catalogError = false;
    try {
      const queryCatalog = await firstValueFrom(this.http.get<WfsQueryTask[]>(
        this.cartographies.resourceService.getResourceUrl('wfs-query-catalog')));
      if (revision !== this.revision || cartographyId !== this.cartographyId) return false;
      this.tasks = queryCatalog;
      if (this.schema && this.fieldQueries) void this.loadConflicts(revision);
      return true;
    } catch {
      if (revision === this.revision && cartographyId === this.cartographyId) this.catalogError = true;
      return false;
    } finally {
      if (revision === this.revision && cartographyId === this.cartographyId) {
        this.catalogLoading = false;
        this.changeDetector.markForCheck();
      }
    }
  }

  private async loadConflicts(revision: number): Promise<void> {
    if (!this.alive || !this.schema || !this.cartographyId) return;
    try {
      const url = this.cartographies.resourceService.getResourceUrl(`cartographies/${this.cartographyId}/wfs-query-conflicts`);
      const conflicts = await firstValueFrom(this.http.get<string[]>(url, {params: {featureType: this.schema.featureType}}));
      if (this.alive && revision === this.revision) this.crossTaskConflicts = conflicts;
    } catch { /* The configuration remains editable when this advisory check is unavailable. */ }
    if (this.alive) this.changeDetector.markForCheck();
  }

  private emit(config: WfsFieldQueries, keep: boolean): void {
    const normalized = keep
      ? wfsConfigWith(config.cartographyId, config.featureType, config.bindings, wfsPanels(config))
      : null;
    this.fieldQueries = normalized;
    this.fieldQueriesChange.emit(normalized);
  }
}
