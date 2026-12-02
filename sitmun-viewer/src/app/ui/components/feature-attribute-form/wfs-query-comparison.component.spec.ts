import { provideHttpClient } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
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

  it('marks API comparison absences unknown and blocks secondary writes', () => {
    component.compare();
    component.verified = true;
    component.selection.add('A');

    expect(component.left.status).toBe('unknown');
    expect(component.rows).toEqual([{status: 'unknown', key: 'A', left: {id: 'A'}}]);
    expect(component.canExecute(component.panel.actions![0])).toBe(false);
  });
});
