import {Component, inject} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';

import {TranslatePipe} from '@ngx-translate/core';

import type {WfsPermissionRow} from '@app/domain/task/models/wfs-attribute-policy';
import {WfsQueryAction, WfsQueryBinding, WfsQueryPanel, WfsQuerySource, WfsQueryTask, WfsQueryTrigger, WfsWriteTask, compatibleWfsBindings} from '@app/domain/task/models/wfs-field-queries';

import {WfsQueryActionEditorComponent} from './wfs-query-action-editor.component';
import {WfsQuerySourceEditorComponent} from './wfs-query-source-editor.component';

type Source = Pick<WfsQuerySource, 'queryTaskId' | 'inputs'>;
type DialogData = {
  fields: WfsPermissionRow[];
  targets?: WfsPermissionRow[];
  tasks: WfsQueryTask[];
  point: boolean;
} & ({kind: 'binding'; row?: WfsPermissionRow; binding: WfsQueryBinding; others: WfsQueryBinding[]; lockTask?: boolean}
  | {kind: 'panel'; panel?: WfsQueryPanel; others?: WfsQueryPanel[]; writeTasks: WfsWriteTask[]});
type DialogResult = {binding?: WfsQueryBinding; panel?: WfsQueryPanel; remove?: boolean};

const newSource = (): WfsQuerySource => ({
  label: '', queryTaskId: 0, inputs: [], itemsPath: '', keyPath: '', columns: [{label: '', path: ''}]
});

function cloneDraft<T>(value: T): T {
  if (typeof structuredClone === 'function') return structuredClone(value);
  return JSON.parse(JSON.stringify(value)) as T;
}

