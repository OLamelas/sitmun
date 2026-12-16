import {Component, Input, OnInit, inject} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {MatAutocompleteModule} from '@angular/material/autocomplete';
import {MatButtonModule} from '@angular/material/button';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';

import {TranslatePipe, TranslateService} from '@ngx-translate/core';

import type {WfsPermissionRow} from '@app/domain/task/models/wfs-attribute-policy';
import type {WfsQueryAction, WfsQueryPanel, WfsQuerySource, WfsQueryTask, WfsWriteTask} from '@app/domain/task/models/wfs-field-queries';

import {WfsQuerySourceEditorComponent} from './wfs-query-source-editor.component';

type PathOption = {label: string; path: string};

@Component({
  selector: 'app-wfs-query-action-editor',
  standalone: true,
  imports: [FormsModule, MatAutocompleteModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatInputModule, MatSelectModule,
    TranslatePipe, WfsQuerySourceEditorComponent],
  styles: [`fieldset { display: grid; gap: .5rem; } mat-form-field { width: 100%; }`],
  template: `
    <fieldset>
      <legend>{{ 'wfsQuery.action' | translate }}</legend>
      <mat-form-field appearance="outline" class="full">
        <mat-label>{{ 'common.form.label' | translate }}</mat-label>
        <input matInput type="text" [(ngModel)]="action.label" />
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>{{ 'wfsQuery.writeTask' | translate }}</mat-label>
        <mat-select [ngModel]="action.taskId" (ngModelChange)="setTask($event)">
          <mat-option [value]="0">{{ 'common.form.none' | translate }}</mat-option>
          @if (action.taskId && !task) { <mat-option [value]="action.taskId">#{{ action.taskId }}</mat-option> }
          @for (item of writeTasks; track item.id) { <mat-option [value]="item.id">{{ item.name }}</mat-option> }
        </mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>{{ 'wfsQuery.source' | translate }}</mat-label>
        <mat-select [(ngModel)]="action.source"><mat-option value="left">{{ left }}</mat-option><mat-option value="right">{{ right }}</mat-option></mat-select>
      </mat-form-field>
      <mat-form-field appearance="outline" class="full">
        <mat-label>{{ 'wfsQuery.maxItems' | translate }}</mat-label>
        <input matInput type="number" min="1" max="100" [(ngModel)]="action.maxItems" />
      </mat-form-field>
      @for (parameter of task?.parameters; track parameter.name) {
        <mat-form-field appearance="outline" class="full" subscriptSizing="dynamic">
          <mat-label>{{ parameter.name }} ({{ parameter.dataType }})</mat-label>
          <input matInput type="text" [matAutocomplete]="paths" [ngModel]="action.parameters[parameter.name] ?? ''"
            [required]="parameter.required"
            (ngModelChange)="setParameter(parameter.name, $event)">
          <mat-autocomplete #paths="matAutocomplete">
            @for (option of originPaths; track option.path) {
              <mat-option [value]="option.path">{{ option.label }}</mat-option>
            }
          </mat-autocomplete>
          <mat-hint>{{ 'wfsQuery.parameterPathHint' | translate }}</mat-hint>
        </mat-form-field>
      }
      <mat-checkbox [checked]="!!action.reconciliation" (change)="setReconciliation($event.checked)">
        {{ 'wfsQuery.reconciliation' | translate }}
      </mat-checkbox>
      @if (action.reconciliation; as reconciliation) {
        <fieldset>
          <legend>{{ 'wfsQuery.reconciliation' | translate }}</legend>
          <p>{{ 'wfsQuery.reconciliationHelp' | translate }}</p>
          <app-wfs-query-source-editor [source]="reconciliation" [fields]="fields" [tasks]="readTasks"
            [point]="point" [comparison]="reconciliation" />
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.itemsPath' | translate }}</mat-label>
            <input matInput type="text" [ngModel]="sqlReconciliation ? '' : reconciliation.itemsPath"
              (ngModelChange)="reconciliation.itemsPath = $event" [readonly]="sqlReconciliation" />
          </mat-form-field>
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'wfsQuery.keyPath' | translate }}</mat-label>
            <input matInput type="text" [(ngModel)]="reconciliation.keyPath" />
          </mat-form-field>
          @for (check of checks; track check; let index = $index) {
            <div>
              <mat-form-field appearance="outline" class="full">
                <mat-label>{{ 'wfsQuery.savedPath' | translate }}</mat-label>
                <mat-select [ngModel]="check.saved" (ngModelChange)="setCheck(index, 'saved', $event)">
                  @for (option of savedPaths; track option.path) {
                    <mat-option [value]="option.path">{{ option.label }}</mat-option>
                  }
                  @if (currentPath(check.saved, savedPaths); as current) {
                    <mat-option [value]="current">{{ current }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <mat-form-field appearance="outline" class="full">
                <mat-label>{{ 'wfsQuery.originalPath' | translate }}</mat-label>
                <mat-select [ngModel]="check.original" (ngModelChange)="setCheck(index, 'original', $event)">
                  @for (option of originPaths; track option.path) {
                    <mat-option [value]="option.path">{{ option.label }}</mat-option>
                  }
                  @if (currentPath(check.original, originPaths); as current) {
                    <mat-option [value]="current">{{ current }}</mat-option>
                  }
                </mat-select>
              </mat-form-field>
              <div><button mat-button type="button" (click)="checks.splice(index, 1); setChecks()">{{ 'wfsQuery.remove' | translate }}</button></div>
            </div>
          }
          <div><button mat-button type="button" [disabled]="checks.length >= 32"
            (click)="checks.push({saved:'',original:''}); setChecks()">{{ 'wfsQuery.addCheck' | translate }}</button></div>
        </fieldset>
      }
    </fieldset>
  `
})
export class WfsQueryActionEditorComponent implements OnInit {
  @Input({required: true}) action!: WfsQueryAction;
  @Input({required: true}) writeTasks!: WfsWriteTask[];
  @Input({required: true}) readTasks!: WfsQueryTask[];
  @Input({required: true}) fields!: WfsPermissionRow[];
  @Input() panel?: WfsQueryPanel;
  @Input() point = false;
  @Input() left = '';
  @Input() right = '';
  checks: {saved: string; original: string}[] = [];
  private readonly translate = inject(TranslateService);

