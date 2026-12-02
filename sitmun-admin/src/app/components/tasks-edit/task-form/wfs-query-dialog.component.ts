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
import {WfsQueryAction, WfsQueryBinding, WfsQueryPanel, WfsQuerySource, WfsQueryTask, WfsWriteTask, compatibleWfsBindings} from '@app/domain/task/models/wfs-field-queries';
import {WfsQuerySourceEditorComponent} from './wfs-query-source-editor.component';
import {WfsQueryActionEditorComponent} from './wfs-query-action-editor.component';

type Source = Pick<WfsQuerySource, 'queryTaskId' | 'inputs'>;
type DialogData = {
  fields: WfsPermissionRow[];
  tasks: WfsQueryTask[];
  point: boolean;
} & ({kind: 'binding'; row: WfsPermissionRow; binding: WfsQueryBinding; others: WfsQueryBinding[]; lockTask: boolean}
  | {kind: 'panel'; panel?: WfsQueryPanel; writeTasks: WfsWriteTask[]});
type DialogResult = {binding?: WfsQueryBinding; panel?: WfsQueryPanel; remove?: boolean};

const newSource = (): WfsQuerySource => ({
  label: '', queryTaskId: 0, inputs: [], itemsPath: '', keyPath: '', columns: [{label: '', path: ''}]
});