@Component({
  selector: 'app-wfs-query-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule,
    MatInputModule, MatSelectModule, TranslatePipe, WfsQuerySourceEditorComponent, WfsQueryActionEditorComponent],
  styles: [`mat-dialog-content, fieldset { display: grid; gap: .75rem; }
    .target-row { display: grid; grid-template-columns: 1fr 1fr auto; gap: .5rem; align-items: center; }
    mat-dialog-content { padding-block-start: .75rem; }
    mat-form-field { width: 100%; }
    fieldset div { display: grid; gap: .5rem; }
    .panel-help { margin: 0; }`],
  template: `
    <h2 mat-dialog-title>{{ (binding ? 'wfsQuery.linked' : 'wfsQuery.panel') | translate }}</h2>
    <mat-dialog-content>
      @if (binding; as current) {
        <app-wfs-query-source-editor [source]="current" [fields]="data.fields" [tasks]="data.tasks"
          [point]="data.point" [allowSearch]="true" [lockTask]="lockTask"
          [fixedTask]="fixedTask(current)"
          (inputsChange)="sourceChanged(current)" />
        <p>
          @for (input of current.inputs; track input.parameter) {
            <span>{{ input.fromField ? fieldLabel(input.fromField) : (input.coordinate || ('wfsQuery.search' | translate)) }}
              → {{ input.parameter }} → {{ task(current)?.name }}
              @for (target of current.result.targets; track $index) { → {{ fieldLabel(target.targetField) }} }
            </span><br />
          }
        </p>
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ 'wfsQuery.trigger' | translate }}</mat-label>
          <mat-select [ngModel]="current.trigger.mode" (ngModelChange)="setTrigger(current, $event)">
            @for (trigger of triggers; track trigger) {
              <mat-option [value]="trigger">{{ ('wfsQuery.' + trigger) | translate }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (current.trigger.mode === 'onDependencyChange') {
          <fieldset>
            <legend>{{ 'wfsQuery.watch' | translate }}</legend>
            @for (row of mappedFields(current); track row.identity) {
              <mat-checkbox [checked]="current.trigger.watchFields?.includes(row.identity)"
                (change)="watchField(current, row.identity, $event.checked)">{{ row.name }}</mat-checkbox>
            }
            @if (hasCoordinates(current)) {
              <mat-checkbox [(ngModel)]="current.trigger.watchGeometry">{{ 'wfsQuery.geometry' | translate }}</mat-checkbox>
            }
          </fieldset>
        }
        @if (current.trigger.mode === 'debounce') {
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.minLength' | translate }}</mat-label>
            <input matInput type="number" min="1" max="128" [(ngModel)]="current.trigger.minLength" />
          </mat-form-field>
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.delayMs' | translate }}</mat-label>
            <input matInput type="number" min="100" max="5000" [(ngModel)]="current.trigger.delayMs" />
          </mat-form-field>
        }
        @if (notice) { <p role="status">{{ ('wfsQuery.' + notice) | translate }}</p> }
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ 'wfsQuery.mode' | translate }}</mat-label>
          <mat-select [ngModel]="current.result.mode" (ngModelChange)="setMode(current, $event)">
            <mat-option value="select">{{ 'wfsQuery.select' | translate }}</mat-option>
            <mat-option value="map">{{ 'wfsQuery.map' | translate }}</mat-option>
            <mat-option value="fill" [disabled]="!['API', 'SQL'].includes(task(current)?.scope ?? '')">{{ 'wfsQuery.fill' | translate }}</mat-option>
          </mat-select>
        </mat-form-field>
        @if (current.result.mode === 'fill') {
          <p>{{ (task(current)?.scope === 'SQL' ? 'wfsQuery.uniqueSqlRow' : 'wfsQuery.uniqueObject') | translate }}</p>
        }
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ (current.result.mode === 'fill' ? 'wfsQuery.objectPath' : 'wfsQuery.itemsPath') | translate }}</mat-label>
          <input matInput type="text" [ngModel]="itemsPath(current, current.result.itemsPath)"
            (ngModelChange)="current.result.itemsPath = $event" [readonly]="task(current)?.scope === 'SQL'" />
        </mat-form-field>
        @if (current.result.mode === 'select' || current.result.mode === 'map') {
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.labelPath' | translate }}</mat-label>
            <input matInput type="text" [(ngModel)]="current.result.labelPath" placeholder="adreca.nom" />
          </mat-form-field>
        }
        @if (current.result.mode === 'map') {
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.geometryPath' | translate }}</mat-label>
            <input matInput type="text" [(ngModel)]="current.result.geometryPath" placeholder="geometry" />
          </mat-form-field>
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.geometryCrs' | translate }}</mat-label>
            <input matInput type="text" [(ngModel)]="current.result.geometryCrs" placeholder="EPSG:4326" />
          </mat-form-field>
        }
        <fieldset>
          <legend>{{ 'wfsQuery.targets' | translate }}</legend>
          @for (target of current.result.targets; track target; let index = $index) {
            <div class="target-row">
              <mat-form-field appearance="outline" class="full">
                <mat-label>{{ 'wfsQuery.valuePath' | translate }}</mat-label>
                <input matInput type="text" [(ngModel)]="target.valuePath" placeholder="codi" />
              </mat-form-field>
              <mat-form-field appearance="outline" class="full">
                <mat-label>{{ 'wfsQuery.target' | translate }}</mat-label>
                <mat-select [(ngModel)]="target.targetField">
                  @for (row of data.targets ?? []; track row.identity) {
                    <mat-option [value]="row.identity">{{ row.name }} ({{ row.namespace }})</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <button mat-button type="button" (click)="current.result.targets.splice(index, 1)">{{ 'wfsQuery.remove' | translate }}</button>
            </div>
          }
          <button mat-button type="button" [disabled]="current.result.targets.length >= 32"
            (click)="current.result.targets.push({targetField: '', valuePath: ''})">{{ 'wfsQuery.addTarget' | translate }}</button>
        </fieldset>
      }
      @if (panel; as comparison) {
        <p class="panel-help">{{ 'wfsQuery.panelHelp' | translate }}</p>
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ 'common.form.title' | translate }}</mat-label>
          <input matInput type="text" [(ngModel)]="comparison.title" />
        </mat-form-field>
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ 'wfsQuery.panelTrigger' | translate }}</mat-label>
          <mat-select [ngModel]="comparison.trigger?.mode ?? 'manual'"
            (ngModelChange)="setPanelTrigger(comparison, $event)">
            @for (trigger of panelTriggers; track trigger) {
              <mat-option [value]="trigger">{{ ('wfsQuery.' + trigger) | translate }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
        @if (comparison.trigger?.mode === 'onDependencyChange') {
          @if (panelMappedFields(comparison).length || hasPanelCoordinates(comparison)) {
            <fieldset>
              <legend>{{ 'wfsQuery.watch' | translate }}</legend>
              @for (row of panelMappedFields(comparison); track row.identity) {
                <mat-checkbox [checked]="!!comparison.trigger?.watchFields?.includes(row.identity)"
                  (change)="watchPanelField(comparison, row.identity, $event.checked)">{{ row.name }}</mat-checkbox>
              }
              @if (hasPanelCoordinates(comparison)) {
                <mat-checkbox [checked]="!!comparison.trigger?.watchGeometry"
                  (change)="setPanelGeometry(comparison, $event.checked)">{{ 'wfsQuery.geometry' | translate }}</mat-checkbox>
              }
            </fieldset>
          } @else {
            <p role="status">{{ 'wfsQuery.dependenciesNeedInputs' | translate }}</p>
          }
        }
        @for (source of [comparison.left, comparison.right]; track $index) {
          <fieldset>
            <legend>{{ 'wfsQuery.source' | translate }} {{ $index + 1 }}</legend>
            <mat-form-field appearance="outline" class="full" subscriptSizing="dynamic">
              <mat-label>{{ 'common.form.label' | translate }}</mat-label>
              <input matInput type="text" [(ngModel)]="source.label" />
              <mat-hint>{{ 'wfsQuery.sourceLabelHint' | translate }}</mat-hint>
            </mat-form-field>
            <app-wfs-query-source-editor [source]="source" [fields]="data.fields" [tasks]="data.tasks"
              [point]="data.point" [comparison]="source" (inputsChange)="panelSourceChanged(comparison, source)" />
            @if (task(source)?.scope !== 'SQL') {
              <mat-form-field appearance="outline" class="full" subscriptSizing="dynamic">
                <mat-label>{{ 'wfsQuery.itemsPath' | translate }}</mat-label>
                <input matInput type="text" [(ngModel)]="source.itemsPath" />
                <mat-hint>{{ 'wfsQuery.itemsPathHint' | translate }}</mat-hint>
              </mat-form-field>
            }
            <mat-form-field appearance="outline" class="full" subscriptSizing="dynamic">
              <mat-label>{{ 'wfsQuery.keyPath' | translate }}</mat-label>
              <input matInput type="text" [ngModel]="source.keyPath"
                (ngModelChange)="setKeyPath(source, $event)" placeholder="referencia" />
              <mat-hint>{{ 'wfsQuery.keyPathHint' | translate }}</mat-hint>
            </mat-form-field>
            @for (column of source.columns; track column; let index = $index) {
              <div>
                <mat-form-field appearance="outline" class="full">
                  <mat-label>{{ 'common.form.label' | translate }}</mat-label>
                  <input matInput type="text" [(ngModel)]="column.label" />
                </mat-form-field>
                <mat-form-field appearance="outline" class="full" subscriptSizing="dynamic">
                  <mat-label>{{ 'wfsQuery.columnPath' | translate }}</mat-label>
                  <input matInput type="text" [ngModel]="column.path"
                    (ngModelChange)="setColumnPath(source, column, $event)" />
                  <mat-hint>{{ 'wfsQuery.columnPathHint' | translate }}</mat-hint>
                </mat-form-field>
                <div><button mat-button type="button" [disabled]="source.columns.length <= 1"
                  (click)="source.columns.splice(index, 1)">{{ 'wfsQuery.remove' | translate }}</button></div>
              </div>
            }
            <div><button mat-button type="button" [disabled]="source.columns.length >= 12"
              (click)="source.columns.push({label:'', path:''})">{{ 'wfsQuery.addColumn' | translate }}</button></div>
          </fieldset>
        }
        @for (action of comparison.actions; track action; let index = $index) {
          <app-wfs-query-action-editor [action]="action" [writeTasks]="writeTasks" [readTasks]="data.tasks"
            [fields]="data.fields" [point]="data.point" [left]="comparison.left.label" [right]="comparison.right.label"
            [panel]="comparison" />
          <div><button mat-button type="button" (click)="comparison.actions?.splice(index, 1)">{{ 'wfsQuery.removeAction' | translate }}</button></div>
        }
        @if (writeTasks.length) {
          <div><button mat-button type="button" [disabled]="comparison.actions?.length >= 8"
            (click)="addAction(comparison)">{{ 'wfsQuery.addAction' | translate }}</button></div>
        }
      }
      @if (issue(); as error) {
        <p role="status">{{ ('wfsQuery.' + error) | translate }}</p>
        @if (actionConflict; as conflict) {
          <p role="status">{{ 'wfsQuery.actionConflict' | translate:{task: conflict.taskId, panel: conflict.panelTitle || ('wfsQuery.panel' | translate)} }}</p>
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (removable) { <button mat-button type="button" (click)="remove()">{{ 'wfsQuery.remove' | translate }}</button> }
      <button mat-button type="button" mat-dialog-close>{{ 'wfsQuery.cancel' | translate }}</button>
      <button mat-flat-button color="primary" type="button" [disabled]="!!issue()" (click)="save()">{{ 'wfsQuery.save' | translate }}</button>
    </mat-dialog-actions>
  `
})
export class WfsQueryDialogComponent {
  readonly data = inject<DialogData>(MAT_DIALOG_DATA);
  private readonly dialog = inject<MatDialogRef<WfsQueryDialogComponent, DialogResult>>(MatDialogRef);
  private readonly triggerModes = ['manual', 'onOpen', 'onDependencyChange', 'debounce'] as const;
  readonly panelTriggers = ['manual', 'onOpen', 'onDependencyChange'] as const;
  readonly binding: WfsQueryBinding | undefined = this.data.kind === 'binding'
    ? cloneDraft(this.data.binding) : undefined;
  readonly panel = this.data.kind === 'panel'
    ? cloneDraft(this.data.panel ?? {title: '', left: newSource(), right: newSource()}) : undefined;
  readonly writeTasks = this.data.kind === 'panel' ? this.data.writeTasks : [];
  /** Only comparison panels can be retired from this dialog. */
  readonly removable = this.data.kind === 'panel' && !!this.data.panel;
  notice = '';
  actionConflict?: {taskId: number; panelTitle: string};
  get lockTask(): boolean { return this.data.kind === 'binding' && !!this.data.lockTask; }
  private readonly otherActionPanels = new Map<number, string>(this.data.kind === 'panel'
    ? (this.data.others ?? []).flatMap((panel) => (panel.actions ?? []).map((action) =>
      [action.taskId, panel.title.trim()] as const)) : []);

