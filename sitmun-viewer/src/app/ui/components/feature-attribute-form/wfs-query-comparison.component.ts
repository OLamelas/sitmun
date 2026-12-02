import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Injector, Input, OnChanges, OnDestroy, SimpleChanges, inject } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { Observable, Subscription } from 'rxjs';
import type { FieldQueryResponse } from '../../../services/wfs-field-query.service';
import { WfsComparisonAction, WfsComparisonPanel, WfsComparisonSource } from '../../../utils/wfs-field-query-draft';
import { WfsActionContext, WfsActionItem, WfsComparisonActionService } from '../../../services/wfs-comparison-action.service';
import { InvalidQueryInputError, QueryResponseFormatError, QueryScalar, queryRows, queryScalar } from '../../../utils/wfs-field-query-response';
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
  styles: [`
    :host { display: block; margin-top: 1.5rem; }
    section { min-width: 0; padding: 12px; border: 1px solid #dedede; border-radius: 8px; background: white; }
    .comparison-table { overflow: auto; }
    table { width: 100%; border-collapse: collapse; }
    th, td { padding: .5rem; text-align: start; border-bottom: 1px solid #dedede; }
    button:focus-visible, input:focus-visible, .comparison-table:focus-visible {
      outline: 3px solid var(--attribute-accent, var(--ide-main-color, #ff9300));
      outline-offset: 2px;
    }
    button { border-color: #888; border-radius: 5px; background: #fff; color: #292929; cursor: pointer; }
    button:hover:not(:disabled) { background: var(--ide-main-color-light, #ffb100); }
  `],
  template: `
    <section [attr.aria-label]="panel.title">
      <h3>{{ panel.title }}</h3>
      <button type="button" [disabled]="disabled" (click)="compare()">{{ 'wfsQuery.compare' | translate }}</button>
      @for (item of [left, right]; track $index) {
        <p role="status">{{ $first ? panel.left.label : panel.right.label }}:
          {{ ('wfsQuery.' + item.status) | translate }}
          @if (item.truncated) { {{ 'wfsQuery.truncated' | translate }} }
        </p>
      }
      @if (rows.length) {
        <div class="comparison-table" tabindex="0" [attr.aria-label]="panel.title">
        <table>
          <caption>{{ panel.title }}</caption>
          <thead><tr>
            <th scope="col">{{ 'wfsQuery.selection' | translate }}</th>
            <th scope="col">{{ 'wfsQuery.key' | translate }}</th>
            <th scope="col">{{ 'wfsQuery.provenance' | translate }}</th>
            @for (source of [panel.left, panel.right]; track $index) {
              @for (column of source.columns; track $index) {
                <th scope="col">{{ source.label }} — {{ column.label }}</th>
              }
            }
          </tr></thead>
          <tbody>
            @for (row of rows; track $index; let index = $index) {
              <tr>
                <td>
                  <input type="checkbox" [checked]="selection.has(row.key ?? '')"
                    [attr.aria-label]="('wfsQuery.selection' | translate) + ' ' + (row.key ?? (index + 1))"
                    [disabled]="disabled || !row.key || row.status === 'invalid' || row.status === 'unknown'"
                    (change)="select(row, $any($event.target).checked)" />
                </td>
                <th scope="row">{{ row.key ?? '—' }}</th>
                <td>{{ ('wfsQuery.' + row.status) | translate }}</td>
                @for (column of panel.left.columns; track $index) { <td>{{ cell(row.left, column.path) }}</td> }
                @for (column of panel.right.columns; track $index) { <td>{{ cell(row.right, column.path) }}</td> }
              </tr>
            }
          </tbody>
        </table>
        </div>
      }
      @if (panel.actions?.length) {
        <h4>{{ 'wfsQuery.actions' | translate }}</h4>
        @if (!actionContext || actionBlocked) {
          <p role="status">{{ 'wfsQuery.saveBeforeAction' | translate }}</p>
        } @else {
          @if (!verified) {
            <button type="button" [disabled]="actionBusy"
              (click)="verify()">{{ 'wfsQuery.verify' | translate }}</button>
          }
          @if (verificationStatus) {
            <p role="status">{{ ('wfsQuery.' + verificationStatus) | translate }}</p>
          }
          @for (action of panel.actions; track action.taskId) {
            <div>
              <button type="button" [disabled]="!canExecute(action)" (click)="requestAction(action)">{{ action.label }}</button>
              @if (outcome(action); as state) {
                <p role="status">{{ ('wfsQuery.action_' + state) | translate }}</p>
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

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['panel'] || changes['leftInputs'] || changes['rightInputs'] || changes['read'] || changes['disabled']) this.clear();
    if (changes['actionContext'] || changes['actionBlocked'] || changes['leftInputs'] || changes['rightInputs']) {
      this.actionRequest.unsubscribe();
      this.actionRequest = new Subscription();
      this.actionBusy = false;
      this.verified = false;
      this.verificationStatus = '';
      this.confirmation = undefined;
    }
  }
  ngOnDestroy(): void { this.request.unsubscribe(); this.actionRequest.unsubscribe(); }

  compare(): void {
    if (this.disabled) return;
    this.clear();
    this.run('left', this.panel.left, this.leftInputs);
    this.run('right', this.panel.right, this.rightInputs);
  }

  select(row: QueryComparisonRow, checked: boolean): void {
    if (this.disabled || !row.key || row.status === 'invalid' || row.status === 'unknown') return;
    if (checked) this.selection.add(row.key);
    else this.selection.delete(row.key);
    this.confirmation = undefined;
  }

  outcome(action: WfsComparisonAction) {
    return this.actionContext && this.actionService.outcome(this.actionContext, action.taskId);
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
    return this.verified && !this.actionBlocked && !this.actionBusy && this.outcome(action) !== 'unknown'
      && [this.left, this.right].every((source) => source.complete && ['empty', 'ready'].includes(source.status))
      && this.selection.size > 0 && this.selection.size <= action.maxItems;
  }

  requestAction(action: WfsComparisonAction): void {
    if (!this.canExecute(action)) return;
    try {
      const items = this.rows.filter((row) => row.key && this.selection.has(row.key)).map((row) => ({
        key: row.key!,
        values: Object.fromEntries(Object.entries(action.parameters).map(([name, path]) =>
          [name, queryScalar(row[action.source], path)]))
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
    try { return String(queryScalar(row, path)); } catch { return '—'; }
  }

  private clear(): void {
    this.request.unsubscribe();
    this.request = new Subscription();
    this.left = initial();
    this.right = initial();
    this.rows = [];
    this.selection.clear();
    this.confirmation = undefined;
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
            const rows = queryRows(response.body, source.itemsPath);
            const complete = response.complete === true && !response.truncated && rows.length <= MAX_ROWS;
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
