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
});
