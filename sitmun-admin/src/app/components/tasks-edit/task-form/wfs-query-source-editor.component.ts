import {Component, EventEmitter, Input, Output} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';

import {TranslatePipe} from '@ngx-translate/core';

import type {WfsPermissionRow} from '@app/domain/task/models/wfs-attribute-policy';
import type {WfsQueryInput, WfsQuerySource, WfsQueryTask} from '@app/domain/task/models/wfs-field-queries';

type QuerySource = {queryTaskId: number; inputs: WfsQueryInput[]};

@Component({
  selector: 'app-wfs-query-source-editor',
  standalone: true,
  imports: [FormsModule, MatFormFieldModule, MatInputModule, MatSelectModule, TranslatePipe],
  template: `
    @if (lockTask) {
      <mat-form-field appearance="outline" class="full">
        <mat-label>{{ 'wfsQuery.task' | translate }}</mat-label>
        <input matInput type="text" readonly
          [value]="fixedTask ? fixedTask.name + ' (' + fixedTask.scope + ')' :
            ('wfsQuery.obsolete' | translate) + ' (#' + source.queryTaskId + ')'" />
      </mat-form-field>
    } @else {
      <mat-form-field appearance="outline" class="full" subscriptSizing="dynamic">
        <mat-label>{{ 'wfsQuery.task' | translate }}</mat-label>
        <mat-select [ngModel]="source.queryTaskId" (ngModelChange)="setTask($event)">
          <mat-option [value]="0">{{ 'common.form.none' | translate }}</mat-option>
          @if (source.queryTaskId && !task) {
            <mat-option [value]="source.queryTaskId">{{ 'wfsQuery.obsolete' | translate }} (#{{ source.queryTaskId }})</mat-option>
          }
          @for (option of tasks; track option.id) {
            <mat-option [value]="option.id">{{ option.name }} ({{ option.scope }})</mat-option>
          }
        </mat-select>
        <mat-hint>{{ 'wfsQuery.taskHint' | translate }}</mat-hint>
      </mat-form-field>
    }
    @if (task; as selected) {
      <fieldset>
        <legend>{{ 'wfsQuery.inputs' | translate }}</legend>
        @for (parameter of selected.parameters; track parameter.name) {
          <div>
            <mat-form-field appearance="outline" class="full">
              <mat-label>{{ parameter.name }} ({{ parameter.dataType }}){{ parameter.required ? ' *' : '' }}</mat-label>
              <mat-select [ngModel]="inputKey(parameter.name)" (ngModelChange)="setInput(parameter.name, $event)">
                <mat-option value="">{{ 'common.form.none' | translate }}</mat-option>
                @if (allowSearch) { <mat-option value="search">{{ 'wfsQuery.search' | translate }}</mat-option> }
                @if (point) {
                  <mat-option value="x">X</mat-option><mat-option value="y">Y</mat-option><mat-option value="crs">CRS</mat-option>
                }
                @for (row of fields; track row.identity) {
                  <mat-option [value]="row.identity">{{ row.name }} ({{ row.namespace }})</mat-option>
                }
              </mat-select>
            </mat-form-field>
            @if (coordinateInput(parameter.name); as coordinate) {
              <mat-form-field appearance="outline" class="full">
                <mat-label>CRS</mat-label>
                <input matInput type="text" [(ngModel)]="coordinate.crs" placeholder="EPSG:4326" />
              </mat-form-field>
            }
          </div>
        } @empty { <p>{{ 'wfsQuery.noInputs' | translate }}</p> }
      </fieldset>
    }
    @if (comparison && task?.scope === 'API') {
      <mat-form-field appearance="outline" class="full" subscriptSizing="dynamic">
        <mat-label>{{ 'wfsQuery.countPath' | translate }}</mat-label>
        <input matInput type="text" [ngModel]="comparison.countPath ?? ''"
          (ngModelChange)="comparison.countPath = $event.trim() || undefined" />
        <mat-hint>{{ 'wfsQuery.countPathHint' | translate }}</mat-hint>
      </mat-form-field>
    }
  `
})
export class WfsQuerySourceEditorComponent {
  @Input({required: true}) source!: QuerySource;
  @Input({required: true}) tasks!: WfsQueryTask[];
  @Input({required: true}) fields!: WfsPermissionRow[];
  @Input() allowSearch = false;
  @Input() point = false;
  @Input() comparison?: WfsQuerySource;
  @Input() lockTask = false;
  /** Optional fixed task for contexts that intentionally prevent task changes. */
  @Input() fixedTask?: WfsQueryTask;
  @Output() readonly inputsChange = new EventEmitter<void>();

  get task(): WfsQueryTask | undefined { return this.fixedTask ?? this.tasks.find((task) => task.id === this.source.queryTaskId); }

  setTask(id: number): void {
    const previous = this.task;
    this.source.queryTaskId = id;
    if (this.comparison && previous?.id !== id) this.comparison.countPath = undefined;
    const next = this.tasks.find((task) => task.id === id);
    this.source.inputs = this.source.inputs.filter((input) => {
      const oldParameter = previous?.parameters.find((parameter) => parameter.name === input.parameter);
      const newParameter = next?.parameters.find((parameter) => parameter.name === input.parameter);
      return !!oldParameter && !!newParameter && oldParameter.dataType === newParameter.dataType;
    });
    this.inputsChange.emit();
  }

  inputKey(parameter: string): string {
    const current = this.source.inputs.find((input) => input.parameter === parameter);
    return current?.fromField ?? current?.coordinate ?? (current?.fromSearch ? 'search' : '');
  }

  coordinateInput(parameter: string): WfsQueryInput | undefined {
    return this.source.inputs.find((input) => input.parameter === parameter && input.coordinate);
  }

  setInput(parameter: string, key: string): void {
    this.source.inputs = this.source.inputs.filter((input) => input.parameter !== parameter);
    if (key === 'search') this.source.inputs.push({parameter, fromSearch: true});
    else if (key === 'x' || key === 'y' || key === 'crs') {
      this.source.inputs.push({parameter, coordinate: key, crs: 'EPSG:4326'});
    } else if (key) this.source.inputs.push({parameter, fromField: key});
    this.inputsChange.emit();
  }
}
