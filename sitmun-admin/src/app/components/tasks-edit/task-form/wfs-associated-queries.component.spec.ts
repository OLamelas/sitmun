import {ComponentFixture, TestBed} from '@angular/core/testing';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {provideHttpClient} from '@angular/common/http';
import {MatDialog} from '@angular/material/dialog';
import {BehaviorSubject, Subject, of} from 'rxjs';
import {provideTranslateService} from '@ngx-translate/core';
import {CartographyService} from '@app/domain';
import {WfsAttributeSchemaService, WfsAttributeSchemaState} from '@app/services/wfs-attribute-schema.service';
import {WfsAssociatedQueriesComponent} from './wfs-associated-queries.component';

const schema = {featureType: '{urn:a}roads', attributes: [
  {name: 'name', namespace: 'urn:a', type: 'string', geometry: false, scalarType: 'string'},
  {name: 'code', namespace: 'urn:a', type: 'string', geometry: false, scalarType: 'string'}
]};
const policy = {version: 2, featureType: schema.featureType, editableAttributes: ['{urn:a}name', '{urn:a}code'],
  hiddenAttributes: [], generatedAttributes: []};
const binding = {id: 'binding-1', queryTaskId: 5, inputs: [], trigger: {mode: 'manual' as const},
  result: {mode: 'select' as const, itemsPath: 'items', labelPath: 'label',
    targets: [{targetField: '{urn:a}name', valuePath: 'name'}]}};
const panel = {title: 'Compare',
  left: {label: 'Left', queryTaskId: 5, inputs: [], itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]},
  right: {label: 'Right', queryTaskId: 5, inputs: [], itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]}};