  constructor() {
    if (this.panel && !this.panel.trigger) this.panel.trigger = {mode: 'manual'};
  }
  get triggers() {
    return this.binding?.inputs.some((input) => input.fromSearch)
      ? this.triggerModes : this.triggerModes.filter((trigger) => trigger !== 'debounce');
  }

  fieldLabel(identity: string): string { return this.data.fields.find((row) => row.identity === identity)?.name ?? identity; }
  task(source: Source): WfsQueryTask | undefined { return this.data.tasks.find((task) => task.id === source.queryTaskId); }
  fixedTask(source: Source): WfsQueryTask | undefined {
    return this.lockTask ? this.task(source) : undefined;
  }
  itemsPath(source: Source, path: string): string { return this.task(source)?.scope === 'SQL' ? '' : path; }
  hasCoordinates(binding: WfsQueryBinding): boolean { return binding.inputs.some((input) => !!input.coordinate); }
  mappedFields(binding: WfsQueryBinding): WfsPermissionRow[] {
    return this.data.fields.filter((row) => binding.inputs.some((input) => input.fromField === row.identity));
  }

  panelMappedFields(panel: WfsQueryPanel): WfsPermissionRow[] {
    const fields = new Set([panel.left, panel.right].flatMap((source) => source.inputs)
      .map((input) => input.fromField).filter((field): field is string => !!field));
    return this.data.fields.filter((row) => fields.has(row.identity));
  }

