import {ComponentFixture, TestBed} from '@angular/core/testing';
import {FormsModule} from '@angular/forms';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {NoopAnimationsModule} from '@angular/platform-browser/animations';

import {provideTranslateService} from '@ngx-translate/core';

import {WfsQueryAction, WfsQueryPanel, WfsQueryTask, WfsWriteTask} from '@app/domain/task/models/wfs-field-queries';

import {WfsQueryActionEditorComponent} from './wfs-query-action-editor.component';

describe('WFS query write action editor', () => {
  const writeTasks: WfsWriteTask[] = [{id: 3, name: 'Insert address', parameters: [{name: 'ref', required: true, dataType: 'string'}]}];
  const readTasks: WfsQueryTask[] = [{id: 5, name: 'Cens', scope: 'SQL', parameters: []}];
  const action = (): WfsQueryAction => ({label: 'Write', taskId: 3, source: 'left', maxItems: 10,
    parameters: {ref: 'referencia'}, reconciliation: {label: 'Reconciliation', queryTaskId: 5, inputs: [],
      itemsPath: '', keyPath: 'gid', columns: [{label: 'Key', path: 'gid'}]}, checks: {'data.gid': 'gid'}});

  function create(): ComponentFixture<WfsQueryActionEditorComponent> {
    TestBed.configureTestingModule({
      imports: [WfsQueryActionEditorComponent, FormsModule, MatFormFieldModule, MatInputModule,
        MatSelectModule, NoopAnimationsModule],
      providers: [provideTranslateService()]
    });
    const fixture = TestBed.createComponent(WfsQueryActionEditorComponent);
    fixture.componentInstance.action = action();
    fixture.componentInstance.writeTasks = writeTasks;
    fixture.componentInstance.readTasks = readTasks;
    fixture.componentInstance.fields = [];
    fixture.componentInstance.left = 'Left';
    fixture.componentInstance.right = 'Right';
    fixture.detectChanges();
    return fixture;
  }

  it('keeps the action model and reconciliation checks after the Material restyle', () => {
    const fixture = create();
    const component = fixture.componentInstance;
    expect(component.checks).toEqual([{saved: 'data.gid', original: 'gid'}]);
    expect(component.task).toBe(writeTasks[0]);
    expect(component.sqlReconciliation).toBe(true); // SQL sources keep the blank root path
    expect(fixture.nativeElement.querySelectorAll('mat-form-field').length).toBeGreaterThanOrEqual(7);
    expect(fixture.nativeElement.querySelector('input[readonly]')).not.toBeNull(); // itemsPath read-only for SQL
  });

  it('rebuilds the checks record and clears parameters on task change', () => {
    const fixture = create();
    const component = fixture.componentInstance;
    component.checks.push({saved: 'data.status', original: 'status'});
    component.setChecks();
    expect(component.action.checks).toEqual({'data.gid': 'gid', 'data.status': 'status'});
    component.setParameter('ref', '');
    expect(component.action.parameters).toEqual({});
    component.setTask(7);
    expect(component.action.taskId).toBe(7);
    expect(component.task).toBeUndefined();
    // Switching the write task drops its lookup and its parameters but never the reconciliation
    // source: read task 5 is still SQL, so the blank root path stays fixed and read-only.
    expect(component.action.reconciliation?.queryTaskId).toBe(5);
    expect(component.sqlReconciliation).toBe(true);
  });

  it('offers the configured panel columns and keys instead of free-text paths', () => {
    const fixture = create();
    const component = fixture.componentInstance;
    const source = (label: string, paths: {label: string; path: string}[]): WfsQueryPanel['left'] =>
      ({label, queryTaskId: 5, inputs: [], itemsPath: '', keyPath: 'gid', columns: paths});
    fixture.componentInstance.panel = {title: 'Comparison',
      left: source('Cens', [{label: 'Reference', path: 'referencia'}]),
      right: source('DB', [{label: 'Reference', path: 'referencia'}, {label: 'Status', path: 'estado'}])};
    component.action.reconciliation!.columns = [{label: 'Reference', path: 'referencia'},
      {label: 'Status', path: 'estado'}];
    fixture.detectChanges();

    expect(component.originPaths.map((option) => option.path)).toEqual(['gid', 'referencia']);
    expect(component.savedPaths.map((option) => option.path)).toEqual(['gid', 'referencia', 'estado']);
    expect(component.currentPath('manual.path', component.originPaths)).toBe('manual.path');
    expect(component.currentPath('gid', component.originPaths)).toBeUndefined();

    component.setParameter('ref', 'referencia');
    expect(component.action.parameters).toEqual({ref: 'referencia'});
    component.setCheck(0, 'saved', 'referencia');
    expect(component.action.checks).toEqual({referencia: 'gid'});
    component.action.source = 'right';
    expect(component.originPaths.map((option) => option.path)).toEqual(['gid', 'referencia', 'estado']);
    expect(component.savedPaths.map((option) => option.path)).toEqual(['gid', 'referencia', 'estado']);
  });
});
