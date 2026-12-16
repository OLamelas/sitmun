import {
  ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, Input,
  Injector, OnChanges, OnDestroy, Output, SimpleChanges, inject
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { get as getProjection, transform } from 'ol/proj';
import type { AppTasks } from '@api/model/app-cfg';
import { WfsFieldQueryService } from '../../../services/wfs-field-query.service';
import type { WfsActionContext } from '../../../services/wfs-comparison-action.service';
import { wfsAttributeIdentity } from '../../../utils/wfs-attribute-policy';
import { WfsFieldQueries, WfsFieldQueryDraft, WfsQueryInput, queryInputValues, queryParameters, wfsPanels } from '../../../utils/wfs-field-query-draft';
import { QueryScalar, queryScalar } from '../../../utils/wfs-field-query-response';
import { WfsQueryComparisonComponent } from './wfs-query-comparison.component';

import {
  AttributeFormField, AttributeInput, AttributePresence, attributeInput,
  parseAttributeInput, attributeValuesEqual, attributeScalarValue, fieldUsesJson, fieldAllowsNull
} from '../../../utils/feature-attribute-draft';

type AttributeControls = {
  presence: FormControl<AttributePresence>;
  text: FormControl<string>;
};
interface FieldRow {
  field: AttributeFormField;
  group: FormGroup<AttributeControls>;
  initial: AttributeInput;
  error: string;
}

@Component({
  selector: 'app-feature-attribute-form',
  standalone: true,
  imports: [ReactiveFormsModule, TranslatePipe, WfsQueryComparisonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="attribute-editor" [attr.aria-busy]="busy || syncing || state === 'loading'">
      @if (state === 'loading') {
        <p class="attribute-notice" role="status">{{ 'featureAttribute.loading' | translate }}</p>
      } @else if (state === 'error') {
        <p class="attribute-notice attribute-notice-error" role="alert">{{ 'featureAttribute.loadError' | translate }}</p>
        <button type="button" (click)="retry.emit()">{{ 'featureAttribute.retry' | translate }}</button>
      } @else {
        @for (issue of issues; track issue) { <p class="attribute-notice attribute-notice-warning" role="status">{{ issue }}</p> }
        @if (syncing) {
          <p class="attribute-notice" role="status">{{ 'featureAttribute.saving' | translate }}</p>
        } @else if (pending) {
          <p class="attribute-notice" role="status">{{ 'featureAttribute.pendingServer' | translate }}</p>
        }
        @if (error && error !== 'attributeForbidden') {
          <p class="attribute-notice attribute-notice-error" role="alert">{{ ('featureAttribute.' + error) | translate }} {{ conflictLabels }}</p>
          @if (error === 'conflict') {
            <button type="button" [disabled]="busy" (click)="reload.emit()">{{ 'featureAttribute.reload' | translate }}</button>
          }
          @if (error === 'registrationFailed') {
            <button type="button" [disabled]="busy" (click)="retryRegistration.emit()">{{ 'featureAttribute.retry' | translate }}</button>
          }
          @if (error === 'unsafeData') {
            <button type="button" [disabled]="busy || syncing" (click)="reload.emit()">{{ 'featureAttribute.retry' | translate }}</button>
          }
          @if (error === 'localAttributeForbidden') {
            <button type="button" [disabled]="permissionDenied || busy || syncing || reconciliationBlocked" (click)="discardLocal.emit()">{{ 'featureAttribute.discardLocal' | translate }}</button>
          }
        }
        @if (rejectedNames.length) {
          <p class="attribute-notice attribute-notice-error" role="alert">{{ 'featureAttribute.attributeForbidden' | translate }} {{ rejectedNames.join(', ') }}</p>
          <button type="button" [disabled]="permissionDenied || busy || syncing || dirty || reconciliationBlocked" (click)="discardRejected.emit()">{{ 'featureAttribute.discardRejected' | translate }}</button>
          @if (dirty) { <p class="attribute-help">{{ 'featureAttribute.discardRejectedDirty' | translate }}</p> }
        }
        <form (submit)="submit($event)" novalidate>
          <fieldset [disabled]="permissionDenied || busy || syncing || reconciliationBlocked">
            <legend>{{ 'featureAttribute.fields' | translate }}</legend>
            <p class="attribute-help">{{ 'featureAttribute.draftHelp' | translate }}</p>
            @if (rows.length === 0) { <p class="attribute-notice">{{ 'featureAttribute.empty' | translate }}</p> }
            @for (row of rows; track row.field.name; let index = $index) {
              <div class="attribute-field" [class.attribute-field-readonly]="!row.field.editable">
                @if (row.field.editable) {
                  <label [for]="'attribute-value-' + index">
                    {{ label(row.field) }}
                    @if (row.field.schema?.minOccurs === '1') { <span class="attribute-required" aria-hidden="true">*</span> }
                  </label>
                  <div class="attribute-inputs">
                  @if (isReadUnknown(row)) {
                    <p class="attribute-help attribute-read-unknown" role="status">
                      {{ 'featureAttribute.nullReadUnknown' | translate }}
                    </p>
                  }
                    <fieldset class="attribute-value-container" [disabled]="queryPending(row) && !targetQuery(row)">
                     @if (targetQuery(row); as target) {
                       <select [id]="'attribute-value-' + index" class="attribute-value"
                          [value]="targetSelection(row, target)"
                          [disabled]="target.status !== 'ready' || queriesDisabled"
                          [attr.aria-label]="label(row.field)"
                          (change)="chooseTarget(target, $any($event.target).value)">
                          @if (targetSelection(row, target) === '-1') {
                            <option value="-1" disabled [selected]="true">{{ targetCurrentLabel(row) }}</option>
                          }
                         @if (target.status === 'ready') {
                           @for (option of target.options; track $index) {
                             <option [value]="$index">{{ option.label }}</option>
                           }
                         }
                       </select>
                     } @else if (!usesJson(row.field) && (enumerations(row.field).length > 0 || row.field.schema?.type === 'boolean')) {
                      <select [id]="'attribute-value-' + index" [formControl]="row.group.controls.text"
                        class="attribute-value" [attr.aria-required]="row.field.schema?.minOccurs === '1'"
                        [attr.aria-invalid]="row.error ? 'true' : null" [attr.aria-describedby]="'attribute-error-' + index">
                        @if (!options(row.field).includes(row.group.controls.text.value)) {
                          <option [value]="row.group.controls.text.value" disabled>{{ 'featureAttribute.choose' | translate }}</option>
                        }
                        @for (value of options(row.field); track value) { <option [value]="value">{{ value }}</option> }
                      </select>
                    } @else if (usesJson(row.field) || row.field.schema?.type === 'string') {
                      <textarea rows="2" [id]="'attribute-value-' + index" [formControl]="row.group.controls.text"
                        class="attribute-value" [attr.placeholder]="usesJson(row.field) ? 'JSON' : null" [attr.aria-required]="row.field.schema?.minOccurs === '1'"
                        [attr.aria-invalid]="row.error ? 'true' : null" [attr.aria-describedby]="'attribute-error-' + index"></textarea>
                    } @else {
                      <input type="text" [id]="'attribute-value-' + index" [formControl]="row.group.controls.text"
                        class="attribute-value" autocomplete="off" [attr.aria-required]="row.field.schema?.minOccurs === '1'"
                        [attr.inputmode]="row.field.schema?.type === 'int' ? 'numeric' : 'text'"
                        [attr.aria-invalid]="row.error ? 'true' : null" [attr.aria-describedby]="'attribute-error-' + index" />
                   }
                  </fieldset>
                  @if (allowsNull(row.field)) {
                    <button class="attribute-set-null" type="button"
                      [class.attribute-set-null-active]="row.group.controls.presence.value === 'null'"
                      [attr.aria-pressed]="row.group.controls.presence.value === 'null'"
                      [attr.aria-label]="'featureAttribute.setNullFor' | translate:{field:label(row.field)}"
                      (click)="setNull(row)">{{ 'featureAttribute.setNull' | translate }}</button>
                  }
                  </div>
                  <p [id]="'attribute-error-' + index" class="error">
                    @if (row.error) { {{ ('featureAttribute.' + row.error) | translate }} }
                  </p>
                } @else {
                  <div class="attribute-field-heading">
                    <label [for]="'attribute-readonly-' + index">{{ label(row.field) }}</label>
                    <span class="attribute-badge">{{ 'featureAttribute.readOnlyField' | translate }}</span>
                  </div>
                  <textarea readonly rows="2" [id]="'attribute-readonly-' + index" [value]="display(row.field)"
                    [attr.aria-describedby]="'attribute-reason-' + index"></textarea>
                  @if (row.field.readUnknown) {
                    <p class="attribute-help attribute-read-unknown" role="status">
                      {{ 'featureAttribute.nullReadUnknown' | translate }}
                    </p>
                  }
                  <div class="attribute-help" [id]="'attribute-reason-' + index">
                  @for (reason of row.field.reasons; track reason) { <p>{{ reason }}</p> }
                  </div>
                }
                @if (fieldQuery(row); as query) {
                  <div class="attribute-query" [attr.aria-busy]="query.status === 'loading'">
                    @if (usesSearch(query.binding)) {
                      <label>{{ 'wfsQuery.search' | translate }}
                        <input type="search" [value]="query.search" autocomplete="off" maxlength="4096"
                          (input)="queryDraft?.search(query.binding.field, $any($event.target).value)" />
                      </label>
                    }
                    @if (query.binding.trigger.mode !== 'debounce' && (query.binding.trigger.mode === 'manual' || query.status === 'idle' || query.status === 'error'
                      || query.status === 'invalidResponse' || query.status === 'empty' || query.status === 'ambiguous')) {
                      <button type="button" [disabled]="query.status === 'loading'"
                        (click)="queryDraft?.execute(query.binding.field)">{{ 'wfsQuery.consult' | translate }}</button>
                    }
                    @if (query.status !== 'idle' && query.status !== 'ready') {
                      <p role="status">{{ ('wfsQuery.' + query.status) | translate }}</p>
                    }
                    @if (query.truncated || query.rejected) {
                      <p role="status">
                        @if (query.truncated) { {{ 'wfsQuery.truncated' | translate }} }
                        @if (query.rejected) { {{ 'wfsQuery.rejected' | translate:{count:query.rejected} }} }
                      </p>
                    }
                    @if (query.rows.length) {
                      <table>
                        <caption>{{ label(row.field) }}</caption>
                        <thead><tr>
                          @for (path of query.binding.result.displayPaths; track $index) { <th scope="col">{{ path }}</th> }
                        </tr></thead>
                        <tbody>
                          @for (result of query.rows; track $index) {
                            <tr>@for (value of result; track $index) { <td>{{ value }}</td> }</tr>
                          }
                        </tbody>
                      </table>
                    }
                    @if (query.binding.result.mode === 'fill') {
                      @if (query.confirmation; as confirmation) {
                        <p role="status">{{ 'wfsQuery.replace' | translate:{field:targetLabel(query), value:confirmation.value} }}</p>
                        <button type="button" (click)="queryDraft?.confirm(query.binding.field, true)">
                          {{ 'wfsQuery.confirmReplace' | translate:{field:targetLabel(query)} }}</button>
                        <button type="button" (click)="queryDraft?.confirm(query.binding.field, false)">
                          {{ 'wfsQuery.keepFieldValue' | translate:{field:targetLabel(query)} }}</button>
                      }
                    }
                  </div>
                }
                @if (queryPending(row) && row.group.controls.presence.value !== 'null') {
                  <p role="status">{{ 'wfsQuery.pending' | translate }}</p>
                }
              </div>
            }
          </fieldset>
          <div class="attribute-actions">
          <p class="attribute-draft-status" role="status">{{ (dirty ? 'featureAttribute.draftChanged' : 'featureAttribute.draftClean') | translate }}</p>
           <button class="attribute-apply" type="submit" [disabled]="permissionDenied || busy || syncing || reconciliationBlocked || !dirty || unresolvedQuery">
            {{ 'featureAttribute.apply' | translate }}
          </button>
          <button type="button" [disabled]="busy || syncing" (click)="cancel.emit()">{{ 'featureAttribute.cancel' | translate }}</button>
          </div>
         </form>
        @if (panels.length) {
          @for (panel of panels; track $index; let index = $index) {
            <app-wfs-query-comparison [panel]="panel"
              [leftInputs]="panelInputs[index]?.left" [rightInputs]="panelInputs[index]?.right"
              [read]="readQuery" [disabled]="queriesDisabled"
              [actionContext]="actionContext" [actionBlocked]="queriesDisabled || dirty || pending" />
          }
        }
      }
    </section>
  `,
  styleUrl: './feature-attribute-form.component.css'
})
export class FeatureAttributeFormComponent implements OnChanges, OnDestroy {
  @Input() state: 'loading' | 'error' | 'ready' = 'loading';
  @Input() fields: AttributeFormField[] = [];
  @Input() issues: string[] = [];
  @Input() busy = false;
  @Input() permissionDenied = false;
  @Input() reconciliationBlocked = false;
  @Input() pending = false;
  @Input() syncing = false;
  @Input() error = '';
  @Input() conflictNames: string[] = [];
  @Input() rejectedNames: string[] = [];
  @Input() fieldQueries?: {config: WfsFieldQueries; tasks: AppTasks[]; actionUrl?: string; user?: string};
  @Input() queryPoint?: {crs: string; xy: [number, number]};
  @Input() querySavedFeatureId?: string;
  @Output() readonly dirtyChanged = new EventEmitter<boolean>();
  @Output() readonly apply = new EventEmitter<ReadonlyMap<string, AttributeInput>>();
  @Output() readonly cancel = new EventEmitter<void>();
  @Output() readonly retry = new EventEmitter<void>();
  @Output() readonly reload = new EventEmitter<void>();
  @Output() readonly retryRegistration = new EventEmitter<void>();
  @Output() readonly discardRejected = new EventEmitter<void>();
  @Output() readonly discardLocal = new EventEmitter<void>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly changeDetector = inject(ChangeDetectorRef);
  private readonly injector = inject(Injector);
  private readonly subscriptions: Subscription[] = [];
  private previousFields?: AttributeFormField[];
  rows: FieldRow[] = [];
  dirty = false;
  queryDraft?: WfsFieldQueryDraft;
  panelInputs: {left?: Record<string, QueryScalar>; right?: Record<string, QueryScalar>}[] = [];
  actionContext?: WfsActionContext;

  get panels() { return wfsPanels(this.fieldQueries?.config); }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['fieldQueries'] || changes['querySavedFeatureId']) {
      const url = this.fieldQueries?.actionUrl;
      const user = this.fieldQueries?.user;
      this.actionContext = url && user && typeof this.querySavedFeatureId === 'string'
        ? {url, user, featureId: this.querySavedFeatureId} : undefined;
    }
    if (this.previousFields === this.fields) {
      if (changes['fieldQueries']) this.initializeQueries();
      this.refreshQueries();
      return;
    }
    this.previousFields = this.fields;
    this.unsubscribe();
    this.rows = this.fields.map((field) => {
      let initial = field.initialInput ?? attributeInput(field.value, field.present, field.schema ?? undefined);
      if (field.editable && field.schema && !this.usesJson(field) && initial.presence === 'value' &&
          (field.schema.type === 'boolean' || this.enumerations(field).length > 0)) {
        // Select option values are canonical; retain the original lexical value
        // on the field so merely opening the form never mutates native data.
        try {
          const option = this.options(field).find((value) => attributeValuesEqual(field.schema!, field.value, value));
          initial = { ...initial, text: option ?? String(attributeScalarValue(field.schema, initial.text)) };
        }
        catch { /* Invalid drafts remain visible for normal field validation. */ }
      }
      const group = new FormGroup<AttributeControls>({
        presence: new FormControl(initial.presence, { nonNullable: true }),
        text: new FormControl(initial.text, { nonNullable: true })
      });
      let error = '';
      if (field.initialInput && field.schema) {
        try { parseAttributeInput(field.schema, field.initialInput); }
        catch (failure) { error = failure instanceof Error ? failure.message : 'invalidValue'; }
      }
      const row: FieldRow = { field, group, initial, error };
      this.subscriptions.push(group.controls.text.valueChanges.subscribe(() => {
        if (group.controls.presence.value !== 'value') group.controls.presence.setValue('value');
      }));
      this.subscriptions.push(group.valueChanges.subscribe(() => {
        this.queryDraft?.targetEdited(this.identity(row));
        this.refreshQueries();
        this.updateDirty();
      }));
      return row;
    });
    this.initializeQueries();
    this.refreshQueries();
    this.updateDirty();
  }

  get queriesDisabled(): boolean { return this.permissionDenied || this.busy || this.syncing || this.reconciliationBlocked; }
  get unresolvedQuery(): boolean {
    return this.rows.some((row) => this.queryPending(row) && row.group.controls.presence.value !== 'null');
  }

  queryPending(row: FieldRow): boolean { return this.queryDraft?.pending(this.identity(row)) ?? false; }
  fieldQuery(row: FieldRow) { return this.queryDraft?.state(this.identity(row)); }
  targetLabel(query: {binding: {result: {targetField?: string}}}): string {
    const identity = query.binding.result.targetField;
    return this.rows.find((row) => this.identity(row) === identity)?.field.name.split(':').at(-1) ?? identity ?? '';
  }
  targetQuery(row: FieldRow) {
    const identity = this.identity(row);
    return this.rows.map((item) => this.fieldQuery(item)).find((query) =>
      query?.binding.result.mode === 'select' && query.binding.result.targetField === identity);
  }
  targetSelection(_row: FieldRow, query: {selectedIndex: number}): string {
    return query.selectedIndex >= 0 ? String(query.selectedIndex) : '-1';
  }
  targetCurrentLabel(row: FieldRow): string {
    const presence = row.group.controls.presence.value;
    if (presence === 'null') return 'null';
    if (presence === 'value' && !row.group.controls.text.value) return '""';
    return row.group.controls.text.value || this.label(row.field);
  }
  chooseTarget(query: {binding: {field: string}}, value: string): void {
    const index = Number(value);
    if (Number.isInteger(index) && index >= 0) this.queryDraft?.choose(query.binding.field, index);
  }
  usesSearch(binding: {inputs: WfsQueryInput[]}): boolean { return binding.inputs.some((input) => input.fromSearch); }

  readonly readQuery = (id: number, inputs: Record<string, QueryScalar>) =>
    this.injector.get(WfsFieldQueryService).read(this.fieldQueries?.tasks ?? [], `task/${id}`, inputs);

  private identity(row: FieldRow): string { return row.field.schema ? wfsAttributeIdentity(row.field.schema) : ''; }

  private initializeQueries(): void {
    this.queryDraft?.destroy();
    const definition = this.fieldQueries?.config;
    if (!definition) {
      this.queryDraft = undefined;
      return;
    }
    const bindings = definition.bindings.filter((binding) => this.queryRow(binding.field)
      && binding.inputs.every((input) => !input.fromField || this.queryRow(input.fromField))
      && (!binding.result.targetField || this.queryRow(binding.result.targetField)?.field.editable));
    this.queryDraft = new WfsFieldQueryDraft(bindings, {
      field: this.readQueryField,
      coordinate: this.readQueryCoordinate,
      geometry: () => JSON.stringify(this.queryPoint),
      read: this.readQuery,
      scope: (id) => {
        const scope = this.fieldQueries?.tasks.find((task) => task.id === `task/${id}`)?.scope;
        return scope === 'SQL' || scope === 'API' ? scope : undefined;
      },
      normalize: (target, value) => this.resultInput(target, value),
      currentTarget: (target) => {
        const input = this.queryRow(target)?.group.getRawValue();
        if (!input || input.presence === 'absent') return undefined;
        return input;
      },
      assign: (target, text) => this.writeQueryTarget(target, {presence: 'value', text}),
      notify: () => {
        this.updateComparisonInputs();
        this.updateDirty();
      }
    });
  }

  private queryRow(identity: string): FieldRow | undefined {
    return this.rows.find((row) => row.field.verified && this.identity(row) === identity && !this.usesJson(row.field));
  }

  private readonly readQueryField = (identity: string): QueryScalar | undefined => {
    const row = this.queryRow(identity);
    if (!row?.field.schema || this.isReadUnknown(row) || this.queryPending(row)) return undefined;
    try {
      const input = row.field.editable ? row.group.getRawValue() : attributeInput(row.field.value, row.field.present, row.field.schema);
      const value = parseAttributeInput(row.field.schema, input);
      return queryScalar(value, '');
    } catch { return undefined; }
  };

  private readonly readQueryCoordinate = (input: WfsQueryInput): QueryScalar | undefined => {
    if (!this.queryPoint || !input.crs) return undefined;
    try {
      // OpenLayers coordinates are x/y: longitude/latitude for geographic
      // projections and easting/northing for projected coordinates.
      const {xy: point, crs: from} = this.queryPoint;
      const to = input.crs;
      const bundled = (globalThis as typeof globalThis & {
        ol?: {proj?: {get: typeof getProjection; transform: typeof transform}};
      }).ol?.proj;
      const xy = getProjection(from) && getProjection(to) ? transform(point, from, to)
        : bundled?.get(from) && bundled.get(to) ? bundled.transform(point, from, to) : undefined;
      if (!xy || xy.length < 2 || !xy.every(Number.isFinite)) return undefined;
      return input.coordinate === 'crs' ? input.crs : xy[input.coordinate === 'x' ? 0 : 1];
    } catch { return undefined; }
  };

  private resultInput(target: string, value: QueryScalar): string | undefined {
    const field = this.queryRow(target)?.field;
    if (!field?.schema || !field.editable || (field.schema.type === 'string' && typeof value !== 'string')) return undefined;
    try {
      const text = String(value);
      const parsed = parseAttributeInput(field.schema, {presence: 'value', text});
      if (field.schema.type === 'boolean' || this.enumerations(field).length) {
        return this.options(field).find((option) => attributeValuesEqual(field.schema!, parsed, option)) ?? text;
      }
      return text;
    } catch { return undefined; }
  }

  private writeQueryTarget(target: string, input: AttributeInput): void {
    const row = this.queryRow(target);
    if (!row?.field.editable) return;
    row.group.setValue(input, {emitEvent: false});
    row.error = '';
  }

  private refreshQueries(): void {
    this.queryDraft?.setEnabled(!this.queriesDisabled);
    this.queryDraft?.update();
    this.updateComparisonInputs();
  }

  private updateComparisonInputs(): void {
    const context = {field: this.readQueryField, coordinate: this.readQueryCoordinate};
    const params = (inputs: WfsQueryInput[]) => queryParameters(inputs, queryInputValues(inputs, context));
    const next = this.panels.map((panel) => ({left: params(panel.left.inputs), right: params(panel.right.inputs)}));
    if (JSON.stringify(next) !== JSON.stringify(this.panelInputs)) this.panelInputs = next;
  }

  enumerations(field: AttributeFormField): string[] {
    return field.schema?.facets.filter((facet) => facet.name === 'enumeration').map((facet) => facet.value) ?? [];
  }

  label(field: AttributeFormField): string { return field.name.split(':').at(-1)!; }
  get conflictLabels(): string { return this.conflictNames.join(', '); }
  usesJson(field: AttributeFormField): boolean { return !!field.schema && fieldUsesJson(field.schema); }
  allowsNull(field: AttributeFormField): boolean { return !!field.schema && fieldAllowsNull(field.schema); }
  isReadUnknown(row: FieldRow): boolean {
    return row.field.readUnknown === true && row.group.controls.presence.value === row.initial.presence &&
      row.group.controls.text.value === row.initial.text;
  }

  setNull(row: FieldRow): void {
    if (!this.allowsNull(row.field)) return;
    row.group.controls.text.setValue('', {emitEvent: false});
    row.group.controls.presence.setValue('null');
  }

  options(field: AttributeFormField): string[] {
    const values = this.enumerations(field);
    return [...new Set(values.length ? values.map((text) => {
      if (field.schema?.type === 'int') return String(Number(text));
      if (field.schema?.type === 'boolean') return String(text === 'true' || text === '1');
      return text;
    }) : ['true', 'false'])];
  }

  display(field: AttributeFormField): string {
    if (!field.present) return '∅';
    try { return JSON.stringify(field.value) ?? String(field.value); }
    catch { return String(field.value); }
  }

  /** Replace only verified conflicting rows, leaving all other controls untouched. */
  restoreLocalFields(values: ReadonlyMap<string, { present: boolean; value: unknown }>): boolean {
    const rows = [...values].map(([name, value]) => ({ row: this.rows.find((item) => item.field.name === name), value }));
    if (rows.some(({ row }) => !row?.field.schema || !row.field.editable)) return false;
    const replacements = rows.map(({ row, value }) => {
      const field = row!.field;
      let input = attributeInput(value.value, value.present, field.schema!);
      if (!this.usesJson(field) && input.presence === 'value' &&
          (field.schema!.type === 'boolean' || this.enumerations(field).length > 0)) {
        const option = this.options(field).find((item) => attributeValuesEqual(field.schema!, value.value, item));
        input = { ...input, text: option ?? String(attributeScalarValue(field.schema!, input.text)) };
      }
      return { row: row!, value, input };
    });
    for (const { row, value, input } of replacements) {
      row.field.present = value.present;
      row.field.value = value.value;
      row.initial = input;
      row.error = '';
      row.group.setValue(input, { emitEvent: false });
    }
    this.refreshQueries();
    this.updateDirty();
    return true;
  }

  private updateDirty(): void {
    this.dirty = this.unresolvedQuery || this.rows.some((row) => {
      if (!row.field.editable || !row.field.schema) return false;
      try {
        const value = parseAttributeInput(row.field.schema, row.group.getRawValue());
        return (value !== undefined) !== row.field.present || !attributeValuesEqual(row.field.schema, value, row.field.value);
      } catch {
        const input = row.group.getRawValue();
        return input.presence !== row.initial.presence || input.text !== row.initial.text ||
          !row.field.present && input.presence !== 'absent';
      }
    });
    this.dirtyChanged.emit(this.dirty);
    this.changeDetector.markForCheck();
  }

  submit(event: Event): void {
    event.preventDefault();
    if (this.permissionDenied || this.busy || this.syncing || this.reconciliationBlocked || !this.dirty || this.unresolvedQuery) return;
    const inputs = new Map<string, AttributeInput>();
    let invalid = false;
    for (const row of this.rows) {
      if (!row.field.editable || !row.field.schema) continue;
      const input = row.group.getRawValue();
      row.error = '';
      // Existing absence is not a write, but required fields must still be
      // supplied before Apply; optional absence parses to undefined and merges as a no-op.
      if (row.field.provisional && input.presence === 'absent') {
        row.error = 'required';
        invalid = true;
        continue;
      }
      try { parseAttributeInput(row.field.schema, input); }
      catch (error) { row.error = error instanceof Error ? error.message : 'invalidValue'; invalid = true; }
      inputs.set(row.field.name, input);
    }
    if (invalid) {
      this.changeDetector.detectChanges();
      const rowIndex = this.rows.findIndex((row) => !!row.error);
      const selector = `#attribute-value-${rowIndex}`;
      this.host.nativeElement.querySelector<HTMLElement>(selector)?.focus();
      return;
    }
    this.apply.emit(inputs);
  }

  private unsubscribe(): void { this.subscriptions.splice(0).forEach((sub) => sub.unsubscribe()); }
  ngOnDestroy(): void { this.queryDraft?.destroy(); this.unsubscribe(); }
}