  hasPanelCoordinates(panel: WfsQueryPanel): boolean {
    return [panel.left, panel.right].some((source) => source.inputs.some((input) => !!input.coordinate));
  }

  /** Fill the obvious defaults so the panel can be configured without handwriting every path. */
  panelSourceChanged(panel: WfsQueryPanel, source: WfsQuerySource): void {
    const selected = this.task(source);
    if (selected && !source.label.trim()) source.label = selected.name;
    if (!source.keyPath.trim()) {
      const first = source.columns.find((column) => column.path.trim());
      if (first) source.keyPath = first.path.trim();
    }
    if (!panel.title.trim() && panel.left.label.trim() && panel.right.label.trim()) {
      panel.title = `${panel.left.label.trim()} / ${panel.right.label.trim()}`;
    }
    if (panel.trigger?.mode === 'onDependencyChange') this.watchAllPanelInputs(panel);
  }

  setKeyPath(source: WfsQuerySource, path: string): void {
    source.keyPath = path;
    const first = source.columns[0];
    if (path && first) {
      if (!first.path.trim()) first.path = path;
      if (!first.label.trim()) first.label = path.split('.').pop() || path;
    }
  }

  setColumnPath(source: WfsQuerySource, column: {label: string; path: string}, path: string): void {
    column.path = path;
    if (path && !column.label.trim()) column.label = path.split('.').pop() || path;
    if (path && !source.keyPath.trim() && source.columns[0] === column) source.keyPath = path;
  }

