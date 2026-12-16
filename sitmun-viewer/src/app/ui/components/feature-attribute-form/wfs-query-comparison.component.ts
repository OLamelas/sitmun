import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Injector, Input, OnChanges, OnDestroy, SimpleChanges, inject } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable, Subscription } from 'rxjs';
import type { FieldQueryResponse } from '../../../services/wfs-field-query.service';
import { WfsComparisonAction, WfsComparisonPanel, WfsComparisonSource } from '../../../utils/wfs-field-query-draft';
import { WfsActionContext, WfsActionItem, WfsComparisonActionService } from '../../../services/wfs-comparison-action.service';
import { InvalidQueryInputError, QueryResponseFormatError, QueryScalar, countedQueryRows, partialQueryRows, queryKey, queryRows } from '../../../utils/wfs-field-query-response';
import { compareQueryRows, QueryComparisonRow } from '../../../utils/wfs-query-comparison';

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
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./wfs-query-comparison.component.css'],
  template: `
    <section [attr.aria-label]="panel.title">
      <header class="panel-header">
        <h3>{{ panel.title }}</h3>
        @if ((panel.trigger?.mode ?? 'manual') === 'manual') {
          <button class="compare-button" type="button" [disabled]="disabled" (click)="compare()">{{ 'wfsQuery.compare' | translate }}</button>
        }
      </header>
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
        <div class="comparison-table" tabindex="0" [attr.aria-label]="panel.title">
        <table>
          <caption>{{ panel.title }}</caption>
          <thead><tr>
            <th scope="col">
              <label class="selection-header">
                <input type="checkbox" [checked]="allSelected" [indeterminate]="partiallySelected"
                  [disabled]="disabled || !selectableRows.length"
                  [attr.aria-label]="(allSelected ? 'wfsQuery.deselectAll' : 'wfsQuery.selectAll') | translate"
                  (change)="toggleAll($any($event.target).checked)" />
                <span>{{ 'wfsQuery.selection' | translate }}</span>
              </label>
            </th>
            <th scope="col">{{ 'wfsQuery.key' | translate }}</th>
            <th scope="col">{{ 'wfsQuery.provenance' | translate }}</th>
            @for (source of [panel.left, panel.right]; track $index) {
              @for (column of source.columns; track $index) {
                <th scope="col">{{ source.label }} · {{ column.label }}</th>
              }
            }
          </tr></thead>
          <tbody>
            @for (row of rows; track $index; let index = $index) {
              <tr>
                <td>
                  <input type="checkbox" [checked]="selection.has(row.key ?? '')"
                    [attr.aria-label]="('wfsQuery.selection' | translate) + ' ' + (row.key ?? (index + 1))"
                    [disabled]="!selectable(row)"
                    (change)="select(row, $any($event.target).checked)" />
                </td>
                <th scope="row">{{ row.key ?? '-' }}</th>
                <td><span [class]="'provenance-badge provenance-' + row.status">{{ ('wfsQuery.' + row.status) | translate }}</span></td>
                @for (column of panel.left.columns; track $index) { <td>{{ cell(row.left, column.path) }}</td> }
                @for (column of panel.right.columns; track $index) { <td>{{ cell(row.right, column.path) }}</td> }
              </tr>
            }
          </tbody>
        </table>
        </div>
      }
      @if (panel.actions?.length) {
        <div class="actions">
          <h4>{{ 'wfsQuery.actions' | translate }}</h4>
          @if (!actionContext || actionBlocked) {
            <p role="status">{{ 'wfsQuery.saveBeforeAction' | translate }}</p>
          } @else {
            @if (!verified && requiresVerification) {
              <button type="button" [disabled]="actionBusy"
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
                    <button type="button" [disabled]="actionBusy"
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
  @Input() disabled = false;
  @Input() actionContext?: WfsActionContext;
  @Input() actionBlocked = true;
  @Input({required: true}) read!: (id: number, inputs: Parameters) => Observable<FieldQueryResponse>;
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);
  private request = new Subscription();
  private actionRequest = new Subscription();
  left = initial();
  right = initial();
  rows: QueryComparisonRow[] = [];
  selection = new Set<string>();
  actionBusy = false;
  verified = false;
  verificationStatus = '';
  confirmation?: {action: WfsComparisonAction; items: WfsActionItem[]};
  private autoRunSignature = '';
  private opened = false;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['panel'] || changes['read']) this.opened = false;
    if (changes['panel'] || changes['leftInputs'] || changes['rightInputs'] || changes['read'] || changes['disabled']) this.clear();
    if (changes['actionContext'] || changes['actionBlocked'] || changes['leftInputs'] || changes['rightInputs']) {
      this.actionRequest.unsubscribe();
      this.actionRequest = new Subscription();
      this.actionBusy = false;
      this.verified = false;
      this.verificationStatus = '';
      this.confirmation = undefined;
    }
    this.autoRun();
  }
  ngOnDestroy(): void { this.request.unsubscribe(); this.actionRequest.unsubscribe(); }

  /** Panels with the same configuration as field bindings run without an extra click. */
  private autoRun(): void {
    const mode = this.panel?.trigger?.mode ?? 'manual';
    if (this.disabled || mode === 'manual') return;
    if (mode === 'onOpen' && this.opened) return;
    if (this.panel.left.inputs.length && this.leftInputs === undefined) return;
    if (this.panel.right.inputs.length && this.rightInputs === undefined) return;
    if (mode === 'onOpen') this.opened = true;
    const signature = JSON.stringify([this.leftInputs, this.rightInputs]);
    if (signature === this.autoRunSignature) return;
    this.compare();
    this.autoRunSignature = signature;
  }

  compare(): void {
    if (this.disabled) return;
    this.clear();
    this.run('left', this.panel.left, this.leftInputs);
    this.run('right', this.panel.right, this.rightInputs);
  }

  selectable(row: QueryComparisonRow): boolean {
    return !this.disabled && !!row.key && row.status !== 'invalid';
  }

  get selectableRows(): QueryComparisonRow[] {
    return this.rows.filter((row) => this.selectable(row));
  }

  get allSelected(): boolean {
    const rows = this.selectableRows;
    return rows.length > 0 && rows.every((row) => this.selection.has(row.key!));
  }

  get partiallySelected(): boolean {
    const rows = this.selectableRows;
    return rows.some((row) => this.selection.has(row.key!)) && !this.allSelected;
  }

  select(row: QueryComparisonRow, checked: boolean): void {
    if (!this.selectable(row)) return;
    if (checked) this.selection.add(row.key!);
    else this.selection.delete(row.key!);
    this.confirmation = undefined;
  }

  toggleAll(checked: boolean): void {
    if (this.disabled) return;
    this.selection.clear();
    if (checked) {
      for (const row of this.selectableRows) this.selection.add(row.key!);
    }
    this.confirmation = undefined;
  }

  outcome(action: WfsComparisonAction) {
    return this.actionContext && this.actionService.outcome(this.actionContext, action.taskId);
  }

  get requiresVerification(): boolean {
    return !!this.panel.actions?.some((action) => !!action.reconciliation);
  }

  verify(): void {
    if (!this.actionContext || this.actionBlocked || this.actionBusy) return;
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
    return (this.verified || !this.requiresVerification) && !this.actionBlocked && !this.actionBusy && this.outcome(action) !== 'unknown'
      && [this.left, this.right].every((source) => ['empty', 'ready', 'unknown'].includes(source.status))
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
    if (!this.actionContext || this.actionBlocked || this.actionBusy) return;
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

  cell(row: Record<string, unknown> | undefined, path: string): string {
    try { return String(queryKey(row, path)); } catch { return '—'; }
  }

  private clear(): void {
    this.request.unsubscribe();
    this.request = new Subscription();
    this.left = initial();
    this.right = initial();
    this.rows = [];
    this.selection.clear();
    this.confirmation = undefined;
    this.autoRunSignature = '';
  }

  private run(side: 'left' | 'right', source: WfsComparisonSource, inputs?: Parameters): void {
    if (!inputs) {
      this.setState(side, {...initial(), status: 'waiting'});
      return;
    }
    this.setState(side, {...initial(), status: 'loading'});
    const request = this.request;
    try {
      request.add(this.read(source.queryTaskId, inputs).subscribe({
        next: (response) => {
          if (this.request !== request) return;
          try {
            const result = response.complete !== true && source.countPath
              ? countedQueryRows(response.body, source.itemsPath, source.countPath)
              : {rows: response.complete === true ? queryRows(response.body, source.itemsPath)
                : partialQueryRows(response.body, source.itemsPath), complete: response.complete === true};
            const {rows} = result;
            const complete = result.complete && !response.truncated && rows.length <= MAX_ROWS;
            this.setState(side, {rows: rows.slice(0, MAX_ROWS),
              status: complete ? (rows.length ? 'ready' : 'empty') : 'unknown',
              truncated: response.truncated || rows.length > MAX_ROWS, complete});
          } catch { this.setState(side, {...initial(), status: 'invalidResponse'}); }
        },
        error: (error: unknown) => {
          if (this.request === request) this.setState(side, {...initial(),
            status: error instanceof QueryResponseFormatError ? 'invalidResponse' : 'error'});
        }
      }));
    } catch (error) { this.setState(side, {...initial(), status: error instanceof InvalidQueryInputError ? 'waiting' : 'error'}); }
  }

  private setState(side: 'left' | 'right', state: SourceState): void {
    this[side] = state;
    this.selection.clear();
    const complete = (result: SourceState) => result.complete && !result.truncated;
    this.rows = compareQueryRows(this.left.rows, this.right.rows, this.panel.left.keyPath, this.panel.right.keyPath,
      complete(this.left), complete(this.right));
    this.changeDetector.markForCheck();
  }
}
