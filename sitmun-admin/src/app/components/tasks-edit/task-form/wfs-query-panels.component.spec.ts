import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {Component, EventEmitter, Input, Output} from '@angular/core';
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {MatDialog} from '@angular/material/dialog';

import {provideTranslateService} from '@ngx-translate/core';
import {of} from 'rxjs';

import {CartographyService} from '@app/domain';
import {WfsAttributeSchema} from '@app/domain/task/models/wfs-attribute-policy';
import {WfsFieldQueries, WfsQueryPanel, WfsQueryTask, WfsWriteTask} from '@app/domain/task/models/wfs-field-queries';
import {DataGridComponent} from '@app/frontend-gui/src/lib/data-grid/data-grid.component';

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
    {name: 'name', namespace: 'urn:a', type: 'string', scalarType: 'string', geometry: false, generated: false},
    {name: 'id', namespace: 'urn:a', type: 'int', scalarType: 'int', geometry: false, generated: false},
    {name: 'shape', namespace: 'urn:a', type: 'PointPropertyType', geometry: true, generated: false}
  ]};
  const policy = {version: 1, featureType: schema.featureType, editableAttributes: ['{urn:a}name']};
  const queryTasks: WfsQueryTask[] = [{id: 5, name: 'Cens', scope: 'SQL', parameters: []}];
  const writeTasks: WfsWriteTask[] = [{id: 9, name: 'Insert', parameters: [{name: 'ref', required: true, dataType: 'string'}]}];
  const source = (): WfsQueryPanel['left'] => ({label: 'Cens', queryTaskId: 5, inputs: [],
    itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]});
  const panel = (title: string, actionTaskId?: number): WfsQueryPanel => ({
    title, left: source(), right: source(),
    ...(actionTaskId ? {actions: [{label: 'Apply', taskId: actionTaskId, source: 'left', maxItems: 1,
      parameters: {ref: 'id'}, reconciliation: {...source(), label: 'Check'}, checks: {id: 'id'}}]} : {})
  });
  const saved: WfsFieldQueries = {version: 1, cartographyId: 8, featureType: schema.featureType,
    bindings: [{field: '{urn:a}name', queryTaskId: 5, inputs: [], trigger: {mode: 'manual'},
      result: {mode: 'show', itemsPath: ''}}], panels: [panel('First')]};

  let fixture: ComponentFixture<WfsQueryPanelsComponent>;
  let http: HttpTestingController;
  let dialogOpen: jest.Mock;

  beforeEach(() => {
    dialogOpen = jest.fn();
    TestBed.configureTestingModule({imports: [WfsQueryPanelsComponent],
      providers: [provideTranslateService(), provideHttpClient(), provideHttpClientTesting(),
        {provide: MatDialog, useValue: {open: (...args: unknown[]) => dialogOpen(...args)}},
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

  it('removes a panel while keeping the field bindings', () => {
    const first = panel('First');
    const second = panel('Second');
    fixture.componentRef.setInput('fieldQueries', {...saved, panels: [first, second]});
    fixture.detectChanges();
    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);
    fixture.componentInstance.removePanels([first]);
    expect(changed).toHaveBeenCalledWith({...saved, panels: [second]});
  });

  it('adds a panel while preserving the existing bindings, panels and discovery fields', async () => {
    const existing = panel('First');
    fixture.componentRef.setInput('fieldQueries', {...saved, panels: [existing]});
    fixture.detectChanges();
    const added = panel('Second');
    dialogOpen.mockReturnValue({afterClosed: () => of({panel: added})});
    const changed = jest.fn();
    fixture.componentInstance.fieldQueriesChange.subscribe(changed);
    const adding = fixture.componentInstance.addPanel();
    http.expectOne('/api/cartographies/8/wfs-attribute-schema').flush(schema);
    await Promise.resolve();
    await Promise.resolve();
    http.expectOne('/api/wfs-query-catalog').flush(queryTasks);
    http.expectOne('/api/wfs-action-catalog').flush(writeTasks);
    await adding;
    expect(dialogOpen).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      data: expect.objectContaining({kind: 'panel', panel: undefined, others: [existing], tasks: queryTasks,
        writeTasks, fields: expect.arrayContaining([expect.objectContaining({identity: '{urn:a}name', editable: true})])})
    }));
    expect(changed).toHaveBeenCalledWith({...saved, panels: [existing, added]});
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
    fixture.componentRef.setInput('fieldQueries', {version: 1, cartographyId: 8,
      featureType: schema.featureType, bindings: [], panels: [first, second]});
    fixture.detectChanges();
    expect(fixture.componentInstance.panels).toEqual([first, second]);
    expect(fixture.componentInstance.conflict).toBe(true);
    fixture.componentRef.setInput('fieldQueries', {version: 1, cartographyId: 8,
      featureType: schema.featureType, bindings: [], panel: first});
    fixture.detectChanges();
    expect(fixture.componentInstance.panels).toEqual([first]);
    expect(fixture.componentInstance.conflict).toBe(false);
  });
});
