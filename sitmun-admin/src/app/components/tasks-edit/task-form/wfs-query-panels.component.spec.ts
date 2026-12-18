import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {Component, EventEmitter, Input, Output} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatDialog} from '@angular/material/dialog';

import {provideTranslateService} from '@ngx-translate/core';
import {BehaviorSubject, Subject, of} from 'rxjs';

import {CartographyService} from '@app/domain';
import {WfsAttributeSchema} from '@app/domain/task/models/wfs-attribute-policy';
import {WfsFieldQueries, WfsQueryPanel, WfsQueryTask, WfsWriteTask} from '@app/domain/task/models/wfs-field-queries';
import {DataGridComponent} from '@app/frontend-gui/src/lib/data-grid/data-grid.component';
import {WfsAttributeSchemaService, WfsAttributeSchemaState} from '@app/services/wfs-attribute-schema.service';

import {WfsQueryPanelsComponent} from './wfs-query-panels.component';

@Component({
  selector: 'app-data-grid',
  standalone: true,
  template: ''
})
class DataGridStub {
  @Input() columnDefs: unknown;
  @Input() getAll: unknown;
  @Input() eventRefreshSubscription: unknown;
  @Input() globalSearch: unknown;
  @Input() readOnly: unknown;
  @Input() addButton: unknown;
  @Input() deleteButton: unknown;
  @Input() actionButton: unknown;
  @Input() hideDuplicateButton: unknown;
  @Input() hideExportButton: unknown;
  @Input() hideSearchReplaceButton: unknown;
  @Input() hideReplaceButton: unknown;
  @Input() changeHeightButton: unknown;
  @Input() changeTracking: unknown;
  @Output() readonly add = new EventEmitter<void>();
  @Output() readonly remove = new EventEmitter<WfsQueryPanel[]>();
}

