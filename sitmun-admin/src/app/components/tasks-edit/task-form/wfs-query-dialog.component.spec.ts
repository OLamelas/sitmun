import {ComponentFixture, TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {NoopAnimationsModule} from '@angular/platform-browser/animations';
import {provideTranslateService} from '@ngx-translate/core';
import {WfsPermissionRow} from '@app/domain/task/models/wfs-attribute-policy';
import {WfsQueryBinding, WfsQueryTask} from '@app/domain/task/models/wfs-field-queries';
import {WfsQueryDialogComponent} from './wfs-query-dialog.component';

const row = (identity: string, editable = true): WfsPermissionRow => {
  const separator = identity.indexOf('}');
  return {name: identity.slice(separator + 1), namespace: identity.slice(1, separator),
    identity, visible: true, editable, generated: false};
};
const task: WfsQueryTask = {id: 5, name: 'Cens', scope: 'API',
  parameters: [{name: 'q', required: true, dataType: 'string'}]};
const draft: WfsQueryBinding = {id: 'binding-1', queryTaskId: 5, inputs: [{parameter: 'q', fromSearch: true}],
  trigger: {mode: 'manual'}, result: {mode: 'select', itemsPath: 'result', labelPath: 'name', targets: [
    {targetField: '{urn:a}name', valuePath: 'name'}
  ]}};

describe('WFS query behaviour dialog', () => {
  function create(data: unknown): {fixture: ComponentFixture<WfsQueryDialogComponent>, close: jest.Mock} {
    const close = jest.fn();
    TestBed.configureTestingModule({
      imports: [WfsQueryDialogComponent, MatDialogModule, NoopAnimationsModule],
      providers: [provideTranslateService(), {provide: MAT_DIALOG_DATA, useValue: data},
        {provide: MatDialogRef, useValue: {close}}]
    });
    const fixture = TestBed.createComponent(WfsQueryDialogComponent);
    fixture.detectChanges();
    return {fixture, close};
  }

  const bindingData = (binding = draft) => ({
    kind: 'binding', binding, others: [],
    fields: [row('{urn:a}name'), row('{urn:a}code')],
    targets: [row('{urn:a}name'), row('{urn:a}code')], tasks: [task], point: false
  });

  it('uses editable destination fields and never offers Show mode', () => {
    const {fixture} = create(bindingData());
    expect(fixture.nativeElement.textContent).not.toContain('wfsQuery.show');
    expect(fixture.debugElement.queryAll(By.css('app-wfs-query-source-editor mat-select'))).toHaveLength(2);
  });

  it('keeps edits local until apply and validates all configured destinations', () => {
    const {fixture, close} = create(bindingData({...draft, result: {...draft.result, targets: []}}));
    const component = fixture.componentInstance;
    expect(component.issue()).toBe('invalidResult');
    component.binding!.result.targets.push({targetField: '{urn:a}code', valuePath: 'code'});
    expect(component.issue()).toBeUndefined();
    component.save();
    expect(close).toHaveBeenCalledWith({binding: expect.objectContaining({id: 'binding-1',
      result: expect.objectContaining({targets: [{targetField: '{urn:a}code', valuePath: 'code'}]})})});
  });

  it('requires one destination per editable field and rejects duplicates', () => {
    const binding = {...draft, result: {...draft.result, targets: [
      {targetField: '{urn:a}code', valuePath: 'code'}, {targetField: '{urn:a}code', valuePath: 'label'}
    ]}};
    const {fixture} = create(bindingData(binding));
    expect(fixture.componentInstance.issue()).toBe('invalidResult');
  });

  it('cancel closes without returning a binding update', () => {
    const {fixture, close} = create(bindingData());
    fixture.nativeElement.querySelector('button[mat-dialog-close]').click();
    expect(close).not.toHaveBeenCalledWith(expect.objectContaining({binding: expect.anything()}));
  });

  const source = () => ({label: '', queryTaskId: 0, inputs: [], itemsPath: '', keyPath: '', columns: [{label: '', path: ''}]});
  it('keeps comparison-panel configuration separate from query bindings', () => {
    const panel = {title: 'Compare', left: source(), right: source()};
    const {fixture} = create({kind: 'panel', panel, fields: [row('{urn:a}name')],
      targets: [row('{urn:a}name')], tasks: [task], point: false, writeTasks: []});
    expect(fixture.componentInstance.binding).toBeUndefined();
    expect(fixture.componentInstance.panel?.title).toBe('Compare');
    expect(fixture.nativeElement.textContent).toContain('wfsQuery.panel');
  });
});