  ngOnInit(): void {
    this.checks = Object.entries(this.action.checks ?? {}).map(([saved, original]) => ({saved, original}));
  }

  get task(): WfsWriteTask | undefined { return this.writeTasks.find((task) => task.id === this.action.taskId); }
  get sqlReconciliation(): boolean { return this.readTasks.find((task) => task.id === this.action.reconciliation?.queryTaskId)?.scope === 'SQL'; }
  get origin(): WfsQuerySource | undefined { return this.panel?.[this.action.source]; }
  /** Paths already declared by the selected source, offered instead of handwriting JSON paths. */
  get originPaths(): PathOption[] { return this.paths(this.origin); }
  /** Paths declared by the reconciliation source, the side the checks are read from. */
  get savedPaths(): PathOption[] { return this.paths(this.action.reconciliation); }

  setTask(id: number): void {
    this.action.taskId = id;
    this.action.parameters = {};
  }

  setParameter(name: string, value: string): void {
    const path = value.trim();
    if (path) this.action.parameters = {...this.action.parameters, [name]: path};
    else delete this.action.parameters[name];
  }

  setReconciliation(enabled: boolean): void {
    const destination = this.panel?.[this.action.source === 'left' ? 'right' : 'left'];
    this.action.reconciliation = enabled ? structuredClone(destination ?? {
      label: 'Reconciliation', queryTaskId: 0, inputs: [], itemsPath: '', keyPath: '', columns: []
    }) : undefined;
    this.action.checks = undefined;
    this.checks = [];
  }

  setCheck(index: number, key: 'saved' | 'original', value: string): void {
    const check = this.checks[index];
    if (!check) return;
    check[key] = value;
    this.setChecks();
  }

  setChecks(): void {
    this.action.checks = Object.fromEntries(this.checks.map((check) => [check.saved, check.original]));
  }

  /** Keeps previously saved paths selectable even when the columns no longer declare them. */
  currentPath(value: string | undefined, options: readonly PathOption[]): string | undefined {
    return value && !options.some((option) => option.path === value) ? value : undefined;
  }

  private paths(...sources: (WfsQuerySource | undefined)[]): PathOption[] {
    const options: PathOption[] = [];
    for (const source of sources) {
      if (!source) continue;
      const key = source.keyPath?.trim();
      if (key) this.addOption(options, key, `${this.translate.instant('wfsQuery.key')}: ${key}`);
      for (const column of source.columns ?? []) {
        const path = column.path?.trim();
        if (path) this.addOption(options, path, column.label?.trim() ? `${column.label.trim()} (${path})` : path);
      }
    }
    return options;
  }

  private addOption(options: PathOption[], path: string, label: string): void {
    if (!options.some((option) => option.path === path)) options.push({path, label});
  }
}