describe('WFS auxiliary comparison panels', () => {
  const schema: WfsAttributeSchema = {featureType: '{urn:a}roads', attributes: [
    {name: 'name', namespace: 'urn:a', type: 'string', scalarType: 'string', geometry: false},
    {name: 'id', namespace: 'urn:a', type: 'int', scalarType: 'int', geometry: false},
    {name: 'shape', namespace: 'urn:a', type: 'PointPropertyType', geometry: true}
  ]};
  const otherSchema: WfsAttributeSchema = {featureType: '{urn:b}rivers', attributes: [
    {name: 'name', namespace: 'urn:b', type: 'string', scalarType: 'string', geometry: false}
  ]};
  const policy = {version: 1, featureType: schema.featureType, editableAttributes: ['{urn:a}name']};
  const queryTasks: WfsQueryTask[] = [{id: 5, name: 'Cens', scope: 'SQL', parameters: []}];
  const writeTasks: WfsWriteTask[] = [{id: 9, name: 'Insert', parameters: [{name: 'ref', required: true, dataType: 'string'}]}];
  const source = (label = 'Cens'): WfsQueryPanel['left'] => ({label, queryTaskId: 5, inputs: [],
    itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]});
  const panel = (title: string, actionTaskId?: number): WfsQueryPanel => ({
    title, left: source(), right: source(),
    ...(actionTaskId ? {actions: [{label: 'Apply', taskId: actionTaskId, source: 'left', maxItems: 1,
      parameters: {ref: 'id'}, reconciliation: {...source(), label: 'Check'}, checks: {id: 'id'}}]} : {})
  });
  const saved: WfsFieldQueries = {version: 2, cartographyId: 8, featureType: schema.featureType,
    bindings: [{id: 'name', queryTaskId: 5, inputs: [], trigger: {mode: 'manual'},
      result: {mode: 'select', itemsPath: '', targets: [{targetField: '{urn:a}name', valuePath: 'name'}]}}],
    panels: [panel('First')]};

  let fixture: ComponentFixture<WfsQueryPanelsComponent>;
  let http: HttpTestingController;
  let dialogOpen: jest.Mock;
  let state: BehaviorSubject<WfsAttributeSchemaState>;
  let loadSchema: jest.Mock;

  async function settle(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
    fixture.detectChanges();
  }

  function emitSchema(next: WfsAttributeSchema = schema, cartographyId = 8): void {
    state.next({cartographyId, schema: next, loading: false, error: false});
    fixture.detectChanges();
  }

  async function flushCatalogs(): Promise<void> {
    await Promise.resolve();
    http.expectOne('/api/wfs-query-catalog').flush(queryTasks);
    http.expectOne('/api/wfs-action-catalog').flush(writeTasks);
    await settle();
  }

  beforeEach(() => {
    dialogOpen = jest.fn();
    loadSchema = jest.fn().mockResolvedValue(undefined);
    state = new BehaviorSubject<WfsAttributeSchemaState>({cartographyId: 8, loading: true, error: false});
    TestBed.configureTestingModule({imports: [WfsQueryPanelsComponent],
      providers: [provideTranslateService(), provideHttpClient(), provideHttpClientTesting(),
        {provide: MatDialog, useValue: {open: (...args: unknown[]) => dialogOpen(...args)}},
        {provide: WfsAttributeSchemaService, useValue: {state$: state.asObservable(), load: loadSchema}},
        {provide: CartographyService, useValue: {
          resourceService: {getResourceUrl: (path: string) => '/api/' + path}
        }}]});
    TestBed.overrideComponent(WfsQueryPanelsComponent, {
      remove: {imports: [DataGridComponent]},
      add: {imports: [DataGridStub]}
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(WfsQueryPanelsComponent);
    fixture.componentRef.setInput('cartographyId', 8);
    fixture.componentRef.setInput('policy', policy);
    fixture.componentRef.setInput('fieldQueries', saved);
    fixture.componentRef.setInput('queryConfigurationAvailable', true);
    fixture.detectChanges();
  });
  afterEach(() => { http.verify(); fixture.destroy(); });

  it('removes a panel while keeping the field bindings', async () => {
    emitSchema();
    const first = panel('First');
    const second = panel('Second');
    fixture.componentRef.setInput('fieldQueries', {...saved, panels: [first, second]});
    fixture.detectChanges();
    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);
    fixture.componentInstance.removePanels([first]);
    expect(changed).toHaveBeenCalledWith({...saved, panels: [second]});
  });

  it('normalizes a legacy single panel to panels when editing and saving it', async () => {
    emitSchema();
    const legacy = panel('Legacy');
    fixture.componentRef.setInput('fieldQueries', {...saved, panels: undefined, panel: legacy});
    fixture.detectChanges();
    expect(fixture.componentInstance.panels).toEqual([legacy]);
    const edited = {...legacy, title: 'Legacy edited'};
    dialogOpen.mockReturnValue({afterClosed: () => of({panel: edited})});
    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);

    const editing = fixture.componentInstance.editPanel(legacy);
    await flushCatalogs();
    await editing;

    expect(dialogOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({panel: legacy, others: []})
    }));
    expect(changed).toHaveBeenCalledWith({...saved, panels: [edited]});
    expect(changed.mock.calls[0][0]).not.toHaveProperty('panel');
  });

  it('keeps panel order and exposes a differing legacy panel to conflict validation', async () => {
    emitSchema();
    const first = panel('First');
    const second = panel('Second');
    const legacy = panel('Legacy');
    fixture.componentRef.setInput('fieldQueries', {...saved, panels: [first, second], panel: legacy});
    fixture.detectChanges();
    expect(fixture.componentInstance.panels).toEqual([first, second, legacy]);

    const added = panel('Added');
    dialogOpen.mockReturnValue({afterClosed: () => of({panel: added})});
    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);
    const adding = fixture.componentInstance.addPanel();
    await flushCatalogs();
    await adding;
    expect(dialogOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({others: [first, second, legacy]})
    }));
    expect(changed).toHaveBeenCalledWith({...saved, panels: [first, second, legacy, added]});
  });

  it('adds a panel while preserving the existing bindings, panels and discovery fields', async () => {
    emitSchema();
    const existing = panel('First');
    fixture.componentRef.setInput('fieldQueries', {...saved, panels: [existing]});
    fixture.detectChanges();
    const added = panel('Second');
    dialogOpen.mockReturnValue({afterClosed: () => of({panel: added})});
    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);
    const adding = fixture.componentInstance.addPanel();
    await flushCatalogs();
    await adding;
    expect(dialogOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({kind: 'panel', panel: undefined, others: [existing], tasks: queryTasks,
        writeTasks, fields: expect.arrayContaining([expect.objectContaining({identity: '{urn:a}name', editable: true})])})
    }));
    expect(changed).toHaveBeenCalledWith({...saved, panels: [existing, added]});
  });

  it('does not overwrite field-query changes made while the panel dialog is open', async () => {
    emitSchema();
    const result = new Subject<{panel?: WfsQueryPanel}>();
    dialogOpen.mockReturnValue({afterClosed: () => result});
    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);

    const adding = fixture.componentInstance.addPanel();
    await flushCatalogs();
    expect(dialogOpen).toHaveBeenCalled();

    const concurrent = {...saved, panels: [panel('Concurrent')]};
    fixture.componentRef.setInput('fieldQueries', concurrent);
    fixture.detectChanges();
    result.next({panel: panel('New')});
    result.complete();
    await adding;

    expect(changed).not.toHaveBeenCalled();
  });

  it('uses the new cartography schema and ignores late schema results from the previous one', async () => {
    fixture.componentRef.setInput('fieldQueries', {...saved, cartographyId: 8});
    fixture.detectChanges();
    expect(fixture.componentInstance.loading).toBe(true);
    expect(fixture.componentInstance.canConfigure).toBe(false);

    fixture.componentRef.setInput('cartographyId', 9);
    fixture.detectChanges();
    expect(loadSchema).toHaveBeenLastCalledWith(9);
    state.next({cartographyId: 9, loading: true, error: false});
    fixture.detectChanges();
    expect(fixture.componentInstance.loading).toBe(true);
    expect(fixture.componentInstance.canConfigure).toBe(false);

    emitSchema(otherSchema, 9);
    expect(fixture.componentInstance.schema).toEqual(otherSchema);
    expect(fixture.componentInstance.loading).toBe(false);
    expect(fixture.componentInstance.canConfigure).toBe(true);

    state.next({cartographyId: 8, schema, loading: false, error: false});
    fixture.detectChanges();
    expect(fixture.componentInstance.schema).toEqual(otherSchema);
    expect(fixture.componentInstance.schemaError).toBe(false);
  });

  it('shows the current cartography error even if the previous schema request succeeds late', async () => {
    fixture.componentRef.setInput('cartographyId', 9);
    fixture.detectChanges();
    state.next({cartographyId: 9, loading: false, error: true});
    fixture.detectChanges();
    expect(fixture.componentInstance.schemaError).toBe(true);

    state.next({cartographyId: 8, schema, loading: false, error: false});
    fixture.detectChanges();
    expect(fixture.componentInstance.schemaError).toBe(true);
    expect(fixture.componentInstance.schema).toBeUndefined();
    expect(fixture.componentInstance.canConfigure).toBe(true);
  });

  it('does not open with catalogs returned for a previous cartography or cache them for the new one', async () => {
    emitSchema();
    const result = new Subject<{panel?: WfsQueryPanel}>();
    dialogOpen.mockReturnValue({afterClosed: () => result});
    const adding = fixture.componentInstance.addPanel();
    const previousQueryRequest = http.expectOne('/api/wfs-query-catalog');
    const previousActionRequest = http.expectOne('/api/wfs-action-catalog');

    fixture.componentRef.setInput('cartographyId', 9);
    fixture.detectChanges();
    emitSchema(otherSchema, 9);
    previousQueryRequest.flush(queryTasks);
    previousActionRequest.flush(writeTasks);
    await settle();
    await adding;
    expect(dialogOpen).not.toHaveBeenCalled();

    fixture.componentRef.setInput('fieldQueries', {
      ...saved, cartographyId: 9, featureType: otherSchema.featureType
    });
    fixture.detectChanges();
    const fresh = fixture.componentInstance.addPanel();
    http.expectOne('/api/wfs-query-catalog').flush(queryTasks);
    http.expectOne('/api/wfs-action-catalog').flush(writeTasks);
    await settle();
    expect(dialogOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({tasks: queryTasks, writeTasks})
    }));
    result.next(undefined);
    result.complete();
    await fresh;
  });

  it('ignores a dialog result when the cartography changes while it is open', async () => {
    emitSchema();
    const result = new Subject<{panel?: WfsQueryPanel}>();
    dialogOpen.mockReturnValue({afterClosed: () => result});
    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);
    const adding = fixture.componentInstance.addPanel();
    await flushCatalogs();
    expect(dialogOpen).toHaveBeenCalled();

    fixture.componentRef.setInput('cartographyId', 9);
    fixture.detectChanges();
    emitSchema(otherSchema, 9);
    result.next({panel: panel('New')});
    result.complete();
    await adding;
    expect(changed).not.toHaveBeenCalled();
  });

  it('keeps saved panels removable and editable when schema discovery fails', async () => {
    fixture.componentRef.setInput('fieldQueries', {...saved,
      panels: [panel('First')], panel: {title: 'Legacy', left: {...source(), inputs: [{parameter: 'q', fromField: '{urn:a}name'}]},
        right: source()}});
    fixture.detectChanges();
    state.next({cartographyId: 8, loading: false, error: true});
    fixture.detectChanges();
    expect(fixture.componentInstance.schemaError).toBe(true);
    expect(fixture.componentInstance.canConfigure).toBe(true);

    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);
    const [first, legacy] = fixture.componentInstance.panels;
    fixture.componentInstance.removePanels([legacy]);
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({
      version: 2, cartographyId: 8, featureType: schema.featureType,
      bindings: saved.bindings, panels: [first]
    }));
    expect(changed.mock.calls[0][0]).not.toHaveProperty('panel');

    dialogOpen.mockReturnValue({afterClosed: () => of(undefined)});
    const editing = fixture.componentInstance.editPanel(first);
    await flushCatalogs();
    await editing;
    expect(dialogOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({
        fields: expect.arrayContaining([expect.objectContaining({identity: '{urn:a}name'})])
      })
    }));
  });

  it('reports a stale configuration when the schema feature type changes', async () => {
    emitSchema(otherSchema);
    expect(fixture.componentInstance.stale).toBe(true);
  });

  it('shows a single labelled actions column without the action counter', () => {
    const columns = fixture.componentInstance.columns as Array<Record<string, unknown>>;
    expect(columns.filter((column) => column['valueGetter'])).toHaveLength(3);
    const actions = columns.find((column) => column['colId'] === 'panelActions');
    expect(actions?.['headerName']).toBe('wfsQuery.actions');
    expect(actions?.['valueGetter']).toBeUndefined();
  });

  it('keeps the legacy single panel readable and reports duplicate action tasks', () => {
    const first = panel('First', 9);
    const second = panel('Second', 9);
    fixture.componentRef.setInput('fieldQueries', {version: 2, cartographyId: 8,
      featureType: schema.featureType, bindings: [], panels: [first, second]});
    fixture.detectChanges();
    expect(fixture.componentInstance.panels).toEqual([first, second]);
    expect(fixture.componentInstance.conflict).toBe(true);
    fixture.componentRef.setInput('fieldQueries', {version: 2, cartographyId: 8,
      featureType: schema.featureType, bindings: [], panel: first});
    fixture.detectChanges();
    expect(fixture.componentInstance.panels).toEqual([first]);
    expect(fixture.componentInstance.conflict).toBe(false);
  });
});
