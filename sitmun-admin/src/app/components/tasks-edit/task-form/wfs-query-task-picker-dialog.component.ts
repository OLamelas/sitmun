import {Component, inject} from '@angular/core';
import {FormsModule} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatSelectModule} from '@angular/material/select';
import {TranslatePipe} from '@ngx-translate/core';
import {WfsQueryTask} from '@app/domain/task/models/wfs-field-queries';

type PickerData = {tasks: WfsQueryTask[]; currentTaskId?: number};

@Component({
  selector: 'app-wfs-query-task-picker-dialog',
  standalone: true,
  imports: [FormsModule, MatDialogModule, MatButtonModule, MatFormFieldModule, MatSelectModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'wfsQuery.selectTask' | translate }}</h2>
    <mat-dialog-content>
      @if (data.tasks.length) {
        <mat-form-field appearance="outline" class="full">
          <mat-label>{{ 'wfsQuery.task' | translate }}</mat-label>
          <mat-select [(ngModel)]="queryTaskId">
            @for (task of data.tasks; track task.id) {
              <mat-option [value]="task.id">{{ task.name }} ({{ task.scope }})</mat-option>
            }
          </mat-select>
        </mat-form-field>
      } @else {
        <p role="status">{{ 'wfsQuery.noTasks' | translate }}</p>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button type="button" mat-dialog-close>{{ 'common.button.cancel' | translate }}</button>
      <button mat-flat-button color="primary" type="button" [disabled]="!queryTaskId"
        (click)="confirm()">{{ 'common.button.accept' | translate }}</button>
    </mat-dialog-actions>
  `
})
export class WfsQueryTaskPickerDialogComponent {
  readonly data = inject<PickerData>(MAT_DIALOG_DATA);
  private readonly dialog = inject<MatDialogRef<WfsQueryTaskPickerDialogComponent, {queryTaskId: number} | undefined>>(MatDialogRef);
  queryTaskId: number | null = this.data.currentTaskId ?? null;

  confirm(): void {
    if (this.queryTaskId) this.dialog.close({queryTaskId: this.queryTaskId});
  }
}