  setPanelTrigger(panel: WfsQueryPanel, mode: WfsQueryTrigger['mode']): void {
    panel.trigger = mode === 'onDependencyChange'
      ? {mode, watchFields: this.panelMappedFields(panel).map((row) => row.identity),
        watchGeometry: this.hasPanelCoordinates(panel)}
      : {mode};
  }

  private watchAllPanelInputs(panel: WfsQueryPanel): void {
    if (!panel.trigger) return;
    const fields = this.panelMappedFields(panel).map((row) => row.identity);
    if (fields.length) panel.trigger.watchFields = fields;
    if (this.hasPanelCoordinates(panel)) panel.trigger.watchGeometry = true;
  }

  watchPanelField(panel: WfsQueryPanel, field: string, enabled: boolean): void {
    if (!panel.trigger) panel.trigger = {mode: 'onDependencyChange'};
    const fields = new Set(panel.trigger.watchFields);
    if (enabled) fields.add(field); else fields.delete(field);
    panel.trigger.watchFields = [...fields];
  }

  setPanelGeometry(panel: WfsQueryPanel, enabled: boolean): void {
    if (panel.trigger) panel.trigger.watchGeometry = enabled;
  }

  setTrigger(binding: WfsQueryBinding, mode: WfsQueryBinding['trigger']['mode']): void {
    binding.trigger = mode === 'debounce' ? {mode, minLength: 3, delayMs: 400} : {mode};
  }

  sourceChanged(binding: WfsQueryBinding): void {
    if (binding.trigger.mode === 'debounce' && !binding.inputs.some((input) => input.fromSearch)) {
      binding.trigger = {mode: 'manual'};
      this.notice = 'debounceManual';
    }
    const selected = this.task(binding);
    if (selected && binding.result.mode === 'fill' && !['API', 'SQL'].includes(selected.scope)) {
      binding.result = {...binding.result, mode: 'select', labelPath: '', targets: []};
      this.notice = 'fillChanged';
    }
  }

  watchField(binding: WfsQueryBinding, field: string, enabled: boolean): void {
    const fields = new Set(binding.trigger.watchFields);
    if (enabled) fields.add(field); else fields.delete(field);
    binding.trigger.watchFields = [...fields];
  }

