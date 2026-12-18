import { ChangeDetectionStrategy, Component } from '@angular/core';
import type { ICellRendererAngularComp } from '@ag-grid-community/angular';
import type { ICellRendererParams } from '@ag-grid-community/core';
import { TranslatePipe } from '@ngx-translate/core';
import type { QueryComparisonRow } from '../../../utils/wfs-query-comparison';

@Component({
  selector: 'app-wfs-comparison-provenance-cell',
  standalone: true,
  imports: [TranslatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrls: ['./wfs-comparison-provenance-cell.component.css'],
  template: `<span [class]="'provenance-badge provenance-' + status">{{ ('wfsQuery.' + status) | translate }}</span>`
})
export class WfsComparisonProvenanceCellComponent implements ICellRendererAngularComp {
  status: QueryComparisonRow['status'] = 'unknown';

  agInit(params: ICellRendererParams<QueryComparisonRow>): void {
    this.status = params.data?.status ?? 'unknown';
  }

  refresh(params: ICellRendererParams<QueryComparisonRow>): boolean {
    this.agInit(params);
    return true;
  }
}
