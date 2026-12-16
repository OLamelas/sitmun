import { provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { WfsComparisonActionService } from '../../../services/wfs-comparison-action.service';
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

  it('selects and clears all selectable rows from the header checkbox', () => {
    fixture.componentRef.setInput('read', (id: number) => of({
      body: id === 1 ? [{id: 'A'}, {id: 'B'}, {name: 'missing-key'}] : [{id: 'C'}],
      truncated: false,
      complete: true,
    }));
    component.compare();

    expect(component.selectableRows.map((row) => row.key)).toEqual(['A', 'B', 'C']);
    expect(component.allSelected).toBe(false);
    component.toggleAll(true);
    expect([...component.selection].sort()).toEqual(['A', 'B', 'C']);
    expect(component.allSelected).toBe(true);
    expect(component.partiallySelected).toBe(false);

    component.select(component.rows.find((row) => row.key === 'B')!, false);
    expect(component.allSelected).toBe(false);
    expect(component.partiallySelected).toBe(true);
    component.toggleAll(false);
    expect(component.selection.size).toBe(0);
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
});