  setMode(binding: WfsQueryBinding, mode: WfsQueryBinding['result']['mode']): void {
    binding.result = {mode, itemsPath: binding.result.itemsPath, targets: [],
      ...(mode === 'select' || mode === 'map' ? {labelPath: ''} : {}),
      ...(mode === 'map' ? {geometryPath: '', geometryCrs: ''} : {})};
  }

  addAction(panel: WfsQueryPanel): void {
    (panel.actions ??= []).push({label: '', taskId: 0, source: 'left', maxItems: 10, parameters: {}});
  }

  issue(): string | undefined {
    this.actionConflict = undefined;
    if (this.binding && this.data.kind === 'binding') {
      const binding = this.binding;
      if (!this.validSource(binding)) return 'invalidInputs';
      if (!this.validTrigger(binding)) return 'invalidTrigger';
      if (!this.validResult(binding)) return 'invalidResult';
      return compatibleWfsBindings([...this.data.others, binding]) ? undefined : 'conflict';
    }
    if (this.panel && (!this.panel.title.trim() || ![this.panel.left, this.panel.right].every((source) =>
      this.validSource(source) && source.label.trim() && this.path(this.itemsPath(source, source.itemsPath), true)
        && this.keyPath(source.keyPath) && source.columns.length
        && (!source.countPath || this.path(source.countPath))
        && source.columns.every((column) => column.label.trim() && this.keyPath(column.path))))) return 'invalidPanel';
    if (this.panel && !this.validPanelTrigger(this.panel)) return 'invalidTrigger';
    const actions = this.panel?.actions ?? [];
    const seen = new Set<number>();
    for (const action of actions) {
      if (seen.has(action.taskId)) {
        this.actionConflict = {taskId: action.taskId, panelTitle: this.panel?.title.trim() ?? ''};
        return 'invalidAction';
      }
      seen.add(action.taskId);
      if (this.otherActionPanels.has(action.taskId)) {
        this.actionConflict = {taskId: action.taskId, panelTitle: this.otherActionPanels.get(action.taskId)!};
        return 'invalidAction';
      }
    }
    if (!actions.every((action) => this.validAction(action))) return 'invalidAction';
    return undefined;
  }

  private validAction(action: WfsQueryAction): boolean {
    const task = this.writeTasks.find((item) => item.id === action.taskId);
    const reconciliation = action.reconciliation;
    const parameters = Object.entries(action.parameters);
    const checks = Object.entries(action.checks ?? {});
    return !!task && !!action.label.trim() && Number.isInteger(action.maxItems) && action.maxItems >= 1 && action.maxItems <= 100
      && parameters.length > 0 && task.parameters.every((param) => !param.required || this.keyPath(action.parameters[param.name]))
      && parameters.every(([name, path]) => task.parameters.some((p) => p.name === name) && this.keyPath(path))
      && (!reconciliation || (this.validSource(reconciliation) && this.completeSource(reconciliation)
        && this.path(this.itemsPath(reconciliation, reconciliation.itemsPath), true) && this.keyPath(reconciliation.keyPath)
        && checks.length > 0 && checks.every(([path, original]) => this.keyPath(path) && this.keyPath(original))));
  }

  private completeSource(source: WfsQuerySource): boolean {
    return this.task(source)?.scope === 'SQL' || this.path(source.countPath);
  }

  private validSource(source: Source): boolean {
    const task = this.task(source);
    return !!task && task.parameters.every((parameter) => !parameter.required
      || source.inputs.some((input) => input.parameter === parameter.name))
      && source.inputs.every((input) => task.parameters.some((parameter) => parameter.name === input.parameter)
        && (input.fromField ? this.data.fields.some((row) => row.identity === input.fromField)
          : input.coordinate ? this.data.point && /^EPSG:[1-9][0-9]{0,6}$/.test(input.crs ?? '') : !!input.fromSearch));
  }

