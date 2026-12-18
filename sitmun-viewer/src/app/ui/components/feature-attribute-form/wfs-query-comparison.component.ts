import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Injector, Input, OnChanges, OnDestroy, SimpleChanges, inject } from '@angular/core';
import type { ColDef } from '@ag-grid-community/core';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, Subscription } from 'rxjs';
import type { FieldQueryResponse } from '../../../services/wfs-field-query.service';
import { WfsComparisonAction, WfsComparisonPanel, WfsComparisonSource, WfsComparisonInput, WfsComparisonSnapshot, comparisonInputObserved, deriveComparisonInput } from '../../../utils/wfs-field-query-draft';
import { WfsActionContext, WfsActionItem, WfsComparisonActionService } from '../../../services/wfs-comparison-action.service';
import { InvalidQueryInputError, QueryResponseFormatError, QueryScalar, countedQueryRows, partialQueryRows, queryKey, queryRows } from '../../../utils/wfs-field-query-response';
import { compareQueryRows, QueryComparisonRow } from '../../../utils/wfs-query-comparison';
import { DataGridWrapperComponent } from '../data-grid-wrapper/data-grid-wrapper.component';
import { WfsComparisonProvenanceCellComponent } from './wfs-comparison-provenance-cell.component';

type Parameters = Record<string, QueryScalar>;
type SourceState = {
  rows: Record<string, unknown>[];
  status: 'idle' | 'waiting' | 'loading' | 'empty' | 'ready' | 'unknown' | 'error' | 'invalidResponse';
  truncated: boolean;
  complete: boolean;
};
const initial = (): SourceState => ({rows: [], status: 'idle', truncated: false, complete: false});
const MAX_ROWS = 500;

