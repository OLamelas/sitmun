import {ComponentFixture, TestBed} from '@angular/core/testing';
import {FormsModule} from '@angular/forms';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {NoopAnimationsModule} from '@angular/platform-browser/animations';
import {provideTranslateService} from '@ngx-translate/core';
import {WfsQueryTask} from '@app/domain/task/models/wfs-field-queries';
import {WfsQueryTaskPickerDialogComponent} from './wfs-query-task-picker-dialog.component';

describe('WFS query task picker dialog', () => {
  const tasks: WfsQueryTask[] = [
    {id: 5, name: 'Cens', scope: 'API', parameters: [{name: 'q', required: true, dataType: 'string'}]},
    {id: 9, name: 'Catastr', scope: 'SQL', parameters: []}];

  function create(data: {tasks: WfsQueryTask[]; currentTaskId?: number}):
    {fixture: ComponentFixture<WfsQueryTaskPickerDialogComponent>, close: jest.Mock} {
    const close = jest.fn();
    TestBed.configureTestingModule({
      imports: [WfsQueryTaskPickerDialogComponent, MatDialogModule, FormsModule, NoopAnimationsModule],
      providers: [provideTranslateService(), {provide: MAT_DIALOG_DATA, useValue: data},
        {provide: MatDialogRef, useValue: {close}}]
    });
    const fixture = TestBed.createComponent(WfsQueryTaskPickerDialogComponent);
    fixture.detectChanges();
    return {fixture, close};
  }

  function buttons(fixture: ComponentFixture<WfsQueryTaskPickerDialogComponent>): HTMLButtonElement[] {
    return Array.from(fixture.nativeElement.querySelectorAll('button'));
  }

  it('shows only the task selector with cancel and confirm actions', () => {
    const {fixture} = create({tasks});
    expect(fixture.nativeElement.querySelectorAll('mat-form-field')).toHaveLength(1);
    expect(fixture.nativeElement.querySelectorAll('mat-select')).toHaveLength(1);
    expect(fixture.nativeElement.querySelectorAll('input')).toHaveLength(0);
    const [cancel, accept] = buttons(fixture);
    expect(fixture.nativeElement.textContent).toContain('wfsQuery.selectTask');
    expect(cancel.hasAttribute('mat-dialog-close')).toBeTruthy();
    expect(accept.disabled).toBe(true); // nothing selected yet
  });

  it('confirms the selected task from the existing catalog', () => {
    const {fixture, close} = create({tasks});
    (fixture.nativeElement.querySelector('mat-select') as HTMLElement).click();
    fixture.detectChanges();
    // The catalog restrictions stay untouched: both scopes remain selectable.
    const options = Array.from(document.querySelectorAll<HTMLElement>('.mat-mdc-option'));
    expect(options.map((option) => option.textContent?.trim())).toEqual(['Cens (API)', 'Catastr (SQL)']);
    const accept = buttons(fixture)[1];
    // The task is chosen through the selector, exactly as the admin does: the option click reaches
    // the model synchronously, whereas a `[ngModel]` write is only applied after the current cycle.
    options[1].click();
    fixture.detectChanges();
    expect(fixture.componentInstance.queryTaskId).toBe(tasks[1].id);
    accept.click();
    expect(close).toHaveBeenCalledWith({queryTaskId: 9});
  });

  it('preselects the previous task so cancelling a change keeps the current binding', () => {
    const {fixture, close} = create({tasks, currentTaskId: 5});
    expect(fixture.componentInstance.queryTaskId).toBe(5);
    expect(buttons(fixture)[1].disabled).toBe(false); // a known task makes the confirm action available
    buttons(fixture)[0].click(); // cancel closes without a result
    expect(close).not.toHaveBeenCalledWith({queryTaskId: expect.any(Number)});
  });

  it('explains that there are no compatible tasks and never confirms', () => {
    const {fixture, close} = create({tasks: []});
    expect(fixture.nativeElement.querySelector('[role=status]')?.textContent).toContain('wfsQuery.noTasks');
    expect(fixture.nativeElement.querySelectorAll('mat-form-field')).toHaveLength(0);
    const [, accept] = buttons(fixture);
    expect(accept.disabled).toBe(true);
    fixture.componentInstance.confirm();
    expect(close).not.toHaveBeenCalled();
  });
});
