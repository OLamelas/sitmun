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
  return {
    name: identity.slice(separator + 1), namespace: identity.slice(1, separator),
    identity, visible: true, editable, generated: false, serviceGenerated: false
  };
};

const task: WfsQueryTask = {id: 5, name: 'Cens', scope: 'API', parameters: [{name: 'q', required: true, dataType: 'string'}]};
const draft: WfsQueryBinding = {field: '{urn:a}name', queryTaskId: 5, inputs: [],
  trigger: {mode: 'manual'}, result: {mode: 'show', itemsPath: ''}};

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

  const bindingData = (binding = draft, lockTask = true) => ({
    kind: 'binding', row: row('{urn:a}name'), binding, lockTask, others: [],
    fields: [row('{urn:a}name'), row('{urn:a}code')], tasks: [task], point: false
  });

  it('keeps the picker-chosen task fixed and editable nowhere else in the form', () => {
    const {fixture} = create(bindingData());
    const editor = fixture.debugElement.query(By.css('app-wfs-query-source-editor'));
    expect(editor.queryAll(By.css('mat-select'))).toHaveLength(1); // only the parameter mapping
    expect(editor.query(By.css('input[readonly]'))?.nativeElement.value).toContain('Cens (API)');
    expect(editor.componentInstance.fixedTask).toEqual(task);
  });

  it('applies a fully mapped configuration for the pending assignment', () => {
    const {fixture, close} = create(bindingData());
    const component = fixture.componentInstance;
    expect(component.issue()).toBe('invalidInputs'); // required parameter unmapped
    component.save();
    expect(close).not.toHaveBeenCalled(); // applying an invalid configuration is refused
    const select = fixture.nativeElement.querySelector('app-wfs-query-source-editor mat-select') as HTMLElement;
    select.click();
    fixture.detectChanges();
    const option = Array.from(document.querySelectorAll<HTMLElement>('.mat-mdc-option'))
      .find((item) => item.textContent?.includes('name (urn:a)'))!;
    option.click();
    const displayPaths = fixture.nativeElement.querySelector('input[placeholder="codi, adreca.nom"]') as HTMLInputElement;
    displayPaths.value = 'codi';
    displayPaths.dispatchEvent(new Event('input', {bubbles: true}));
    fixture.detectChanges();
    expect(component.issue()).toBeUndefined();
    // `nativeElement` is untyped, so the element type has to be stated for Array.from.
    const apply = Array.from((fixture.nativeElement as HTMLElement)
      .querySelectorAll<HTMLButtonElement>('mat-dialog-actions button')).pop()!;
    expect(apply.disabled).toBe(false);
    apply.click();
    expect(close).toHaveBeenCalledWith(expect.objectContaining({
      binding: {...draft, inputs: [{parameter: 'q', fromField: '{urn:a}name'}],
        result: {mode: 'show', itemsPath: '', displayPaths: ['codi']}}
    }));
  });

  it('allows SQL Fill only as a root-list query with a target and value path', () => {
    const sqlTask: WfsQueryTask = {...task, scope: 'SQL'};
    const binding: WfsQueryBinding = {
      field: '{urn:a}name', queryTaskId: sqlTask.id,
      inputs: [{parameter: 'q', fromField: '{urn:a}code'}],
      trigger: {mode: 'manual'},
      result: {mode: 'fill', itemsPath: '', valuePath: 'codi', targetField: '{urn:a}name'}
    };
    const {fixture} = create({...bindingData(binding), tasks: [sqlTask]});
    expect(fixture.componentInstance.issue()).toBeUndefined();
    expect(fixture.nativeElement.textContent).toContain('wfsQuery.uniqueSqlRow');
  });

  it.each([
    ['debounce', 'invalidTrigger'],
    ['onDependencyChange', 'invalidTrigger']
  ] as const)('keeps trigger validations working for mode %s', (mode, issue) => {
    const {fixture} = create(bindingData());
    const component = fixture.componentInstance;
    const editor = fixture.debugElement.query(By.css('app-wfs-query-source-editor')).componentInstance;
    editor.setInput('q', '{urn:a}name');
    component.displayPaths = 'codi';
    component.setTrigger(component.binding!, mode);
    expect(component.issue()).toBe(issue);
    component.setTrigger(component.binding!, 'manual');
    expect(component.issue()).toBeUndefined();
  });

  it('offers the stop-typing trigger only while an input uses search text', () => {
    const binding = {...draft, inputs: [{parameter: 'q', fromField: '{urn:a}code'}]};
    const {fixture} = create(bindingData(binding));
    const component = fixture.componentInstance;
    expect(component.triggers).not.toContain('debounce');
    const editor = fixture.debugElement.query(By.css('app-wfs-query-source-editor')).componentInstance;
    editor.setInput('q', 'search');
    fixture.detectChanges();
    expect(component.triggers).toContain('debounce');
  });

  it('lets the same dialog change tasks, retains only compatible mappings and downgrades unsupported Fill', () => {
    const binding: WfsQueryBinding = {...draft, inputs: [{parameter: 'q', fromSearch: true}],
      trigger: {mode: 'debounce', minLength: 3, delayMs: 400},
      result: {mode: 'fill', itemsPath: '', valuePath: 'code', targetField: '{urn:a}name'}};
    const tasks: WfsQueryTask[] = [task,
      {id: 6, name: 'Cens2', scope: 'API', parameters: [{name: 'q', required: true, dataType: 'string'}]},
      {id: 7, name: 'Cens3', scope: 'unsupported' as unknown as WfsQueryTask['scope'],
        parameters: [{name: 'q', required: true, dataType: 'integer'}]}];
    const {fixture} = create({...bindingData(binding, false), tasks});
    const component = fixture.componentInstance;
    const editor = fixture.debugElement.query(By.css('app-wfs-query-source-editor')).componentInstance;
    editor.setTask(6);
    component.sourceChanged(component.binding!);
    expect(component.binding?.inputs).toEqual([{parameter: 'q', fromSearch: true}]);
    expect(component.binding?.trigger.mode).toBe('debounce');
    editor.setInput('q', 'search');
    component.sourceChanged(component.binding!);
    editor.setInput('q', '{urn:a}code');
    component.sourceChanged(component.binding!);
    expect(component.binding?.trigger.mode).toBe('manual');
    expect(component.triggers).not.toContain('debounce');
    expect(component.notice).toBe('debounceManual');
    editor.setTask(7);
    component.sourceChanged(component.binding!);
    expect(component.binding?.inputs).toEqual([]);
    expect(component.binding?.result.mode).toBe('show');
    expect(component.notice).toBe('fillChanged');
  });

  it('rejects a second writer to the same destination field', () => {
    const select: WfsQueryBinding = {...draft,
      inputs: [{parameter: 'q', fromField: '{urn:a}code'}],
      result: {mode: 'select', itemsPath: '', valuePath: 'codi', labelPath: 'nom', targetField: '{urn:a}code'}};
    const other: WfsQueryBinding = {...select, field: '{urn:a}name',
      inputs: [{parameter: 'q', fromField: '{urn:a}name'}]};
    const {fixture} = create({...bindingData(select), others: [other]});
    expect(fixture.componentInstance.issue()).toBe('conflict');
  });

  const source = () => ({label: '', queryTaskId: 0, inputs: [], itemsPath: '', keyPath: '', columns: [{label: '', path: ''}]});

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
    expect(create(bindingData()).fixture.nativeElement.textContent).not.toContain('wfsQuery.remove');
  });

  it('offers removal for an existing comparison panel', () => {
    const panel = {title: 'Comparison', left: source(), right: source()};
    expect(create({kind: 'panel', panel, fields: [], tasks: [], point: false, writeTasks: []})
      .fixture.nativeElement.textContent).toContain('wfsQuery.remove');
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
});
