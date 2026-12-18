import { provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { WfsComparisonActionService } from '../../../services/wfs-comparison-action.service';
import type { FieldQueryResponse } from '../../../services/wfs-field-query.service';
import type { QueryScalar } from '../../../utils/wfs-field-query-response';
import type { QueryComparisonRow } from '../../../utils/wfs-query-comparison';
import { WfsQueryComparisonComponent } from './wfs-query-comparison.component';

describe('WfsQueryComparisonComponent completeness', () => {
  let fixture: ComponentFixture<WfsQueryComparisonComponent>;
  let component: WfsQueryComparisonComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [WfsQueryComparisonComponent],
      providers: [provideHttpClient(), provideTranslateService()],
    }).compileComponents();
    fixture = TestBed.createComponent(WfsQueryComparisonComponent);
    component = fixture.componentInstance;
    fixture.componentRef.setInput('panel', {
      title: 'Comparison',
      left: {label: 'API A', queryTaskId: 1, inputs: [], itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]},
      right: {label: 'API B', queryTaskId: 2, inputs: [], itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]},
      actions: [{label: 'Write', taskId: 3, source: 'left', maxItems: 5, parameters: {id: 'id'}}],
    });
    fixture.componentRef.setInput('leftInputs', {});
    fixture.componentRef.setInput('rightInputs', {});
    fixture.componentRef.setInput('actionContext', {url: '/actions', featureId: 'feature.1', user: 'alice'});
    fixture.componentRef.setInput('actionBlocked', false);
    fixture.componentRef.setInput('read', (id: number) => of({
      body: id === 1 ? [{id: 'A'}] : [],
      truncated: false,
      complete: false,
    }));
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  it('marks API comparison absences unknown while allowing selected source rows', () => {
    component.compare();
    component.verified = true;
    component.selection.add('A');

    expect(component.left.status).toBe('unknown');
    expect(component.rows).toEqual([{status: 'unknown', key: 'A', left: {id: 'A'}}]);
    expect(component.canExecute(component.panel.actions![0])).toBe(true);
  });

  it('verifies automatically before an action without a reconciliation query', () => {
    const service = TestBed.inject(WfsComparisonActionService);
    const verify = jest.spyOn(service, 'verify').mockReturnValue(of('verifiedState'));
    component.compare();
    component.selection.add('A');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('wfsQuery.verify');
    component.requestAction(component.panel.actions![0]);

    expect(verify).toHaveBeenCalledWith(component.actionContext);
    expect(component.confirmation?.items).toHaveLength(1);
  });

  it('shows verification when an action has a reconciliation query and hides success text', () => {
    const action = component.panel.actions![0];
    fixture.componentRef.setInput('panel', {...component.panel,
      actions: [{...action, reconciliation: component.panel.left}]});
    jest.spyOn(TestBed.inject(WfsComparisonActionService), 'outcome').mockReturnValue('success');
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('wfsQuery.verify');
    expect(fixture.nativeElement.textContent).not.toContain('wfsQuery.action_success');
  });

  const automaticPanel = () => ({
    title: 'Subdivisions',
    trigger: {mode: 'onDependencyChange' as const, watchFields: ['code']},
    left: {label: 'API A', queryTaskId: 1, inputs: [], itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]},
    right: {label: 'API B', queryTaskId: 2, inputs: [], itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]},
  });

  it('runs a panel with an automatic trigger without the compare click', () => {
    fixture.componentRef.setInput('panel', automaticPanel());
    fixture.detectChanges();

    expect(component.left.status).not.toBe('idle');
    expect(component.right.status).not.toBe('idle');
  });

  it('waits for the mapped inputs before running an automatic panel', () => {
    fixture.componentRef.setInput('panel', {...automaticPanel(),
      left: {...automaticPanel().left, inputs: [{parameter: 'q', fromField: 'code'}]}});
    fixture.componentRef.setInput('leftInputs', undefined);
    fixture.detectChanges();

    expect(component.left.status).toBe('idle');
  });

  it('resolves composite column paths', () => {
    const row = {rc: {pc1: '7467102', pc2: 'FE0176N', car: '0001', cc1: 'T', cc2: 'Q'}};
    expect(component.cell(row, '{rc.pc1}{rc.pc2}{rc.car}{rc.cc1}{rc.cc2}')).toBe('7467102FE0176N0001TQ');
    expect(component.cell(row, 'rc.car')).toBe('0001');
    expect(component.cell(undefined, 'rc.car')).toBe('—');
  });

  it('maps grid selection to valid comparison keys and clears it when selection changes', () => {
    fixture.componentRef.setInput('read', (id: number) => of({
      body: id === 1 ? [{id: 'A'}, {id: 'B'}, {name: 'missing-key'}] : [{id: 'C'}],
      truncated: false,
      complete: true,
    }));
    component.compare();

    expect(component.selectableRows.map((row) => row.key)).toEqual(['A', 'B', 'C']);
    component.onGridSelectionChange(component.selectableRows);
    expect([...component.selection].sort()).toEqual(['A', 'B', 'C']);

    component.onGridSelectionChange([component.rows.find((row) => row.key === 'B')!]);
    expect([...component.selection]).toEqual(['B']);
    component.onGridSelectionChange([]);
    expect(component.selection.size).toBe(0);

    component.onGridSelectionChange([component.rows.find((row) => row.key === 'A')!]);
    component.compare();
    expect(component.selection.size).toBe(0);
  });

  it('keeps rows with absent or duplicate keys visible but not selectable', () => {
    fixture.componentRef.setInput('read', (id: number) => of({
      body: id === 1 ? [{id: 'duplicate'}, {id: 'duplicate'}, {name: 'missing-key'}] : [],
      truncated: false,
      complete: true,
    }));
    component.compare();

    expect(component.rows).toHaveLength(3);
    expect(component.rows.every((row) => row.status === 'invalid')).toBe(true);
    expect(component.selectableRows).toHaveLength(0);
  });

  it('builds translated key and provenance columns plus both source field groups', () => {
    expect(component.columnDefs.map((column) => column.headerName)).toEqual([
      'wfsQuery.key', 'wfsQuery.provenance', 'API A · ID', 'API B · ID'
    ]);
    const valueGetter = component.columnDefs[2].valueGetter as unknown as (params: {data?: QueryComparisonRow}) => unknown;
    expect(typeof valueGetter).toBe('function');
    expect(valueGetter({data: {status: 'matched', left: {id: 'A'}}})).toBe('A');
  });

  it('offers the compare button only for manual panels', () => {
    const compareButtons = () => Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .filter((button) => button.textContent?.includes('wfsQuery.compare'));

    expect(compareButtons()).toHaveLength(1);
    fixture.componentRef.setInput('panel', automaticPanel());
    fixture.detectChanges();
    expect(compareButtons()).toHaveLength(0);
  });

  type DeferredRequest = {id: number; inputs: Record<string, QueryScalar>; response: Subject<FieldQueryResponse>};

  function panelWithFields(mode: 'manual' | 'onOpen' | 'onDependencyChange',
    watchFields: string[] = [], watchGeometry = false) {
    return {
      title: 'Address comparison',
      trigger: {mode, watchFields, watchGeometry},
      left: {label: 'API A', queryTaskId: 1, inputs: [
        {parameter: 'street', fromField: '{}street'},
        {parameter: 'district', fromField: '{}district'}
      ], itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]},
      right: {label: 'API B', queryTaskId: 2, inputs: [], itemsPath: '', keyPath: 'id',
        columns: [{label: 'ID', path: 'id'}]},
      actions: [{label: 'Write', taskId: 3, source: 'left' as const, maxItems: 5, parameters: {id: 'id'}}]
    };
  }

  function comparisonInput(mode: 'manual' | 'onOpen' | 'onDependencyChange',
    left: Record<string, QueryScalar> | undefined, changedFields: string[] = [],
    geometryChanged = false, geometry?: string) {
    return {mode, left, right: {}, geometry, changedFields, geometryChanged};
  }

  function useDeferredReads() {
    const requests: DeferredRequest[] = [];
    const read = jest.fn((id: number, inputs: Record<string, QueryScalar>) => {
      const response = new Subject<FieldQueryResponse>();
      requests.push({id, inputs, response});
      return response;
    });
    fixture.componentRef.setInput('read', read);
    return requests;
  }

  function answerMatched(requests: DeferredRequest[], start = 0): void {
    for (const side of [requests[start], requests[start + 1]]) {
      expect(side).toBeDefined();
      side.response.next({body: [{id: 'A'}], truncated: false, complete: true});
    }
  }

  it('marks results stale on an unwatched field, blocks writes and refreshes explicitly on demand', () => {
    const requests = useDeferredReads();
    const panel = panelWithFields('onDependencyChange', ['{}street']);
    fixture.componentRef.setInput('panel', panel);
    fixture.componentRef.setInput('input', comparisonInput('onDependencyChange', {street: 'A', district: 'D1'}));
    fixture.detectChanges();
    expect(requests).toHaveLength(2);
    answerMatched(requests);
    fixture.detectChanges();
    expect(component.isFresh).toBe(true);
    component.selection.add('A');
    component.verified = true;
    const action = panel.actions[0];
    expect(component.canExecute(action)).toBe(true);

    fixture.componentRef.setInput('input',
      comparisonInput('onDependencyChange', {street: 'A', district: 'D2'}, ['{}district']));
    fixture.detectChanges();

    expect(requests).toHaveLength(2);
    expect(component.stale).toBe(true);
    expect(component.isFresh).toBe(false);
    expect(component.selection.size).toBe(0);
    expect(component.verified).toBe(false);
    expect(component.canExecute(action)).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('wfsQuery.staleResults');
    expect(fixture.nativeElement.querySelector('.refresh-button')).not.toBeNull();

    const service = TestBed.inject(WfsComparisonActionService);
    const verify = jest.spyOn(service, 'verify');
    const execute = jest.spyOn(service, 'execute');
    const reconcile = jest.spyOn(service, 'reconcile');
    component.selection.add('A');
    component.requestAction(action);
    component.executeAction();
    component.verify();
    component.reconcile(action);
    expect(verify).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(reconcile).not.toHaveBeenCalled();

    component.refreshComparison();
    expect(requests).toHaveLength(4);
    expect(requests[2].inputs).toEqual({street: 'A', district: 'D2'});
    answerMatched(requests, 2);
    fixture.detectChanges();
    expect(component.stale).toBe(false);
    expect(component.isFresh).toBe(true);
    expect(component.rows).toEqual([{status: 'matched', key: 'A', left: {id: 'A'}, right: {id: 'A'}}]);
  });

  it('triggers onDependencyChange for an observed field even when the signature repeats', () => {
    const requests = useDeferredReads();
    const panel = panelWithFields('onDependencyChange', ['{}street']);
    fixture.componentRef.setInput('panel', panel);
    fixture.componentRef.setInput('input', comparisonInput('onDependencyChange', {street: 'A', district: 'D1'}));
    fixture.detectChanges();
    expect(requests).toHaveLength(2);
    answerMatched(requests);

    fixture.componentRef.setInput('input',
      comparisonInput('onDependencyChange', {street: 'A', district: 'D1'}, ['{}street']));
    fixture.detectChanges();
    expect(requests).toHaveLength(4);
    answerMatched(requests, 2);
    fixture.detectChanges();
    expect(component.isFresh).toBe(true);
  });

  it('runs onOpen once, keeps the old result as stale after changes and supports manual refresh', () => {
    const requests = useDeferredReads();
    const panel = panelWithFields('onOpen');
    fixture.componentRef.setInput('panel', panel);
    fixture.componentRef.setInput('input', comparisonInput('onOpen', {street: 'A', district: 'D1'}));
    fixture.detectChanges();
    expect(requests).toHaveLength(2);
    answerMatched(requests);
    fixture.detectChanges();
    component.selection.add('A');
    component.verified = true;

    fixture.componentRef.setInput('input', comparisonInput('onOpen', {street: 'B', district: 'D1'}, ['{}street']));
    fixture.detectChanges();
    expect(requests).toHaveLength(2);
    expect(component.stale).toBe(true);
    expect(component.rows).toHaveLength(1);
    expect(component.selection.size).toBe(0);
    expect(component.verified).toBe(false);
    expect(component.canExecute(panel.actions[0])).toBe(false);

    component.refreshComparison();
    expect(requests).toHaveLength(4);
    expect(requests[2].inputs).toEqual({street: 'B', district: 'D1'});
    answerMatched(requests, 2);
    fixture.detectChanges();
    expect(component.isFresh).toBe(true);
  });

  it('ignores responses from a manual comparison after its inputs change', () => {
    const requests = useDeferredReads();
    const panel = panelWithFields('manual');
    fixture.componentRef.setInput('panel', panel);
    fixture.componentRef.setInput('input', comparisonInput('manual', {street: 'A', district: 'D1'}));
    fixture.detectChanges();
    expect(requests).toHaveLength(0);

    component.compare();
    expect(requests).toHaveLength(2);
    fixture.componentRef.setInput('input', comparisonInput('manual', {street: 'B', district: 'D1'}, ['{}street']));
    fixture.detectChanges();
    expect(component.isLoading).toBe(false);
    expect(component.rows).toHaveLength(0);
    component.selection.add('A');
    component.verified = true;
    expect(component.canExecute(panel.actions[0])).toBe(false);

    requests[0].response.next({body: [{id: 'OLD'}], truncated: false, complete: true});
    requests[1].response.next({body: [{id: 'OLD'}], truncated: false, complete: true});
    expect(component.rows).toHaveLength(0);
    expect(component.isFresh).toBe(false);

    component.compare();
    expect(requests).toHaveLength(4);
    expect(requests[2].inputs).toEqual({street: 'B', district: 'D1'});
    answerMatched(requests, 2);
    fixture.detectChanges();
    expect(component.rows).toEqual([{status: 'matched', key: 'A', left: {id: 'A'}, right: {id: 'A'}}]);
  });

  it('triggers geometry only when watchGeometry is enabled and geometry is a panel input', () => {
    const requests = useDeferredReads();
    const source = (taskId: number) => ({label: `API ${taskId}`, queryTaskId: taskId,
      inputs: [{parameter: 'x', coordinate: 'x' as const, crs: 'EPSG:25831'}],
      itemsPath: '', keyPath: 'id', columns: [{label: 'ID', path: 'id'}]});
    const makePanel = (watchGeometry: boolean) => ({title: 'Geometry', trigger: {
      mode: 'onDependencyChange' as const, watchGeometry
    }, left: source(1), right: source(2)});
    fixture.componentRef.setInput('panel', makePanel(false));
    fixture.componentRef.setInput('input', {mode: 'onDependencyChange' as const,
      left: {x: 1}, right: {x: 1}, geometry: 'P1', changedFields: [], geometryChanged: false});
    fixture.detectChanges();
    expect(requests).toHaveLength(2);
    answerMatched(requests);
    fixture.detectChanges();

    fixture.componentRef.setInput('input', {mode: 'onDependencyChange' as const,
      left: {x: 2}, right: {x: 2}, geometry: 'P2', changedFields: [], geometryChanged: true});
    fixture.detectChanges();
    expect(requests).toHaveLength(2);
    expect(component.stale).toBe(true);

    fixture.componentRef.setInput('panel', makePanel(true));
    fixture.detectChanges();
    expect(requests).toHaveLength(4);
    expect(requests[2].inputs).toEqual({x: 2});
    answerMatched(requests, 2);
    fixture.detectChanges();
    fixture.componentRef.setInput('input', {mode: 'onDependencyChange' as const,
      left: {x: 3}, right: {x: 3}, geometry: 'P3', changedFields: [], geometryChanged: true});
    fixture.detectChanges();
    expect(requests).toHaveLength(6);
    expect(requests[4].inputs).toEqual({x: 3});
  });

  it('preserves valid results when the language changes', () => {
    const requests = useDeferredReads();
    fixture.componentRef.setInput('panel', panelWithFields('manual'));
    fixture.componentRef.setInput('input', comparisonInput('manual', {street: 'A', district: 'D1'}));
    fixture.detectChanges();
    component.compare();
    answerMatched(requests);
    fixture.detectChanges();
    component.selection.add('A');
    const before = component.rows;
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', {wfsQuery: {key: 'Key EN', provenance: 'Source EN'}}, true);
    translate.use('en');
    fixture.detectChanges();

    expect(component.columnDefs[0].headerName).toBe('Key EN');
    expect(component.rows).toEqual(before);
    expect(component.isFresh).toBe(true);
    expect(component.selection.has('A')).toBe(true);
  });

  it('waits for required inputs before an automatic comparison starts', () => {
    const requests = useDeferredReads();
    fixture.componentRef.setInput('panel', panelWithFields('onDependencyChange', ['{}street']));
    fixture.componentRef.setInput('input', comparisonInput('onDependencyChange', undefined));
    fixture.detectChanges();
    expect(requests).toHaveLength(0);
    expect(component.hasRequiredInputs).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('wfsQuery.waiting');

    component.compare();
    expect(requests).toHaveLength(0);
    expect(component.left.status).toBe('waiting');
    expect(component.isFresh).toBe(false);

    fixture.componentRef.setInput('input',
      comparisonInput('onDependencyChange', {street: 'A', district: 'D1'}, ['{}street']));
    fixture.detectChanges();
    expect(requests).toHaveLength(2);
    answerMatched(requests);
    fixture.detectChanges();
    expect(component.isFresh).toBe(true);
  });
});
