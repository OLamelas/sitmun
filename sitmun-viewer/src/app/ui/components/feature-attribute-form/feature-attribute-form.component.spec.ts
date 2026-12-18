import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { FeatureAttributeFormComponent } from './feature-attribute-form.component';
import { AttributeFormField } from '../../../utils/feature-attribute-draft';

const translations = Object.fromEntries(['ca', 'en'].map((language) => [
  language,
  JSON.parse(readFileSync(join(process.cwd(), `src/assets/i18n/${language}.json`), 'utf8'))
])) as Record<'ca' | 'en', Record<string, unknown>>;

function field(overrides: Partial<AttributeFormField> = {}): AttributeFormField {
  return { name: 'label', value: 'old', present: true, editable: true, reasons: [], schema: {
    name: 'label', namespace: '', type: 'string', minOccurs: '1', maxOccurs: '1',
    nillable: false, defaultValue: null, fixedValue: null, facets: [], reasons: []
  }, ...overrides };
}

describe('FeatureAttributeFormComponent', () => {
  let fixture: ComponentFixture<FeatureAttributeFormComponent>;
  let component: FeatureAttributeFormComponent;
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [FeatureAttributeFormComponent],
      providers: [provideTranslateService(), provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents();
    fixture = TestBed.createComponent(FeatureAttributeFormComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('state', 'ready');
    fixture.componentRef.setInput('fields', [field()]);
    fixture.detectChanges();
  });
  afterEach(() => fixture.destroy());

  it('keeps a detached draft, and returning to the normalized base clears dirty', () => {
    const emit = jest.spyOn(component.dirtyChanged, 'emit');
    component.rows[0].group.controls.text.setValue('changed');
    expect(component.fields[0].value).toBe('old');
    expect(emit).toHaveBeenLastCalledWith(true);
    component.rows[0].group.controls.text.setValue('old');
    expect(component.dirty).toBe(false);
  });

  it('clears the value when setting null and keeps typing available to clear null', () => {
    const nullable = field();
    nullable.schema = {...nullable.schema!, nillable: true};
    fixture.componentRef.setInput('fields', [nullable]);
    fixture.detectChanges();
    const text: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea.attribute-value');
    text.value = 'draft';
    text.dispatchEvent(new Event('input'));
    const setNull: HTMLButtonElement = fixture.nativeElement.querySelector('.attribute-set-null');
    setNull.click();
    fixture.detectChanges();
    expect(component.rows[0].group.controls.presence.value).toBe('null');
    expect(component.rows[0].group.controls.text.value).toBe('');
    expect(setNull.getAttribute('aria-pressed')).toBe('true');
    const value: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea.attribute-value');
    expect(value.disabled).toBe(false);
    value.value = 'replacement';
    value.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(component.rows[0].group.controls.text.value).toBe('replacement');
    expect(component.rows[0].group.controls.presence.value).toBe('value');
    expect(fixture.nativeElement.querySelector('.attribute-presence')).toBeNull();
  });

  it.each(['A', ''])('does not offer null for a nillable fixed value %j', (fixedValue) => {
    const fixed = field({value: fixedValue});
    fixed.schema = {...fixed.schema!, nillable: true, fixedValue};
    fixture.componentRef.setInput('fields', [fixed]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.attribute-set-null')).toBeNull();
  });

  it('allows an absent nullable field to be set to null', () => {
    const absent = field({value: undefined, present: false});
    absent.schema = {...absent.schema!, nillable: true};
    fixture.componentRef.setInput('fields', [absent]);
    fixture.detectChanges();
    const setNull: HTMLButtonElement = fixture.nativeElement.querySelector('.attribute-set-null');
    setNull.click();
    expect(component.rows[0].group.controls.presence.value).toBe('null');
    expect(component.dirty).toBe(true);
  });

  it('shows omitted GML values as unknown without selecting null, and hides the warning when edited', () => {
    const unknown = field({value: undefined, present: false, readUnknown: true});
    unknown.schema = {...unknown.schema!, minOccurs: '0', nillable: true};
    fixture.componentRef.setInput('fields', [unknown]);
    fixture.detectChanges();
    const setNull: HTMLButtonElement = fixture.nativeElement.querySelector('.attribute-set-null');
    expect(fixture.nativeElement.querySelector('.attribute-read-unknown[role=status]').textContent)
      .toContain('featureAttribute.nullReadUnknown');
    setNull.click();
    fixture.detectChanges();
    expect(component.rows[0].group.controls.presence.value).toBe('null');
    expect(fixture.nativeElement.querySelector('.attribute-read-unknown[role=status]')).toBeNull();
    component.rows[0].group.controls.text.setValue('repaired');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.attribute-read-unknown[role=status]')).toBeNull();
    expect(component.dirty).toBe(true);
  });

  it('enables Apply and emits a valid draft without a global write gate', () => {
    const apply = jest.spyOn(component.apply, 'emit');
    component.rows[0].group.controls.text.setValue('new');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button[type="submit"]').disabled).toBe(false);
    component.submit(new Event('submit'));
    expect(apply).toHaveBeenCalledWith(new Map([['label', { presence: 'value', text: 'new' }]]));
  });

  it('requires a new portal selection and preserves its text code in the applied draft', () => {
    const makeField = (name: string, value: string) => {
      const original = field();
      return {...original, name, value, verified: true, schema: {...original.schema!, name}};
    };
    fixture.componentRef.setInput('fields', [makeField('street', 'C1'), makeField('portal', '0010')]);
    fixture.componentRef.setInput('fieldQueries', {
      config: {version: 2, cartographyId: 1, featureType: '{urn:test}addresses', bindings: [{
        id: 'portal-query', queryTaskId: 72, inputs: [{parameter: 'street', fromField: '{}street'}], trigger: {
          mode: 'onDependencyChange', watchFields: ['{}street']
        }, result: {mode: 'select', itemsPath: '', labelPath: 'label', targets: [{targetField: '{}portal', valuePath: 'id'}]}
      }]},
      tasks: [{id: 'task/72', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/72'}]
    });
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/proxy/1/2/WFS-SQL/72?street=C1').flush([{id: '0010', label: '10'}]);
    expect(component.dirty).toBe(false);
    component.rows[0].group.controls.text.setValue('A+B');
    http.expectOne('/proxy/1/2/WFS-SQL/72?street=A%2BB').flush([{id: '0012', label: '12 bis'}]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button[type=submit]').disabled).toBe(true);
    const targetRow = fixture.nativeElement.querySelectorAll('.attribute-field')[1] as HTMLElement;
    const select = targetRow.querySelector<HTMLSelectElement>('select.attribute-value')!;
    select.value = '0';
    select.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.rows[1].group.controls.text.value).toBe('0012');
    const apply = jest.spyOn(component.apply, 'emit');
    fixture.nativeElement.querySelector('button[type=submit]').click();
    expect(apply).toHaveBeenCalledWith(new Map([
      ['street', {presence: 'value', text: 'A+B'}],
      ['portal', {presence: 'value', text: '0012'}]
    ]));
    http.verify();
  });

  it.each(['ca', 'en'] as const)('shows one translated map-selection instruction in %s', (language) => {
    const makeField = (name: string, value: string) => {
      const original = field();
      return {...original, name, value, verified: true, schema: {...original.schema!, name}};
    };
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation(language, translations[language] as Parameters<TranslateService['setTranslation']>[1]);
    translate.use(language);
    fixture.componentRef.setInput('fields', [
      makeField('street', 'C1'), makeField('portal', '0010'), makeField('district', 'D1')
    ]);
    fixture.componentRef.setInput('map', {getCRS: () => 'EPSG:4326'});
    fixture.componentRef.setInput('fieldQueries', {
      config: {version: 2, cartographyId: 1, featureType: '{urn:test}addresses', bindings: [{
        id: 'map-query', queryTaskId: 72, inputs: [{parameter: 'street', fromField: '{}street'}],
        trigger: {mode: 'manual'},
        result: {mode: 'map', itemsPath: '', geometryPath: 'geometry', targets: [
          {targetField: '{}portal', valuePath: 'id'},
          {targetField: '{}district', valuePath: 'district'}
        ]}
      }]},
      tasks: [{id: 'task/72', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/72'}]
    });
    const cancelMapPick = jest.spyOn(component.cancelMapPick, 'emit');
    fixture.detectChanges();

    fixture.nativeElement.querySelector('.attribute-query button').click();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/proxy/1/2/WFS-SQL/72?street=C1').flush([{
      id: '0012', district: 'D2', geometry: {type: 'Point', coordinates: [2, 41]}
    }]);
    fixture.detectChanges();

    const statusElements = fixture.nativeElement.querySelectorAll('.attribute-query [role="status"]') as NodeListOf<HTMLElement>;
    const statuses = Array.from(statusElements)
      .map((status) => status.textContent.trim());
    expect(statuses).toEqual([translations[language]['wfsQuery.mapPickActive']]);
    expect(fixture.nativeElement.textContent).not.toContain('wfsQuery.selecting');
    const cancelButton: HTMLButtonElement = fixture.nativeElement.querySelector(
      '.attribute-query button:not([disabled])'
    );
    expect(cancelButton.textContent.trim()).toBe(translations[language]['wfsQuery.cancelMapPick']);
    cancelButton.click();
    expect(cancelMapPick).toHaveBeenCalledWith('map-query');
    http.verify();
  });

  it('uses the destination field as a results dropdown and immediately replaces its preserved value', () => {
    const makeField = (name: string, value: string) => {
      const original = field();
      return {...original, name, value, verified: true, schema: {...original.schema!, name}};
    };
    fixture.componentRef.setInput('fields', [makeField('street', 'C1'), makeField('portal', '0010')]);
    fixture.componentRef.setInput('fieldQueries', {
      config: {version: 2, cartographyId: 1, featureType: '{urn:test}addresses', bindings: [{
        id: 'portal-query', queryTaskId: 72, inputs: [{parameter: 'street', fromField: '{}street'}],
        trigger: {mode: 'manual'},
        result: {mode: 'select', itemsPath: '', labelPath: 'label', targets: [{targetField: '{}portal', valuePath: 'id'}]}
      }]},
      tasks: [{id: 'task/72', name: 'Consulta de portals', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/72'}]
    });
    fixture.detectChanges();
    const sourceRow = fixture.nativeElement.querySelectorAll('.attribute-field')[1];
    expect(sourceRow.querySelector('.attribute-query button').getAttribute('title')).toBe('Consulta de portals');
    sourceRow.querySelector('.attribute-query button').click();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/proxy/1/2/WFS-SQL/72?street=C1').flush([
      {id: '0010', label: '10'}, {id: '0012', label: '12'}
    ]);
    fixture.detectChanges();
    const rows = fixture.nativeElement.querySelectorAll('.attribute-field');
    const targetRow = rows[1] as HTMLElement;
    const dropdown = targetRow.querySelector<HTMLSelectElement>('select.attribute-value')!;
    expect(dropdown).not.toBeNull();
    expect(dropdown.value).toBe('-1');
    expect(dropdown.options[0].textContent).toContain('0010');
    expect(dropdown.options[0].disabled).toBe(true);
    expect(dropdown.disabled).toBe(false);
    dropdown.value = '1';
    dropdown.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    expect(component.rows[1].group.controls.text.value).toBe('0012');
    expect(targetRow.textContent).not.toContain('wfsQuery.replace');
    http.verify();
  });

  it('preserves and locks the destination value before results and after a query error', () => {
    const makeField = (name: string, value: string) => {
      const original = field();
      return {...original, name, value, verified: true, schema: {...original.schema!, name}};
    };
    fixture.componentRef.setInput('fields', [makeField('street', 'C1'), makeField('portal', '0010')]);
    fixture.componentRef.setInput('fieldQueries', {
      config: {version: 2, cartographyId: 1, featureType: '{urn:test}addresses', bindings: [{
        id: 'portal-query', queryTaskId: 72, inputs: [{parameter: 'street', fromField: '{}street'}],
        trigger: {mode: 'manual'},
        result: {mode: 'select', itemsPath: '', labelPath: 'label', targets: [{targetField: '{}portal', valuePath: 'id'}]}
      }]},
      tasks: [{id: 'task/72', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/72'}]
    });
    fixture.detectChanges();
    const targetRow = fixture.nativeElement.querySelectorAll('.attribute-field')[1] as HTMLElement;
    expect(targetRow.querySelector('.attribute-query button')?.getAttribute('title')).toBe('task/72');
    const dropdown = targetRow.querySelector<HTMLSelectElement>('select.attribute-value')!;
    expect(dropdown.disabled).toBe(true);
    expect(dropdown.options[0].textContent).toContain('0010');
    expect(component.rows[1].group.controls.text.value).toBe('0010');
    fixture.nativeElement.querySelectorAll('.attribute-field')[1].querySelector('.attribute-query button').click();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/proxy/1/2/WFS-SQL/72?street=C1').flush({}, {status: 500, statusText: 'Unavailable'});
    fixture.detectChanges();
    expect(dropdown.disabled).toBe(true);
    expect(dropdown.options[0].textContent).toContain('0010');
    expect(component.rows[1].group.controls.text.value).toBe('0010');
    http.verify();
  });

  it('uses field labels in fill confirmation values for any namespace', () => {
    const makeField = (name: string, namespace: string) => {
      const original = field({name, verified: true});
      return {...original, schema: {...original.schema!, name, namespace}};
    };
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ca', {wfsQuery: {replace: '{{field}}: {{value}}'}});
    translate.use('ca');
    fixture.componentRef.setInput('fields', [
      makeField('employees', 'http://menorca'), makeField('name', 'urn:other')
    ]);
    fixture.componentRef.setInput('fieldQueries', {
      config: {version: 2, cartographyId: 1, featureType: '{urn:test}addresses', bindings: [{
        id: 'fill-query', queryTaskId: 72, inputs: [], trigger: {mode: 'manual'},
        result: {mode: 'fill', itemsPath: '', targets: [
          {targetField: '{http://menorca}employees', valuePath: 'employees'},
          {targetField: '{urn:other}name', valuePath: 'name'}
        ]}
      }]},
      tasks: [{id: 'task/72', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/72'}]
    });
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.attribute-query button').click();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/proxy/1/2/WFS-SQL/72').flush([{employees: '1', name: 'A'}]);
    fixture.detectChanges();
    const text = fixture.nativeElement.querySelector('.attribute-query p[role=status]').textContent;
    expect(text).toContain('employees, name: employees: 1, name: A');
    expect(text).not.toContain('http://menorca');
    expect(text).not.toContain('urn:other');
    http.verify();
  });

  it('never renders a manual Consult button for debounce queries, including error states', () => {
    const searchable = field({name: 'street'});
    searchable.schema = {...searchable.schema!, name: 'street'};
    searchable.verified = true;
    fixture.componentRef.setInput('fields', [searchable]);
    fixture.componentRef.setInput('fieldQueries', {
      config: {version: 2, cartographyId: 1, featureType: '{urn:test}addresses', bindings: [{
        id: 'street-search', queryTaskId: 72, inputs: [{parameter: 'q', fromSearch: true}],
        trigger: {mode: 'debounce', minLength: 3, delayMs: 400},
        result: {mode: 'select', itemsPath: '', labelPath: 'label', targets: [{targetField: '{}street', valuePath: 'id'}]}
      }]},
      tasks: [{id: 'task/72', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/72'}]
    });
    fixture.detectChanges();
    const query = component.fieldQuery(component.rows[0])!;
    for (const status of ['waiting', 'loading', 'empty', 'error', 'invalidResponse'] as const) {
      query.status = status;
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.attribute-query button')).toBeNull();
    }
  });

  it('renders every configured comparison panel', () => {
    const source = (label: string, queryTaskId: number) => ({label, queryTaskId, inputs: [], itemsPath: '',
      keyPath: 'id', columns: [{label: 'ID', path: 'id'}]});
    fixture.componentRef.setInput('fieldQueries', {
      config: {version: 1, cartographyId: 1, featureType: '{urn:test}addresses', bindings: [], panels: [
        {title: 'First', left: source('A', 1), right: source('B', 2)},
        {title: 'Second', left: source('C', 3), right: source('D', 4)}]},
      tasks: []
    });
    fixture.detectChanges();
    const sections = fixture.nativeElement.querySelectorAll('app-wfs-query-comparison section');
    expect(sections).toHaveLength(2);
    expect(component.panels.map((panel) => panel.title)).toEqual(['First', 'Second']);
  });

  it('propagates comparison trigger changes from fields and ignores unobserved inputs until refresh', () => {
    const makeField = (name: string, value: string) => {
      const original = field();
      return {...original, name, value, verified: true, schema: {...original.schema!, name}};
    };
    const source = (queryTaskId: number, label: string) => ({label, queryTaskId, inputs: [],
      itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]});
    fixture.componentRef.setInput('fields', [makeField('street', 'C1'), makeField('district', 'D1')]);
    fixture.componentRef.setInput('fieldQueries', {
      config: {version: 2, cartographyId: 1, featureType: '{urn:test}addresses', bindings: [], panels: [{
        title: 'Street comparison', trigger: {mode: 'onDependencyChange', watchFields: ['{}street']},
        left: {...source(72, 'API'), inputs: [
          {parameter: 'street', fromField: '{}street'}, {parameter: 'district', fromField: '{}district'}]},
        right: source(73, 'Database')
      }]},
      tasks: [{id: 'task/72', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/72'},
        {id: 'task/73', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/73'}]
    });
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne('/proxy/1/2/WFS-SQL/72?street=C1&district=D1').flush([]);
    http.expectOne('/proxy/1/2/WFS-SQL/73').flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-wfs-query-comparison .stale-warning')).toBeNull();

    component.rows[1].group.controls.text.setValue('D2');
    fixture.detectChanges();
    http.expectNone((request) => request.url.startsWith('/proxy/1/2/WFS-SQL/'));
    expect(fixture.nativeElement.querySelector('app-wfs-query-comparison .stale-warning')).not.toBeNull();
    const refresh = fixture.nativeElement.querySelector(
      'app-wfs-query-comparison .refresh-button') as HTMLButtonElement;
    expect(refresh).not.toBeNull();
    refresh.click();
    http.expectOne('/proxy/1/2/WFS-SQL/72?street=C1&district=D2').flush([]);
    http.expectOne('/proxy/1/2/WFS-SQL/73').flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-wfs-query-comparison .stale-warning')).toBeNull();

    component.rows[0].group.controls.text.setValue('C2');
    fixture.detectChanges();
    http.expectOne('/proxy/1/2/WFS-SQL/72?street=C2&district=D2').flush([]);
    http.expectOne('/proxy/1/2/WFS-SQL/73').flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-wfs-query-comparison .stale-warning')).toBeNull();
    http.verify();
  });

  it('renders enabled, labelled draft controls without mutating the feature', () => {
    const input: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea.attribute-value');
    expect(input.value).toBe('old');
    expect(input.disabled).toBe(false);
    expect(fixture.nativeElement.querySelector(`label[for="${input.id}"]`)).not.toBeNull();
    input.value = 'typed draft';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(component.dirty).toBe(true);
    expect(component.fields[0].value).toBe('old');
    expect(fixture.nativeElement.querySelector('.attribute-actions')).not.toBeNull();
  });

  it('represents multiline text in an editable textarea without mutating the feature value', () => {
    fixture.componentRef.setInput('fields', [field({ value: 'First\nSecond' })]);
    fixture.detectChanges();
    const input: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea.attribute-value');
    expect(input.value).toBe('First\nSecond');
    input.value = 'First\nChanged';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(component.fields[0].value).toBe('First\nSecond');
    expect(component.rows[0].group.controls.text.value).toBe('First\nChanged');
  });

  it('blocks controls and direct submit while the native transaction is running', () => {
    component.rows[0].group.controls.text.setValue('draft');
    fixture.componentRef.setInput('syncing', true);
    fixture.detectChanges();
    const apply = jest.spyOn(component.apply, 'emit');
    component.submit(new Event('submit'));
    expect(apply).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('fieldset').disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('button[type="submit"]').disabled).toBe(true);
    expect(component.rows[0].group.controls.text.value).toBe('draft');
  });

  it('emits typed inputs, not feature mutations, only on Apply', () => {
    fixture.detectChanges();
    const apply = jest.spyOn(component.apply, 'emit');
    component.rows[0].group.controls.text.setValue('new');
    component.submit(new Event('submit'));
    expect(apply).toHaveBeenCalledWith(new Map([['label', { presence: 'value', text: 'new' }]]));
    expect(component.fields[0].value).toBe('old');
  });

  it('preserves values during busy/error updates and resets only after an acknowledged new base', () => {
    component.rows[0].group.controls.text.setValue('draft');
    fixture.componentRef.setInput('busy', true);
    fixture.componentRef.setInput('error', 'registrationFailed');
    fixture.detectChanges();
    expect(component.rows[0].group.controls.text.value).toBe('draft');
    expect(component.dirty).toBe(true);
    fixture.componentRef.setInput('fields', [field({ value: 'draft' })]);
    fixture.detectChanges();
    expect(component.dirty).toBe(false);
  });

  it('validates and focuses the first invalid field without emitting Apply', async () => {
    const definition = field();
    definition.schema = { ...definition.schema!, type: 'int' };
    fixture.componentRef.setInput('fields', [definition]);
    fixture.detectChanges();
    component.rows[0].group.controls.text.setValue('');
    const apply = jest.spyOn(component.apply, 'emit');
    document.body.append(fixture.nativeElement);
    component.submit(new Event('submit'));
    fixture.detectChanges();
    await Promise.resolve();
    expect(apply).not.toHaveBeenCalled();
    expect(component.rows[0].error).toBe('invalidValue');
    expect(document.activeElement).toBe(fixture.nativeElement.querySelector('input'));
    fixture.nativeElement.remove();
  });

  it('renders unsupported HTML values as text and emits Cancel without applying', () => {
    fixture.componentRef.setInput('fields', [field({ editable: false, value: '<img src=x onerror=alert(1)>' })]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    const apply = jest.spyOn(component.apply, 'emit');
    const cancel = jest.spyOn(component.cancel, 'emit');
    fixture.nativeElement.querySelector('button[type="button"]').click();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(apply).not.toHaveBeenCalled();
  });

  it('prepares defaults only in a detached draft, keeping original absence', () => {
    fixture.componentRef.setInput('fields', [field({ value: undefined, present: false,
      initialInput: { presence: 'value', text: 'default' } })]);
    fixture.detectChanges();
    expect(component.rows[0].group.controls.text.value).toBe('default');
    expect(component.fields[0].present).toBe(false);
    expect(component.fields[0].value).toBeUndefined();
    expect(component.dirty).toBe(true);
  });

  it('opens undefined as a clean absence and validates every required absent field before Apply', () => {
    const absent = field({ name: 'menorca:name', value: undefined, present: false });
    fixture.componentRef.setInput('fields', [absent, field({ name: 'category', value: undefined, present: false })]);
    fixture.detectChanges();
    expect(component.dirty).toBe(false);
    expect(component.rows.map((row) => row.group.controls.presence.value)).toEqual(['absent', 'absent']);
    expect(fixture.nativeElement.querySelectorAll('textarea.attribute-value')).toHaveLength(2);
    const apply = jest.spyOn(component.apply, 'emit');
    component.rows[0].group.setValue({ presence: 'value', text: 'new name' });
    component.submit(new Event('submit'));
    expect(component.rows[1].error).toBe('required');
    expect(apply).not.toHaveBeenCalled();
    component.rows[1].group.setValue({ presence: 'value', text: 'food' });
    component.submit(new Event('submit'));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(absent.value).toBeUndefined();
  });

  it('routes unsafe-data recovery through the consent-aware reload action without discarding the draft itself', () => {
    component.rows[0].group.controls.text.setValue('draft');
    fixture.componentRef.setInput('error', 'unsafeData');
    fixture.detectChanges();
    const reload = jest.spyOn(component.reload, 'emit');
    const retry = jest.spyOn(component.retry, 'emit');
    fixture.nativeElement.querySelector('.attribute-notice-error + button').click();
    expect(reload).toHaveBeenCalledTimes(1);
    expect(retry).not.toHaveBeenCalled();
    expect(component.rows[0].group.controls.text.value).toBe('draft');
    expect(component.dirty).toBe(true);
  });

  it('normalizes numeric/boolean enumeration options without turning values into labels', () => {
    const definition = field({ value: 1 });
    definition.schema = { ...definition.schema!, type: 'int', facets: [{ name: 'enumeration', value: '01' }] };
    fixture.componentRef.setInput('fields', [definition]);
    fixture.detectChanges();
    expect(component.options(definition)).toEqual(['1']);
    expect(component.rows[0].group.controls.text.value).toBe('1');
    expect(component.dirty).toBe(false);
  });

  it('keeps lexical integers clean until their XSD value changes', () => {
    const definition = field({ value: '007' });
    definition.schema = { ...definition.schema!, type: 'int' };
    fixture.componentRef.setInput('fields', [definition]);
    fixture.detectChanges();
    expect(component.dirty).toBe(false);
    component.rows[0].group.controls.text.setValue('8');
    expect(component.dirty).toBe(true);
    component.rows[0].group.controls.text.setValue('7');
    expect(component.dirty).toBe(false);
    expect(component.fields[0].value).toBe('007');
  });

  it('selects the canonical boolean option while retaining the original GML lexeme', () => {
    const definition = field({ value: '1' });
    definition.schema = { ...definition.schema!, type: 'boolean' };
    fixture.componentRef.setInput('fields', [definition]);
    fixture.detectChanges();
    expect(component.rows[0].group.controls.text.value).toBe('true');
    expect(component.fields[0].value).toBe('1');
    expect(component.dirty).toBe(false);
  });

  it('focuses the invalid value control independently of translated labels', () => {
    fixture.detectChanges();
    document.body.append(fixture.nativeElement);
    component.rows[0].group.controls.presence.setValue('absent');
    component.submit(new Event('submit'));
    expect(component.rows[0].error).toBe('required');
    expect(document.activeElement).toBe(fixture.nativeElement.querySelector('#attribute-value-0'));
    fixture.nativeElement.remove();
  });

  it('shows local labels but emits the original qualified keys, including with colliding local names', () => {
    fixture.componentRef.setInput('fields', [field({ name: 'menorca:name' }), field({ name: 'other:name' })]);
    fixture.detectChanges();
    expect(Array.from(fixture.nativeElement.querySelectorAll('label')).map((label: any) => label.textContent.trim()))
      .toEqual(['name *', 'name *']);
    const emit = jest.spyOn(component.apply, 'emit');
    component.rows[0].group.controls.text.setValue('changed');
    component.submit(new Event('submit'));
    expect(emit.mock.calls[0][0]!.get('menorca:name')?.text).toBe('changed');
    expect(emit.mock.calls[0][0]!.has('name')).toBe(false);
    expect(emit.mock.calls[0][0]!.has('other:name')).toBe(true);
  });

  it('offers a JSON editor for structures, keeps deep-equivalent values clean and rejects invalid JSON', () => {
    const definition = field({ value: { items: ['a', 0, false] } });
    definition.schema = { ...definition.schema!, type: 'complex' };
    fixture.componentRef.setInput('fields', [definition]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('textarea.attribute-value').placeholder).toBe('JSON');
    expect(component.dirty).toBe(false);
    component.rows[0].group.controls.text.setValue('{"items":["a",0,false]}');
    expect(component.dirty).toBe(false);
    component.rows[0].group.controls.text.setValue('invalid JSON');
    const emit = jest.spyOn(component.apply, 'emit');
    component.submit(new Event('submit'));
    expect(component.rows[0].error).toBe('invalidValue');
    expect(emit).not.toHaveBeenCalled();
    component.rows[0].group.controls.text.setValue('{"items":["b",0,false]}');
    component.submit(new Event('submit'));
    expect(emit).toHaveBeenCalledTimes(1);
    expect(definition.value).toEqual({ items: ['a', 0, false] });
  });
});
