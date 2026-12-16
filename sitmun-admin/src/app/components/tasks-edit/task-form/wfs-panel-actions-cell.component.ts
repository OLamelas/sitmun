import {ChangeDetectionStrategy, Component} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {MatTooltipModule} from '@angular/material/tooltip';
import {ICellRendererAngularComp} from '@ag-grid-community/angular';
import {ICellRendererParams} from '@ag-grid-community/core';
import {TranslatePipe} from '@ngx-translate/core';
import {WfsQueryPanel} from '@app/domain/task/models/wfs-field-queries';

type PanelActionsParams = ICellRendererParams<WfsQueryPanel> & {
  edit: (panel: WfsQueryPanel) => void;
  remove: (panel: WfsQueryPanel) => void;
  enabled: () => boolean;
};

@Component({
  selector: 'app-wfs-panel-actions-cell',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe],
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrls: ['./wfs-panel-actions-cell.component.css'],
  template: `
    @if (params.data; as panel) {
      <span class="wfs-panel-actions">
        <button mat-icon-button type="button" [disabled]="!params.enabled()"
          [attr.aria-label]="'wfsQuery.configure' | translate" [matTooltip]="'wfsQuery.configure' | translate"
          (click)="$event.stopPropagation(); params.edit(panel)">
          <mat-icon class="material-icons-round">edit</mat-icon>
        </button>
        <button mat-icon-button type="button" [disabled]="!params.enabled()"
          [attr.aria-label]="'wfsQuery.remove' | translate" [matTooltip]="'wfsQuery.remove' | translate"
          (click)="$event.stopPropagation(); params.remove(panel)">
          <mat-icon class="material-icons-round">delete</mat-icon>
        </button>
      </span>
    }
  `
})
export class WfsPanelActionsCellComponent implements ICellRendererAngularComp {
  params!: PanelActionsParams;
  agInit(params: PanelActionsParams): void { this.params = params; }
  refresh(params: PanelActionsParams): boolean { this.params = params; return true; }
}
