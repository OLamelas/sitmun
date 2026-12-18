import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import type { ICellRendererParams } from '@ag-grid-community/core';
import { WfsComparisonProvenanceCellComponent } from './wfs-comparison-provenance-cell.component';

describe('WfsComparisonProvenanceCellComponent', () => {
  let fixture: ComponentFixture<WfsComparisonProvenanceCellComponent>;
  let component: WfsComparisonProvenanceCellComponent;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [WfsComparisonProvenanceCellComponent],
      providers: [provideTranslateService()]
    }).compileComponents();
    fixture = TestBed.createComponent(WfsComparisonProvenanceCellComponent);
    component = fixture.componentInstance;
  });

  afterEach(() => fixture.destroy());

  it.each(['matched', 'leftOnly', 'rightOnly', 'unknown', 'invalid'] as const)(
    'renders translated %s provenance badge',
    (status) => {
      component.agInit({data: {status}} as ICellRendererParams);
      fixture.detectChanges();

      const badge = fixture.nativeElement.querySelector('.provenance-badge') as HTMLElement;
      expect(badge.classList).toContain(`provenance-${status}`);
      expect(badge.textContent).toContain(`wfsQuery.${status}`);
    }
  );
});
