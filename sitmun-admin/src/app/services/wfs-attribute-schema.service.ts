import {HttpClient} from '@angular/common/http';
import {Injectable, inject} from '@angular/core';
import {BehaviorSubject, firstValueFrom} from 'rxjs';
import {CartographyService} from '@app/domain';
import {WfsAttributeSchema, isWfsIdentity} from '@app/domain/task/models/wfs-attribute-policy';

export interface WfsAttributeSchemaState {
  cartographyId: number | null;
  schema?: WfsAttributeSchema;
  loading: boolean;
  error: boolean;
}

@Injectable({providedIn: 'root'})
export class WfsAttributeSchemaService {
  private readonly http = inject(HttpClient);
  private readonly cartographies = inject(CartographyService);
  private readonly stateSubject = new BehaviorSubject<WfsAttributeSchemaState>({
    cartographyId: null, loading: false, error: false
  });
  readonly state$ = this.stateSubject.asObservable();
  private request?: {cartographyId: number; revision: number; promise: Promise<WfsAttributeSchema | undefined>};
  private revision = 0;

  load(cartographyId: number | null, refresh = false): Promise<WfsAttributeSchema | undefined> {
    if (!cartographyId) {
      this.revision++;
      this.request = undefined;
      this.stateSubject.next({cartographyId: null, loading: false, error: false});
      return Promise.resolve(undefined);
    }
    const state = this.stateSubject.value;
    if (!refresh && state.cartographyId === cartographyId && state.schema) return Promise.resolve(state.schema);
    if (!refresh && this.request?.cartographyId === cartographyId) return this.request.promise;

    const revision = ++this.revision;
    this.stateSubject.next({cartographyId, loading: true, error: false});
    const promise = firstValueFrom(this.http.get<WfsAttributeSchema>(
      this.cartographies.resourceService.getResourceUrl(`cartographies/${cartographyId}/wfs-attribute-schema`)))
      .then((schema) => {
        if (!this.valid(schema)) throw new Error('Invalid WFS schema');
        if (revision !== this.revision) return undefined;
        this.stateSubject.next({cartographyId, schema, loading: false, error: false});
        return schema;
      })
      .catch(() => {
        if (revision === this.revision) this.stateSubject.next({cartographyId, loading: false, error: true});
        return undefined;
      })
      .finally(() => {
        if (this.request?.revision === revision) this.request = undefined;
      });
    this.request = {cartographyId, revision, promise};
    return promise;
  }

  private valid(schema: WfsAttributeSchema): boolean {
    return !!schema && isWfsIdentity(schema.featureType) && Array.isArray(schema.attributes)
      && schema.attributes.length <= 4096
      && schema.attributes.every((field) => !!field && typeof field.name === 'string'
        && typeof field.namespace === 'string' && typeof field.geometry === 'boolean'
        && typeof field.type === 'string' && !!field.type.trim()
        && isWfsIdentity(`{${field.namespace}}${field.name}`))
      && new Set(schema.attributes.map((field) => `{${field.namespace}}${field.name}`)).size === schema.attributes.length;
  }
}