@Component({
  selector: 'app-wfs-query-comparison',
  standalone: true,
  imports: [TranslatePipe, DataGridWrapperComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./wfs-query-comparison.component.css'],
  template: `
    <section [attr.aria-label]="panel.title">
      <header class="panel-header">
        <h3>{{ panel.title }}</h3>
        <div class="header-actions">
          @if ((panel.trigger?.mode ?? 'manual') === 'manual' && !stale) {
            <button class="compare-button" type="button" [disabled]="disabled || isLoading" (click)="compare()">{{ 'wfsQuery.compare' | translate }}</button>
          }
          @if (stale || (failed && (panel.trigger?.mode ?? 'manual') !== 'manual')) {
            <button class="compare-button refresh-button" type="button" [disabled]="disabled || isLoading"
              (click)="refreshComparison()">{{ 'wfsQuery.refreshComparison' | translate }}</button>
          }
        </div>
      </header>
      @if (stale) {
        <p class="stale-warning" role="alert">{{ 'wfsQuery.staleResults' | translate }}</p>
        @if (!hasRequiredInputs) { <p role="status">{{ 'wfsQuery.waiting' | translate }}</p> }
      } @else if (!hasRequiredInputs) {
        <p role="status">{{ 'wfsQuery.waiting' | translate }}</p>
      }
      <div class="sources">
        @for (item of [left, right]; track $index) {
          <div class="source" [attr.data-status]="item.status">
            <span class="source-label">{{ $first ? panel.left.label : panel.right.label }}</span>
            <span class="source-status" role="status">{{ ('wfsQuery.' + (item.status === 'unknown' ? 'sourceUnknown' : item.status)) | translate }}</span>
            @if (item.truncated) { <span class="truncated-note">{{ 'wfsQuery.truncated' | translate }}</span> }
          </div>
        }
      </div>
      @if (rows.length) {
        <app-data-grid-wrapper [rowData]="rows" [columnDefs]="columnDefs" [ariaLabel]="panel.title"
          [isRowSelectable]="isGridRowSelectable" [getRowId]="getGridRowId"
          (selectionChange)="onGridSelectionChange($event)" />
      }
      @if (panel.actions?.length) {
        <div class="actions">
          <h4>{{ 'wfsQuery.actions' | translate }}</h4>
          @if (!actionContext || actionBlocked) {
            <p role="status">{{ 'wfsQuery.saveBeforeAction' | translate }}</p>
          } @else {
            @if (!verified && requiresVerification) {
              <button type="button" [disabled]="actionBusy || !isFresh"
                (click)="verify()">{{ 'wfsQuery.verify' | translate }}</button>
            }
            @if (verificationStatus) {
              <p role="status">{{ ('wfsQuery.' + verificationStatus) | translate }}</p>
            }
            @for (action of panel.actions; track action.taskId) {
              <div class="action-row">
                <button type="button" [disabled]="!canExecute(action)" (click)="requestAction(action)">{{ action.label }}</button>
                @if (outcome(action); as state) {
                  @if (state !== 'success') {
                    <p role="status">{{ ('wfsQuery.action_' + state) | translate }}</p>
                  }
                  @if (state === 'unknown') {
                    <button type="button" [disabled]="actionBusy || !isFresh"
                      (click)="reconcile(action)">{{ 'wfsQuery.reconcile' | translate }}</button>
                  }
                }
                @if (confirmation?.action === action) {
                  <p role="status">{{ 'wfsQuery.confirmAction' | translate:{count:confirmation?.items?.length, label:action.label} }}</p>
                  <button type="button" [disabled]="!canExecute(action)"
                    (click)="executeAction()">{{ 'wfsQuery.accept' | translate }}</button>
                  <button type="button" (click)="confirmation = undefined">{{ 'featureAttribute.cancel' | translate }}</button>
                }
              </div>
            }
          }
        </div>
      }
    </section>
  `
})
export class WfsQueryComparisonComponent implements OnChanges, OnDestroy {
  @Input({required: true}) panel!: WfsComparisonPanel;
  @Input() leftInputs?: Parameters;
  @Input() rightInputs?: Parameters;
  @Input() input?: WfsComparisonInput;
  @Input() disabled = false;
  @Input() actionContext?: WfsActionContext;
  @Input() actionBlocked = true;
  @Input({required: true}) read!: (id: number, inputs: Parameters) => Observable<FieldQueryResponse>;
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);
  private readonly translate = inject(TranslateService);
  private request = new Subscription();
  private requestId = 0;
  private actionRequest = new Subscription();
  left = initial();
  right = initial();
  rows: QueryComparisonRow[] = [];
  columnDefs: ColDef<QueryComparisonRow>[] = [];
  readonly isGridRowSelectable = (row: QueryComparisonRow): boolean => this.selectable(row);
  private readonly generatedRowIds = new WeakMap<QueryComparisonRow, string>();
  private nextGeneratedRowId = 0;
  readonly getGridRowId = (row: QueryComparisonRow): string => {
    if (row.key && row.status !== 'invalid') return `key:${row.key}`;
    let id = this.generatedRowIds.get(row);
    if (!id) {
      id = `invalid:${this.nextGeneratedRowId++}`;
      this.generatedRowIds.set(row, id);
    }
    return id;
  };
  selection = new Set<string>();
  actionBusy = false;
  verified = false;
  verificationStatus = '';
  confirmation?: {action: WfsComparisonAction; items: WfsActionItem[]};
  stale = false;
  private opened = false;
  private initialTriggerPending = true;
  private lastSnapshot?: WfsComparisonSnapshot;
  private lastParametersSignature?: string;
  private resultSnapshot?: string;
  private languageChanges?: Subscription;

  ngOnChanges(changes: SimpleChanges): void {
    this.ensureLanguageSubscription();
    if (changes['panel'] || changes['read']) {
      this.opened = false;
      this.initialTriggerPending = true;
      this.resetPanelState();
      this.invalidateActions();
      this.buildColumnDefs();
      this.rememberCurrentSnapshot();
      this.autoRunInitial();
      return;
    }
    if (changes['disabled']) {
      this.resetPanelState();
      this.invalidateActions();
      this.lastSnapshot = undefined;
      this.lastParametersSignature = undefined;
      this.opened = false;
      this.initialTriggerPending = true;
      if (!this.disabled) {
        this.rememberCurrentSnapshot();
        this.autoRunInitial();
      }
      return;
    }
    if (changes['actionContext'] || changes['actionBlocked']) this.invalidateActions();
    if (changes['input'] || changes['leftInputs'] || changes['rightInputs']) this.handleInputChange();
  }

  ngOnDestroy(): void {
    this.request.unsubscribe();
    this.actionRequest.unsubscribe();
    this.languageChanges?.unsubscribe();
  }

  private ensureLanguageSubscription(): void {
    if (this.languageChanges || !this.translate?.onLangChange) return;
    this.languageChanges = this.translate.onLangChange.subscribe(() => {
      this.buildColumnDefs();
      this.changeDetector.markForCheck();
    });
  }

  get isLoading(): boolean { return this.left.status === 'loading' || this.right.status === 'loading'; }
  get failed(): boolean {
    return ['error', 'invalidResponse'].includes(this.left.status)
      || ['error', 'invalidResponse'].includes(this.right.status);
  }
  get sourcesUsable(): boolean {
    return [this.left, this.right].every((source) => ['empty', 'ready', 'unknown'].includes(source.status));
  }

  get hasRequiredInputs(): boolean {
    if (!this.panel) return false;
    return !(this.panel.left.inputs.length && this.currentLeft === undefined)
      && !(this.panel.right.inputs.length && this.currentRight === undefined);
  }

  get isFresh(): boolean {
    return !this.disabled && !this.stale && this.resultSnapshot !== undefined
      && this.resultSnapshot === this.parametersSignature() && !this.isLoading && this.sourcesUsable;
  }

  private get currentLeft(): Parameters | undefined {
    const value = this.input ? this.input.left : this.leftInputs;
    return value ?? (this.panel && !this.panel.left.inputs.length ? {} : undefined);
  }
  private get currentRight(): Parameters | undefined {
    const value = this.input ? this.input.right : this.rightInputs;
    return value ?? (this.panel && !this.panel.right.inputs.length ? {} : undefined);
  }

  private get panelUsesGeometry(): boolean {
    return !!this.panel && [this.panel.left, this.panel.right]
      .some((source) => source.inputs.some((input) => !!input.coordinate));
  }

  private snapshotSignature(snapshot: WfsComparisonSnapshot): string {
    return JSON.stringify([snapshot.left, snapshot.right,
      this.panelUsesGeometry ? snapshot.geometry : undefined]);
  }

  private parametersSignature(): string { return this.snapshotSignature(this.currentSnapshot()); }

  private currentSnapshot(): WfsComparisonSnapshot {
    return {left: this.currentLeft, right: this.currentRight,
      geometry: this.input ? this.input.geometry : this.lastSnapshot?.geometry};
  }

  private rememberCurrentSnapshot(): WfsComparisonSnapshot {
    const snapshot = this.currentSnapshot();
    this.lastSnapshot = snapshot;
    this.lastParametersSignature = this.parametersSignature();
    return snapshot;
  }

  private autoRunInitial(): void {
    const mode = this.panel?.trigger?.mode ?? 'manual';
    if (this.disabled || mode === 'manual') {
      this.initialTriggerPending = false;
      return;
    }
    if (mode === 'onOpen' && this.opened) {
      this.initialTriggerPending = false;
      return;
    }
    if (!this.hasRequiredInputs) return;
    if (mode === 'onOpen') this.opened = true;
    this.initialTriggerPending = false;
    this.compare();
  }

  private handleInputChange(): void {
    if (!this.panel) return;
    const current = this.currentSnapshot();
    const signature = this.parametersSignature();
    if (this.lastParametersSignature === undefined) {
      this.lastSnapshot = current;
      this.lastParametersSignature = signature;
      this.autoRunInitial();
      return;
    }
    const structured = this.input;
    const explicitChange = !!structured && (structured.changedFields.length > 0 || structured.geometryChanged);
    if (signature === this.lastParametersSignature && !explicitChange) return;
    const derived = this.lastSnapshot
      ? deriveComparisonInput(this.panel, current, this.lastSnapshot) : undefined;
    const change: WfsComparisonInput = {
      mode: this.panel.trigger?.mode ?? 'manual',
      left: current.left, right: current.right, geometry: current.geometry,
      changedFields: [...new Set([...(structured?.changedFields ?? []), ...(derived?.changedFields ?? [])])],
      geometryChanged: !!(structured?.geometryChanged || derived?.geometryChanged)
    };
    this.lastSnapshot = current;
    this.lastParametersSignature = signature;
    const hadVisibleResult = this.resultSnapshot !== undefined || this.rows.length > 0;
    const wasLoading = this.isLoading;
    this.cancelRequest();
    this.invalidateActions();
    this.selection.clear();
    this.confirmation = undefined;
    if (wasLoading) {
      if (this.left.status === 'loading') this.left = {...initial(), status: 'waiting'};
      if (this.right.status === 'loading') this.right = {...initial(), status: 'waiting'};
      this.rows = [];
      this.resultSnapshot = undefined;
      this.stale = false;
    } else if (hadVisibleResult) {
      this.stale = true;
    } else {
      this.stale = false;
    }
    this.changeDetector.markForCheck();
    if (this.initialTriggerPending && !this.disabled && (this.panel.trigger?.mode ?? 'manual') !== 'manual') {
      this.autoRunInitial();
      return;
    }
    if ((this.panel.trigger?.mode ?? 'manual') === 'onDependencyChange'
        && comparisonInputObserved(this.panel, change)) {
      this.compare();
    }
  }

  refreshComparison(): void {
    if (this.disabled || this.isLoading) return;
    this.compare();
  }

  compare(): void {
    if (this.disabled) return;
    this.resetResults();
    this.invalidateActions();
    const signature = this.parametersSignature();
    this.rememberCurrentSnapshot();
    if (!this.hasRequiredInputs) {
      this.left = {...initial(), status: 'waiting'};
      this.right = {...initial(), status: 'waiting'};
      this.rows = [];
      this.resultSnapshot = undefined;
      this.stale = false;
      this.changeDetector.markForCheck();
      return;
    }
    this.resultSnapshot = signature;
    this.stale = false;
    const token = ++this.requestId;
    const request = this.request;
    this.run('left', this.panel.left, this.currentLeft, token, request, signature);
    this.run('right', this.panel.right, this.currentRight, token, request, signature);
    this.changeDetector.markForCheck();
  }

  selectable(row: QueryComparisonRow): boolean {
    return this.isFresh && !!row.key && row.status !== 'invalid';
  }

  get selectableRows(): QueryComparisonRow[] {
    return this.rows.filter((row) => this.selectable(row));
  }

  onGridSelectionChange(rows: QueryComparisonRow[]): void {
    if (!this.isFresh) {
      this.selection = new Set();
      this.confirmation = undefined;
      return;
    }
    this.selection = new Set(rows.filter((row) => this.selectable(row)).flatMap((row) => row.key ? [row.key] : []));
    this.confirmation = undefined;
  }

  private buildColumnDefs(): void {
    if (!this.panel) return;
    this.columnDefs = [
      {field: 'key', headerName: this.translate.instant('wfsQuery.key'), minWidth: 140,
        valueGetter: (params) => params.data?.key ?? '—'},
      {field: 'status', headerName: this.translate.instant('wfsQuery.provenance'), minWidth: 140,
        cellRenderer: WfsComparisonProvenanceCellComponent}
    ];
    for (const {source, side} of [
      {source: this.panel.left, side: 'left'},
      {source: this.panel.right, side: 'right'}
    ] as const) {
      for (const [index, column] of source.columns.entries()) {
        this.columnDefs.push({
          colId: `${source.label}-${index}-${column.path}`,
          headerName: `${source.label} · ${column.label}`,
          minWidth: 160,
          valueGetter: (params) => this.cell(params.data?.[side], column.path)
        });
      }
    }
  }

  outcome(action: WfsComparisonAction) {
    return this.actionContext && this.actionService.outcome(this.actionContext, action.taskId);
  }

  get requiresVerification(): boolean {
    return !!this.panel.actions?.some((action) => !!action.reconciliation);
  }

  verify(): void {
    if (!this.isFresh || !this.actionContext || this.actionBlocked || this.actionBusy) return;
    this.actionBusy = true;
    this.verificationStatus = 'loading';
    this.actionRequest.add(this.actionService.verify(this.actionContext).subscribe({
      next: (kind) => {
        this.verified = true;
        this.finishAction(kind);
      },
      error: () => this.finishAction('verifyFailed')
    }));
  }

  canExecute(action: WfsComparisonAction): boolean {
    return this.isFresh && (this.verified || !this.requiresVerification) && !this.actionBlocked && !this.actionBusy
      && this.outcome(action) !== 'unknown'
      && this.rows.filter((row) => row.key && this.selection.has(row.key)).every((row) => !!row[action.source])
      && this.selection.size > 0 && this.selection.size <= action.maxItems;
  }

  requestAction(action: WfsComparisonAction): void {
    if (!this.canExecute(action)) return;
    if (!this.verified && this.actionContext) {
      this.actionBusy = true;
      this.actionRequest.add(this.actionService.verify(this.actionContext).subscribe({
        next: () => {
          this.verified = true;
          this.finishAction();
          this.requestAction(action);
        },
        error: () => this.finishAction('verifyFailed')
      }));
      return;
    }
    try {
      const items = this.rows.filter((row) => row.key && this.selection.has(row.key)).map((row) => ({
        key: row.key!,
        values: Object.fromEntries(Object.entries(action.parameters).map(([name, path]) =>
          [name, queryKey(row[action.source], path)]))
      }));
      this.confirmation = {action, items};
    } catch {
      this.verificationStatus = 'invalidResponse';
    }
  }

  executeAction(): void {
    const confirmation = this.confirmation;
    this.confirmation = undefined;
    if (!confirmation || !this.actionContext || !this.canExecute(confirmation.action)) return;
    this.actionBusy = true;
    this.actionRequest.add(this.actionService.execute(this.actionContext, confirmation.action.taskId, confirmation.items)
      .subscribe((outcome) => {
        this.finishAction();
        if (outcome === 'success') this.compare();
      }));
  }

  reconcile(action: WfsComparisonAction): void {
    if (!this.isFresh || !this.actionContext || this.actionBlocked || this.actionBusy) return;
    this.actionBusy = true;
    this.actionRequest.add(this.actionService.reconcile(this.actionContext, action.taskId).subscribe((outcome) => {
      this.finishAction();
      if (outcome === 'reconciled' || outcome === 'success') this.compare();
    }));
  }

  private get actionService(): WfsComparisonActionService { return this.injector.get(WfsComparisonActionService); }
  private finishAction(status = ''): void {
    this.verificationStatus = status;
    this.actionBusy = false;
    this.changeDetector.markForCheck();
  }

  private invalidateActions(): void {
    this.actionRequest.unsubscribe();
    this.actionRequest = new Subscription();
    this.actionBusy = false;
    this.verified = false;
    this.verificationStatus = '';
    this.confirmation = undefined;
  }

  private cancelRequest(): void {
    this.requestId++;
    this.request.unsubscribe();
    this.request = new Subscription();
  }

  cell(row: Record<string, unknown> | undefined, path: string): string {
    try { return String(queryKey(row, path)); } catch { return '—'; }
  }

  private resetPanelState(): void {
    this.resetResults();
    this.lastSnapshot = undefined;
    this.lastParametersSignature = undefined;
  }

  private resetResults(): void {
    this.cancelRequest();
    this.left = initial();
    this.right = initial();
    this.rows = [];
    this.selection.clear();
    this.confirmation = undefined;
    this.stale = false;
    this.resultSnapshot = undefined;
  }

  private run(side: 'left' | 'right', source: WfsComparisonSource, inputs: Parameters | undefined,
    token: number, request: Subscription, signature: string): void {
    const current = () => this.request === request && this.requestId === token && this.parametersSignature() === signature;
    if (!inputs) {
      this.setState(side, {...initial(), status: 'waiting'}, signature, current);
      return;
    }
    this.setState(side, {...initial(), status: 'loading'}, signature, current);
    try {
      request.add(this.read(source.queryTaskId, inputs).subscribe({
        next: (response) => {
          if (!current()) return;
          try {
            const result = response.complete !== true && source.countPath
              ? countedQueryRows(response.body, source.itemsPath, source.countPath)
              : {rows: response.complete === true ? queryRows(response.body, source.itemsPath)
                : partialQueryRows(response.body, source.itemsPath), complete: response.complete === true};
            const {rows} = result;
            const complete = result.complete && !response.truncated && rows.length <= MAX_ROWS;
            this.setState(side, {rows: rows.slice(0, MAX_ROWS),
              status: complete ? (rows.length ? 'ready' : 'empty') : 'unknown',
              truncated: response.truncated || rows.length > MAX_ROWS, complete}, signature, current);
          } catch { this.setState(side, {...initial(), status: 'invalidResponse'}, signature, current); }
        },
        error: (error: unknown) => {
          if (current()) this.setState(side, {...initial(),
            status: error instanceof QueryResponseFormatError ? 'invalidResponse' : 'error'}, signature, current);
        }
      }));
    } catch (error) {
      if (current()) this.setState(side, {...initial(),
        status: error instanceof InvalidQueryInputError ? 'waiting' : 'error'}, signature, current);
    }
  }

  private setState(side: 'left' | 'right', state: SourceState, signature: string,
    current: () => boolean): void {
    if (!current()) return;
    this[side] = state;
    this.selection.clear();
    this.confirmation = undefined;
    const complete = (result: SourceState) => result.complete && !result.truncated;
    this.rows = compareQueryRows(this.left.rows, this.right.rows, this.panel.left.keyPath, this.panel.right.keyPath,
      complete(this.left), complete(this.right));
    this.resultSnapshot = signature;
    this.changeDetector.markForCheck();
  }
}