  private validTrigger(binding: WfsQueryBinding): boolean {
    const trigger = binding.trigger;
    const search = binding.inputs.some((input) => input.fromSearch);
    if (trigger.mode === 'debounce') {
      return search && Number.isInteger(trigger.minLength) && trigger.minLength >= 1 && trigger.minLength <= 128
        && Number.isInteger(trigger.delayMs) && trigger.delayMs >= 100 && trigger.delayMs <= 5000;
    }
    if (trigger.mode === 'onDependencyChange') {
      const watch = trigger.watchFields ?? [];
      return !search && (!!trigger.watchGeometry || watch.length > 0)
        && watch.every((field) => this.mappedFields(binding).some((row) => row.identity === field))
        && (!trigger.watchGeometry || this.hasCoordinates(binding));
    }
    return trigger.mode === 'manual' || !search;
  }

  private validPanelTrigger(panel: WfsQueryPanel): boolean {
    const trigger = panel.trigger;
    if (!trigger || trigger.mode === 'manual' || trigger.mode === 'onOpen') {
      return !trigger || (!(trigger.watchFields ?? []).length && !trigger.watchGeometry);
    }
    if (trigger.mode !== 'onDependencyChange') return false;
    const watch = trigger.watchFields ?? [];
    const mapped = new Set(this.panelMappedFields(panel).map((row) => row.identity));
    return (!!trigger.watchGeometry || watch.length > 0)
      && watch.every((field) => mapped.has(field))
      && (!trigger.watchGeometry || this.hasPanelCoordinates(panel));
  }

  private path(path: string | undefined, root = false): boolean {
    if (path === '') return root;
    return !!path && path.length <= 256 && !path.includes('/')
      && path.split('.').every((part) => part.trim() && !['__proto__', 'constructor', 'prototype'].includes(part));
  }

  private keyPath(path: string | undefined): boolean {
    if (!path || path.length > 256 || path.includes('/')) return false;
    if (!path.includes('{') && !path.includes('}')) return this.path(path);
    let placeholder = false;
    for (let index = 0; index < path.length;) {
      if (path[index] === '{') {
        const close = path.indexOf('}', index + 1);
        if (close < 0) return false;
        const inner = path.slice(index + 1, close);
        if (inner.includes('{') || !this.path(inner)) return false;
        placeholder = true;
        index = close + 1;
      } else if (path[index] === '}') return false;
      else index++;
    }
    return placeholder;
  }

  private validResult(binding: WfsQueryBinding): boolean {
    const result = binding.result;
    if (!this.path(this.itemsPath(binding, result.itemsPath), true)) return false;
    return result.targets.length > 0 && result.targets.length <= 32
      && new Set(result.targets.map((target) => target.targetField)).size === result.targets.length
      && result.targets.every((target) => this.data.targets.some((row) => row.identity === target.targetField)
        && this.path(target.valuePath))
      && (result.mode === 'select'
        ? this.path(result.labelPath) : result.mode === 'map'
          ? (!result.labelPath || this.path(result.labelPath))
            && this.path(result.geometryPath) && (!result.geometryCrs || /^EPSG:[1-9][0-9]{0,6}$/.test(result.geometryCrs))
          : result.labelPath === undefined && ['API', 'SQL'].includes(this.task(binding)?.scope ?? ''));
  }

  remove(): void { this.dialog.close({remove: true}); }

  save(): void {
    if (this.issue()) return;
    if (this.binding) {
      this.binding.result.itemsPath = this.itemsPath(this.binding, this.binding.result.itemsPath);
      if (this.binding.result.mode === 'map') {
        this.binding.result.labelPath = this.binding.result.labelPath?.trim() || undefined;
        this.binding.result.geometryCrs = this.binding.result.geometryCrs?.trim() || undefined;
      }
      this.dialog.close({binding: this.binding});
    } else if (this.panel) {
      this.panel.trigger ??= {mode: 'manual'};
      for (const source of [this.panel.left, this.panel.right]) source.itemsPath = this.itemsPath(source, source.itemsPath);
      for (const {reconciliation} of this.panel.actions ?? []) {
        if (!reconciliation) continue;
        reconciliation.itemsPath = this.itemsPath(reconciliation, reconciliation.itemsPath);
        reconciliation.columns = [{label: 'Key', path: reconciliation.keyPath}];
      }
      this.dialog.close({panel: this.panel});
    }
  }
}