describe('WFS associated queries tab', () => {
  let fixture: ComponentFixture<WfsAssociatedQueriesComponent>;
  let component: WfsAssociatedQueriesComponent;
  let http: HttpTestingController;
  let dialogOpen: jest.Mock;
  let state: BehaviorSubject<WfsAttributeSchemaState>;

  async function settle(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
  }

  async function loadCatalog(fieldQueries?: unknown): Promise<void> {
    fixture.componentRef.setInput('cartographyId', 8);
    fixture.componentRef.setInput('taskId', 42);
    fixture.componentRef.setInput('policy', policy);
    fixture.componentRef.setInput('fieldQueries', fieldQueries);
    fixture.componentRef.setInput('queryConfigurationAvailable', true);
    fixture.detectChanges();
    await settle();
    http.expectOne('/api/wfs-query-catalog').flush([{id: 5, name: 'Cens', scope: 'API', parameters: []}]);
    await settle();
    if (fieldQueries) {
      http.expectOne((request) => request.url === '/api/cartographies/8/wfs-query-conflicts'
        && request.params.get('featureType') === schema.featureType).flush([]);
      await settle();
    }
  }

  beforeEach(() => {
    state = new BehaviorSubject<WfsAttributeSchemaState>({cartographyId: 8, schema, loading: false, error: false});
    dialogOpen = jest.fn().mockReturnValue({afterClosed: () => of(undefined)});
    TestBed.configureTestingModule({
      imports: [WfsAssociatedQueriesComponent],
      providers: [provideTranslateService(), provideHttpClient(), provideHttpClientTesting(),
        {provide: CartographyService, useValue: {resourceService: {getResourceUrl: (path: string) => `/api/${path}`}}},
        {provide: WfsAttributeSchemaService, useValue: {state$: state.asObservable(), load: jest.fn().mockResolvedValue(schema)}},
        {provide: MatDialog, useValue: {open: dialogOpen}}]
    });
    fixture = TestBed.createComponent(WfsAssociatedQueriesComponent);
    component = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    fixture.destroy();
  });

  it('loads schema and catalog when tab opens, without requiring Attributes tab first', async () => {
    await loadCatalog();
    expect(component.fields.map((field) => field.identity)).toEqual(['{urn:a}name', '{urn:a}code']);
    expect(component.canConfigure).toBe(true);
  });

  it('reopens a legacy Select binding with its destination translated to the new contract', async () => {
    const legacy = {version: 1, cartographyId: 8, featureType: schema.featureType, bindings: [{
      field: '{urn:a}name', queryTaskId: 5, inputs: [], trigger: {mode: 'manual'},
      result: {mode: 'select', itemsPath: 'items', labelPath: 'label',
        valuePath: 'name', targetField: '{urn:a}name'}
    }]};
    await loadCatalog(legacy);
    expect(component.config?.bindings[0]).toEqual({
      id: component.config!.bindings[0].id, queryTaskId: 5, inputs: [], trigger: {mode: 'manual'},
      result: {mode: 'select', itemsPath: 'items', labelPath: 'label',
        targets: [{targetField: '{urn:a}name', valuePath: 'name'}]}
    });
    expect(fixture.nativeElement.querySelectorAll('.query-table tbody tr')).toHaveLength(1);
    await component.configure(component.config!.bindings[0]);
    expect(dialogOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({binding: expect.objectContaining({id: component.config!.bindings[0].id})})
    }));
  });

  it('adds and edits a binding in the reused dialog, preserving other bindings and panel', async () => {
    const original = {version: 2, cartographyId: 8, featureType: schema.featureType,
      bindings: [{...binding, id: 'existing', result: {...binding.result,
        targets: [{targetField: '{urn:a}code', valuePath: 'code'}]}}], panel};
    await loadCatalog(original);
    const configured = {...binding, result: {...binding.result, targets: [
      {targetField: '{urn:a}name', valuePath: 'name'}, {targetField: '{urn:a}code', valuePath: 'code'}
    ]}};
    dialogOpen.mockReturnValue({afterClosed: () => of({binding: configured})});
    const changes = jest.fn();
    component.fieldQueriesChange.subscribe(changes);
    await component.add();
    expect(dialogOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({kind: 'binding', targets: expect.arrayContaining([
        expect.objectContaining({identity: '{urn:a}name', editable: true}),
        expect.objectContaining({identity: '{urn:a}code', editable: true})
      ])})
    }));
    expect(changes).toHaveBeenCalledWith(expect.objectContaining({
      version: 2, bindings: expect.arrayContaining([original.bindings[0], configured]), panels: [original.panel]
    }));
    expect(changes.mock.calls[0][0]).not.toHaveProperty('panel');
  });

  it('keeps task config unchanged when dialog is cancelled and retires only selected binding', async () => {
    const original = {version: 2, cartographyId: 8, featureType: schema.featureType,
      bindings: [binding], panel};
    await loadCatalog(original);
    const changes = jest.fn();
    component.fieldQueriesChange.subscribe(changes);
    await component.configure(binding);
    expect(changes).not.toHaveBeenCalled();
    component.remove(binding as never);
    expect(changes).toHaveBeenCalledWith({version: 2, cartographyId: 8, featureType: schema.featureType,
      bindings: [], panels: [panel]});
    expect(changes.mock.calls[0][0]).not.toHaveProperty('panel');
  });

  it('retires the query configuration when the last binding is removed without panels', async () => {
    await loadCatalog({version: 2, cartographyId: 8, featureType: schema.featureType, bindings: [binding]});
    const changes = jest.fn();
    component.fieldQueriesChange.subscribe(changes);
    component.remove(binding as never);
    expect(changes).toHaveBeenCalledWith(null);
  });

  it('owns only bindings and no longer renders panel editing controls', async () => {
    await loadCatalog({version: 2, cartographyId: 8, featureType: schema.featureType,
      bindings: [binding], panel});
    const host = fixture.nativeElement as HTMLElement;
    expect(host.querySelector('.query-table tbody tr')).not.toBeNull();
    const buttons = Array.from(host.querySelectorAll('button')).map((button) => button.textContent?.trim() ?? '');
    expect(buttons).not.toContain('wfsQuery.removePanel');
    expect(buttons.filter((text) => text.includes('Compare'))).toHaveLength(0);
  });

  it('excludes hidden, generated and non-editable fields as destinations', async () => {
    fixture.componentRef.setInput('cartographyId', 8);
    fixture.componentRef.setInput('policy', {...policy, editableAttributes: ['{urn:a}name'],
      generatedAttributes: ['{urn:a}name'], hiddenAttributes: ['{urn:a}code']});
    fixture.componentRef.setInput('queryConfigurationAvailable', true);
    fixture.detectChanges();
    await settle();
    http.expectOne('/api/wfs-query-catalog').flush([]);
    await settle();
    expect(component.canConfigure).toBe(true);
    expect(component.targets).toEqual([]);
  });

  it('ignores a dialog result after permissions change', async () => {
    await loadCatalog();
    const closed = new Subject<unknown>();
    dialogOpen.mockReturnValue({afterClosed: () => closed.asObservable()});
    const changes = jest.fn();
    component.fieldQueriesChange.subscribe(changes);
    const configuring = component.add();
    await settle();
    fixture.componentRef.setInput('policy', {...policy, editableAttributes: ['{urn:a}name']});
    fixture.detectChanges();
    closed.next({binding});
    closed.complete();
    await configuring;
    expect(changes).not.toHaveBeenCalled();
  });
});
