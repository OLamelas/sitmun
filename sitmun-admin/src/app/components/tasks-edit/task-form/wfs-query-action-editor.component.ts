import {Component, Input, OnInit} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {TranslatePipe} from '@ngx-translate/core';
import type {WfsPermissionRow} from '@app/domain/task/models/wfs-attribute-policy';
import type {WfsQueryAction, WfsQueryTask, WfsWriteTask} from '@app/domain/task/models/wfs-field-queries';
import {WfsQuerySourceEditorComponent} from './wfs-query-source-editor.component';

@Component({
  selector: 'app-wfs-query-action-editor',
  standalone: true,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule,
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
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ parameter.name }} ({{ parameter.dataType }}){{ parameter.required ? ' *' : '' }}</mat-label>
          <input matInput type="text" [ngModel]="action.parameters[parameter.name] ?? ''"
            (ngModelChange)="setParameter(parameter.name, $event)" placeholder="referencia" />
        </mat-form-field>
      }
      <fieldset>
        <legend>{{ 'wfsQuery.reconciliation' | translate }}</legend>
        <p>{{ 'wfsQuery.reconciliationHelp' | translate }}</p>
        <app-wfs-query-source-editor [source]="action.reconciliation" [fields]="fields" [tasks]="readTasks" [point]="point" />
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ 'wfsQuery.itemsPath' | translate }}</mat-label>
          <input matInput type="text" [ngModel]="sqlReconciliation ? '' : action.reconciliation.itemsPath"
            (ngModelChange)="action.reconciliation.itemsPath = $event" [readonly]="sqlReconciliation" />
        </mat-form-field>
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ 'wfsQuery.keyPath' | translate }}</mat-label>
          <input matInput type="text" [(ngModel)]="action.reconciliation.keyPath" />
        </mat-form-field>
        @for (check of checks; track check; let index = $index) {
          <div>
            <mat-form-field appearance="outline" class="full">
              <mat-label>{{ 'wfsQuery.savedPath' | translate }}</mat-label>
              <input matInput type="text" [(ngModel)]="check.saved" (ngModelChange)="setChecks()" />
            </mat-form-field>
            <mat-form-field appearance="outline" class="full">
              <mat-label>{{ 'wfsQuery.originalPath' | translate }}</mat-label>
              <input matInput type="text" [(ngModel)]="check.original" (ngModelChange)="setChecks()" />
            </mat-form-field>
            <div><button mat-button type="button" (click)="checks.splice(index, 1); setChecks()">{{ 'wfsQuery.remove' | translate }}</button></div>
          </div>
        }
        <div><button mat-button type="button" [disabled]="checks.length >= 32"
          (click)="checks.push({saved:'',original:''}); setChecks()">{{ 'wfsQuery.addCheck' | translate }}</button></div>
      </fieldset>
    </fieldset>
  `
})
export class WfsQueryActionEditorComponent implements OnInit {
  @Input({required: true}) action!: WfsQueryAction;
  @Input({required: true}) writeTasks!: WfsWriteTask[];
  @Input({required: true}) readTasks!: WfsQueryTask[];
  @Input({required: true}) fields!: WfsPermissionRow[];
  @Input() point = false;
  @Input() left = '';
  @Input() right = '';
  checks: {saved: string; original: string}[] = [];

  ngOnInit(): void {
    this.checks = Object.entries(this.action.checks).map(([saved, original]) => ({saved, original}));
  }

  get task(): WfsWriteTask | undefined { return this.writeTasks.find((task) => task.id === this.action.taskId); }
  get sqlReconciliation(): boolean { return this.readTasks.find((task) => task.id === this.action.reconciliation.queryTaskId)?.scope === 'SQL'; }

  setTask(id: number): void {
    this.action.taskId = id;
    this.action.parameters = {};
  }

  setParameter(name: string, value: string): void {
    if (value) this.action.parameters = {...this.action.parameters, [name]: value};
    else delete this.action.parameters[name];
  }

  setChecks(): void {
    this.action.checks = Object.fromEntries(this.checks.map((check) => [check.saved, check.original]));
  }
}