@Component({
  selector: 'app-wfs-query-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule,
    MatInputModule, MatSelectModule, TranslatePipe, WfsQuerySourceEditorComponent, WfsQueryActionEditorComponent],
  styles: [`mat-dialog-content, fieldset { display: grid; gap: .75rem; }
    mat-form-field { width: 100%; }
    fieldset div { display: grid; gap: .5rem; }`],
  template: `
    <h2 mat-dialog-title>{{ (binding ? 'wfsQuery.linked' : 'wfsQuery.panel') | translate }}</h2>
    <mat-dialog-content>
      @if (binding; as current) {
        <p>{{ 'wfsQuery.flow' | translate:{field:fieldLabel(current.field)} }}</p>
        <app-wfs-query-source-editor [source]="current" [fields]="data.fields" [tasks]="data.tasks"
          [point]="data.point" [allowSearch]="true" [fixedTask]="lockedTask()"
          (inputsChange)="sourceChanged(current)" />
        <p>
          @for (input of current.inputs; track input.parameter) {
            <span>{{ input.fromField ? fieldLabel(input.fromField) : (input.coordinate || ('wfsQuery.search' | translate)) }}
              → {{ input.parameter }} → {{ task(current)?.name }}
              @if (current.result.targetField) { → {{ fieldLabel(current.result.targetField) }} }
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
            <mat-option value="show">{{ 'wfsQuery.show' | translate }}</mat-option>
            <mat-option value="select">{{ 'wfsQuery.select' | translate }}</mat-option>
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
        @if (current.result.mode === 'show') {
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.displayPaths' | translate }}</mat-label>
            <input matInput type="text" [(ngModel)]="displayPaths" placeholder="codi, adreca.nom" />
          </mat-form-field>
        } @else {
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.valuePath' | translate }}</mat-label>
            <input matInput type="text" [(ngModel)]="current.result.valuePath" placeholder="codi" />
          </mat-form-field>
          @if (current.result.mode === 'select') {
            <mat-form-field appearance="outline" class="full">
              <mat-label>{{ 'wfsQuery.labelPath' | translate }}</mat-label>
              <input matInput type="text" [(ngModel)]="current.result.labelPath" placeholder="adreca.nom" />
            </mat-form-field>
          }
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.target' | translate }}</mat-label>
            <mat-select [(ngModel)]="current.result.targetField">
              <mat-option [value]="undefined">{{ 'common.form.none' | translate }}</mat-option>
              @for (row of targets; track row.identity) { <mat-option [value]="row.identity">{{ row.name }} ({{ row.namespace }})</mat-option> }
            </mat-select>
          </mat-form-field>
        }
      }
      @if (panel; as comparison) {
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ 'common.form.title' | translate }}</mat-label>
          <input matInput type="text" [(ngModel)]="comparison.title" />
        </mat-form-field>
        @for (source of [comparison.left, comparison.right]; track $index) {
          <fieldset>
            <legend>{{ 'wfsQuery.source' | translate }} {{ $index + 1 }}</legend>
            <mat-form-field appearance="outline" class="full">
              <mat-label>{{ 'common.form.label' | translate }}</mat-label>
              <input matInput type="text" [(ngModel)]="source.label" />
            </mat-form-field>
            <app-wfs-query-source-editor [source]="source" [fields]="data.fields" [tasks]="data.tasks" [point]="data.point" />
            <mat-form-field appearance="outline" class="full">
              <mat-label>{{ 'wfsQuery.itemsPath' | translate }}</mat-label>
              <input matInput type="text" [ngModel]="itemsPath(source, source.itemsPath)" (ngModelChange)="source.itemsPath = $event"
                [readonly]="task(source)?.scope === 'SQL'" />
            </mat-form-field>
            <mat-form-field appearance="outline" class="full">
              <mat-label>{{ 'wfsQuery.keyPath' | translate }}</mat-label>
              <input matInput type="text" [(ngModel)]="source.keyPath" placeholder="referencia" />
            </mat-form-field>
            @for (column of source.columns; track column; let index = $index) {
              <div>
                <mat-form-field appearance="outline" class="full">
                  <mat-label>{{ 'common.form.label' | translate }}</mat-label>
                  <input matInput type="text" [(ngModel)]="column.label" />
                </mat-form-field>
                <mat-form-field appearance="outline" class="full">
                  <mat-label>{{ 'wfsQuery.columnPath' | translate }}</mat-label>
                  <input matInput type="text" [(ngModel)]="column.path" />
                </mat-form-field>
                <div><button mat-button type="button" (click)="source.columns.splice(index, 1)">{{ 'wfsQuery.remove' | translate }}</button></div>
              </div>
            }
            <div><button mat-button type="button" [disabled]="source.columns.length >= 12"
              (click)="source.columns.push({label:'', path:''})">{{ 'wfsQuery.addColumn' | translate }}</button></div>
          </fieldset>
        }
        @for (action of comparison.actions; track action; let index = $index) {
          <app-wfs-query-action-editor [action]="action" [writeTasks]="writeTasks" [readTasks]="data.tasks"
            [fields]="data.fields" [point]="data.point" [left]="comparison.left.label" [right]="comparison.right.label" />
          <div><button mat-button type="button" (click)="comparison.actions?.splice(index, 1)">{{ 'wfsQuery.removeAction' | translate }}</button></div>
        }
        @if (writeTasks.length) {
          <div><button mat-button type="button" [disabled]="comparison.actions?.length >= 8"
            (click)="addAction(comparison)">{{ 'wfsQuery.addAction' | translate }}</button></div>
        }
      }
      @if (issue(); as error) { <p role="status">{{ ('wfsQuery.' + error) | translate }}</p> }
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
  readonly binding: WfsQueryBinding | undefined = this.data.kind === 'binding'
    ? structuredClone(this.data.binding) : undefined;
  readonly panel = this.data.kind === 'panel'
    ? structuredClone(this.data.panel ?? {title: '', left: newSource(), right: newSource()}) : undefined;
  readonly targets = this.data.fields.filter((row) => row.editable && !row.generated);
  readonly writeTasks = this.data.kind === 'panel' ? this.data.writeTasks : [];
  /** Only comparison panels can be retired from this dialog. */
  readonly removable = this.data.kind === 'panel' && !!this.data.panel;
  displayPaths = this.binding?.result.displayPaths?.join(', ') ?? '';
  notice = '';
  get triggers() {
    return this.binding?.inputs.some((input) => input.fromSearch)
      ? this.triggerModes : this.triggerModes.filter((trigger) => trigger !== 'debounce');
  }

  fieldLabel(identity: string): string { return this.data.fields.find((row) => row.identity === identity)?.name ?? identity; }
  task(source: Source): WfsQueryTask | undefined { return this.data.tasks.find((task) => task.id === source.queryTaskId); }
  lockedTask(): WfsQueryTask | undefined {
    return this.binding && this.data.kind === 'binding' && this.data.lockTask ? this.task(this.binding) : undefined;
  }
  itemsPath(source: Source, path: string): string { return this.task(source)?.scope === 'SQL' ? '' : path; }
  hasCoordinates(binding: WfsQueryBinding): boolean { return binding.inputs.some((input) => !!input.coordinate); }
  mappedFields(binding: WfsQueryBinding): WfsPermissionRow[] {
    return this.data.fields.filter((row) => binding.inputs.some((input) => input.fromField === row.identity));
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
      binding.result = {...binding.result, mode: 'show', displayPaths: []};
      this.displayPaths = '';
      this.notice = 'fillChanged';
    }
  }

  watchField(binding: WfsQueryBinding, field: string, enabled: boolean): void {
    const fields = new Set(binding.trigger.watchFields);
    if (enabled) fields.add(field); else fields.delete(field);
    binding.trigger.watchFields = [...fields];
  }

  setMode(binding: WfsQueryBinding, mode: WfsQueryBinding['result']['mode']): void {
    binding.result = {mode, itemsPath: binding.result.itemsPath};
  }

  addAction(panel: WfsQueryPanel): void {
    (panel.actions ??= []).push({label: '', taskId: 0, source: 'left', maxItems: 10, parameters: {},
      reconciliation: {...newSource(), label: 'Reconciliation'}, checks: {}});
  }

  issue(): string | undefined {
    if (this.binding && this.data.kind === 'binding') {
      const binding = this.binding;
      if (!this.validSource(binding) || !this.data.fields.some((row) => row.identity === binding.field)) return 'invalidInputs';
      if (!this.validTrigger(binding)) return 'invalidTrigger';
      if (!this.validResult(binding)) return 'invalidResult';
      return compatibleWfsBindings([...this.data.others, binding]) ? undefined : 'conflict';
    }
    if (this.panel && (!this.panel.title.trim() || ![this.panel.left, this.panel.right].every((source) =>
      this.validSource(source) && source.label.trim() && this.path(this.itemsPath(source, source.itemsPath), true)
        && this.path(source.keyPath) && source.columns.length
        && source.columns.every((column) => column.label.trim() && this.path(column.path))))) return 'invalidPanel';
    const actions = this.panel?.actions ?? [];
    if (new Set(actions.map((action) => action.taskId)).size !== actions.length ||
        !actions.every((action) => this.validAction(action))) return 'invalidAction';
    return undefined;
  }

  private validAction(action: WfsQueryAction): boolean {
    const task = this.writeTasks.find((item) => item.id === action.taskId);
    return !!task && !!action.label.trim() && Number.isInteger(action.maxItems) && action.maxItems >= 1 && action.maxItems <= 100
      && task.parameters.every((param) => !param.required || this.path(action.parameters[param.name]))
      && Object.entries(action.parameters).every(([name, path]) => task.parameters.some((p) => p.name === name) && this.path(path))
      && this.validSource(action.reconciliation) && this.path(this.itemsPath(action.reconciliation, action.reconciliation.itemsPath), true)
      && this.path(action.reconciliation.keyPath) && !!Object.keys(action.checks).length
      && Object.entries(action.checks).every(([path, original]) => this.path(path) && this.path(original));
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

  private path(path: string | undefined, root = false): boolean {
    if (path === '') return root;
    return !!path && path.length <= 256
      && path.split('.').every((part) => part.trim() && !['__proto__', 'constructor', 'prototype'].includes(part));
  }

  private get paths(): string[] { return this.displayPaths.split(',').map((path) => path.trim()).filter(Boolean); }

  private validResult(binding: WfsQueryBinding): boolean {
    const result = binding.result;
    if (!this.path(this.itemsPath(binding, result.itemsPath), true)) return false;
    if (result.mode === 'show') return this.paths.length > 0 && this.paths.length <= 12 && this.paths.every((path) => this.path(path));
    return this.targets.some((row) => row.identity === result.targetField) && this.path(result.valuePath)
      && (result.mode === 'select' ? this.path(result.labelPath) : ['API', 'SQL'].includes(this.task(binding)?.scope ?? ''));
  }

  remove(): void { this.dialog.close({remove: true}); }

  save(): void {
    if (this.issue()) return;
    if (this.binding) {
      this.binding.result.itemsPath = this.itemsPath(this.binding, this.binding.result.itemsPath);
      if (this.binding.result.mode === 'show') this.binding.result.displayPaths = this.paths;
      this.dialog.close({binding: this.binding});
    } else if (this.panel) {
      for (const source of [this.panel.left, this.panel.right]) source.itemsPath = this.itemsPath(source, source.itemsPath);
      for (const {reconciliation} of this.panel.actions ?? []) {
        reconciliation.itemsPath = this.itemsPath(reconciliation, reconciliation.itemsPath);
        reconciliation.columns = [{label: 'Key', path: reconciliation.keyPath}];
      }
      this.dialog.close({panel: this.panel});
    }
  }
}
