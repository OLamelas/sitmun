import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MAT_DIALOG_DATA, MatDialogModule, MatDialogRef} from '@angular/material/dialog';
import {By} from '@angular/platform-browser';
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

  it('locks a query task chosen through a pending assignment', () => {
    const {fixture} = create({...bindingData(), lockTask: true});
    const component = fixture.componentInstance;
    expect(component.lockTask).toBe(true);
    expect(component.fixedTask(component.binding!)).toBe(task);
    expect(fixture.debugElement.query(By.css('app-wfs-query-source-editor input[readonly]'))).not.toBeNull();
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

  it('applies the housing insert with a composite reference and fields outside the displayed columns', () => {
    const ref = '{rc.pc1}{rc.pc2}{rc.car}{rc.cc1}{rc.cc2}';
    const panel = {title: 'Habitatges', left: {...source(), label: 'Cadastre', queryTaskId: 5,
      itemsPath: 'lrcdnp.rcdnp', keyPath: ref, columns: [{label: 'RC', path: ref}]},
    right: {...source(), label: 'BDD', queryTaskId: 6, keyPath: 'ref_cat',
      columns: [{label: 'RC', path: 'ref_cat'}]},
    actions: [{label: 'Insereix', taskId: 7, source: 'left', maxItems: 50, parameters: {RC: ref, TP: 'debi.luso', SF: 'debi.sfc'}}]};
    const tasks = [{...task, parameters: []}, {...task, id: 6, scope: 'SQL', parameters: []}];
    const writeTasks = [{id: 7, name: 'Insert viviendas', parameters: ['RC', 'TP', 'SF'].map((name) =>
      ({name, dataType: name === 'SF' ? 'integer' : 'string', required: true}))}];
    const pending = {...panel, actions: [{...panel.actions[0], parameters: {RC: ref}}]};
    const {fixture, close} = create({kind: 'panel', panel: pending, fields: [], tasks, point: false, writeTasks});
    const host: HTMLElement = fixture.nativeElement;
    const paths = host.querySelectorAll<HTMLInputElement>('app-wfs-query-action-editor input[role="combobox"]');
    const apply = host.querySelector<HTMLButtonElement>('mat-dialog-actions button:last-child')!;

    expect(apply.disabled).toBe(true);
    for (const [index, path] of ['debi.luso', 'debi.sfc'].entries()) {
      paths[index + 1].value = path;
      paths[index + 1].dispatchEvent(new Event('input', {bubbles: true}));
    }
    fixture.detectChanges();
    expect(fixture.componentInstance.issue()).toBeUndefined();
    expect(apply.disabled).toBe(false);
    apply.click();
    expect(close).toHaveBeenCalledWith({panel: {...panel, trigger: {mode: 'manual'}}});
  });

  it('requires both comparison sources before applying the panel', () => {
    const {fixture} = create({kind: 'panel', fields: [row('{urn:a}name')], tasks: [task], point: false, writeTasks: []});
    const component = fixture.componentInstance;
    expect(component.issue()).toBe('invalidPanel');
    expect(fixture.nativeElement.querySelector('mat-dialog-actions [disabled]')).not.toBeNull(); // apply disabled
    expect(fixture.debugElement.queryAll(By.css('app-wfs-query-source-editor mat-select'))).toHaveLength(2); // sources selectable
  });

  it('never offers removal for row bindings', () => {
    const buttons: NodeListOf<HTMLButtonElement> = create(bindingData()).fixture.nativeElement
      .querySelectorAll('mat-dialog-actions button');
    expect(Array.from(buttons).map((button) => button.textContent)).not.toContain('wfsQuery.remove');
  });

  it('offers removal for an existing comparison panel', () => {
    const panel = {title: 'Comparison', left: source(), right: source()};
    const buttons: NodeListOf<HTMLButtonElement> = create({kind: 'panel', panel, fields: [], tasks: [], point: false,
      writeTasks: []}).fixture.nativeElement.querySelectorAll('mat-dialog-actions button');
    expect(Array.from(buttons).map((button) => button.textContent)).toContain('wfsQuery.remove');
  });

  it('requires a watched field for an automatic panel trigger', () => {
    const validSource = () => ({label: 'Source', queryTaskId: 5,
      inputs: [{parameter: 'q', fromField: '{urn:a}code'}], itemsPath: 'items', keyPath: 'id',
      columns: [{label: 'ID', path: 'id'}]});
    const panel = {title: 'Subdivisions', trigger: {mode: 'onDependencyChange' as const, watchFields: [] as string[]},
      left: validSource(), right: validSource()};
    const {fixture} = create({kind: 'panel', panel, others: [],
      fields: [row('{urn:a}name'), row('{urn:a}code')], tasks: [task], point: false, writeTasks: []});
    const component = fixture.componentInstance;
    expect(component.issue()).toBe('invalidTrigger');
    component.watchPanelField(component.panel!, '{urn:a}code', true);
    expect(component.issue()).toBeUndefined();
  });

  it('fills the panel label and watched inputs from the chosen task and its mappings', () => {
    const panel = {title: '', left: source(), right: source()};
    const {fixture} = create({kind: 'panel', panel, fields: [row('{urn:a}name'), row('{urn:a}code')],
      tasks: [task], point: false, writeTasks: []});
    const component = fixture.componentInstance;
    const editors = fixture.debugElement.queryAll(By.css('app-wfs-query-source-editor'))
      .map((editor) => editor.componentInstance);
    editors[0].setTask(5);
    editors[1].setTask(5);
    fixture.detectChanges();
    expect(component.panel?.left.label).toBe('Cens');
    expect(component.panel?.title).toBe('Cens / Cens');
    component.setPanelTrigger(component.panel!, 'onDependencyChange');
    expect(component.panel?.trigger?.watchFields).toEqual([]);
    editors[0].setInput('q', '{urn:a}code');
    fixture.detectChanges();
    expect(component.panel?.trigger?.watchFields).toEqual(['{urn:a}code']);
  });

  it('derives the panel key and column label from the first column path', () => {
    const panel = {title: '', left: source(), right: source()};
    const {fixture} = create({kind: 'panel', panel, fields: [], tasks: [task], point: false, writeTasks: []});
    const component = fixture.componentInstance;
    component.setColumnPath(component.panel!.left, component.panel!.left.columns[0], 'adreca.nom');
    expect(component.panel!.left.columns[0].label).toBe('nom');
    expect(component.panel!.left.keyPath).toBe('adreca.nom');
    component.setKeyPath(component.panel!.right, 'id');
    expect(component.panel!.right.columns[0].path).toBe('id');
    expect(component.panel!.right.columns[0].label).toBe('id');
  });

  it('rejects slash-separated source paths and accepts dot and composite keys', () => {
    const validSource = () => ({label: 'Source', queryTaskId: 5, inputs: [], itemsPath: 'items',
      keyPath: 'rcdnp/rc', columns: [{label: 'ID', path: 'id'}]});
    const panel = {title: 'Comparison', left: validSource(), right: validSource()};
    const simpleTask = {...task, parameters: []};
    const {fixture} = create({kind: 'panel', panel, others: [], fields: [], tasks: [simpleTask], point: false, writeTasks: []});
    const component = fixture.componentInstance;
    expect(component.issue()).toBe('invalidPanel');
    component.panel!.left.keyPath = 'rcdnp.rc';
    component.panel!.right.keyPath = 'rcdnp.rc';
    expect(component.issue()).toBeUndefined();
    component.panel!.left.keyPath = '{rc.pc1}{rc.pc2}{rc.car}';
    expect(component.issue()).toBeUndefined();
    component.panel!.left.keyPath = '{rc.pc1';
    expect(component.issue()).toBe('invalidPanel');
  });

  it('shows the comparison trigger before the source configuration', () => {
    const {fixture} = create({kind: 'panel', fields: [], tasks: [task], point: false, writeTasks: []});
    const labels = fixture.debugElement.queryAll(By.css('mat-label'))
      .map((label) => label.nativeElement.textContent.trim());
    expect(labels.indexOf('wfsQuery.panelTrigger')).toBeGreaterThanOrEqual(0);
    expect(labels.indexOf('wfsQuery.panelTrigger')).toBeLessThan(labels.indexOf('wfsQuery.task'));
  });

  it('rejects two actions using the same write task inside one panel with a specific conflict', () => {
    const validSource = {label: 'Source', queryTaskId: 5, inputs: [], itemsPath: 'items', keyPath: 'id',
      columns: [{label: 'ID', path: 'id'}]};
    const writeTask = {id: 7, name: 'Write', parameters: [{name: 'ref', required: true, dataType: 'string'}]};
    const action = {label: 'Apply', taskId: 7, source: 'left' as const, maxItems: 1, parameters: {ref: 'id'}};
    const panel = {title: 'Compare', left: validSource, right: validSource, actions: [action, {...action}]};
    const {fixture} = create({kind: 'panel', panel, others: [], fields: [row('{urn:a}name')],
      tasks: [{...task, parameters: []}], point: false, writeTasks: [writeTask]});
    const component = fixture.componentInstance;
    expect(component.issue()).toBe('invalidAction');
    expect(component.actionConflict).toEqual({taskId: 7, panelTitle: 'Compare'});
    const apply = fixture.nativeElement.querySelector('mat-dialog-actions button:last-child') as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
  });

  it('reports the conflicting sibling panel, including a converted legacy panel', () => {
    const validSource = {label: 'Source', queryTaskId: 5, inputs: [], itemsPath: 'items', keyPath: 'id',
      columns: [{label: 'ID', path: 'id'}]};
    const writeTask = {id: 7, name: 'Write', parameters: [{name: 'ref', required: true, dataType: 'string'}]};
    const action = {label: 'Apply', taskId: 7, source: 'left' as const, maxItems: 1, parameters: {ref: 'id'}};
    const sibling = {title: 'Legacy panel', left: validSource, right: validSource, actions: [action]};
    const panel = {title: 'Compare', left: validSource, right: validSource, actions: [{...action}]};
    const {fixture} = create({kind: 'panel', panel, others: [sibling], fields: [row('{urn:a}name')],
      tasks: [{...task, parameters: []}], point: false, writeTasks: [writeTask]});
    const component = fixture.componentInstance;
    expect(component.issue()).toBe('invalidAction');
    expect(component.actionConflict).toEqual({taskId: 7, panelTitle: 'Legacy panel'});
  });
});
