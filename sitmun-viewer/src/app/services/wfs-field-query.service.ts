import { HttpClient, HttpErrorResponse, HttpParameterCodec, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, throwError, timeout } from 'rxjs';
import { InvalidQueryInputError, QueryResponseFormatError, QueryScalar, queryScalar } from '../utils/wfs-field-query-response';

interface ProfileQueryTask {
  id: string;
  scope?: string;
  wfsReadUrl?: string;
  wfsReadInputTypes?: Readonly<Record<string, string>>;
}

export interface FieldQueryResponse {
  body: unknown;
  truncated: boolean;
  complete?: boolean;
}

class QueryParameterCodec implements HttpParameterCodec {
  encodeKey(value: string): string { return encodeURIComponent(value); }
  encodeValue(value: string): string { return encodeURIComponent(value); }
  decodeKey(value: string): string { return decodeURIComponent(value); }
  decodeValue(value: string): string { return decodeURIComponent(value); }
}

/** Executes only a task already published in the active profile; never accepts a URL from a binding. */
@Injectable({providedIn: 'root'})
export class WfsFieldQueryService {
  private readonly http = inject(HttpClient);

  read(tasks: readonly ProfileQueryTask[], id: string,
    inputs: Readonly<Record<string, QueryScalar>>): Observable<FieldQueryResponse> {
    const matches = tasks.filter((task) => task.id === id);
    const task = matches[0];
    if (matches.length !== 1 || !task.wfsReadUrl || !['SQL', 'API'].includes(task.scope ?? '')) {
      throw new Error('incompatibleQuery');
    }
    let params = new HttpParams({encoder: new QueryParameterCodec()});
    for (const [name, value] of Object.entries(inputs)) {
      params = params.set(name, this.queryValue(name, value, task.wfsReadInputTypes?.[name]));
    }
    return this.http.get<unknown>(task.wfsReadUrl, {params, observe: 'response'}).pipe(
      timeout(30000),
      map((response) => ({
        body: response.body,
        truncated: response.headers.get('X-SITMUN-Truncated')?.toLowerCase() === 'true',
        // API tasks have no declared completeness contract; an absent truncation
        // header does not prove that the response contains every page.
        complete: task.scope === 'SQL' && response.headers.get('X-SITMUN-Truncated')?.toLowerCase() !== 'true'
      })),
      catchError((error: unknown) => throwError(() =>
        error instanceof HttpErrorResponse && error.status >= 200 && error.status < 300
          ? new QueryResponseFormatError('invalidResponse') : error))
    );
  }

  private queryValue(name: string, value: QueryScalar, type: string | undefined): string {
    try {
      const text = String(queryScalar(value, ''));
      if (!name || ['limit', 'offset'].includes(name.toLowerCase()) ||
          !text.trim() || text.length > 4096 || text.includes('#{') || !this.acceptsType(text, type)) {
        throw new InvalidQueryInputError('invalidQueryInput');
      }
      return text;
    } catch {
      throw new InvalidQueryInputError('invalidQueryInput');
    }
  }

  private acceptsType(value: string, type: string | undefined): boolean {
    const text = value.trim();
    switch (type) {
      case 'integer': {
        const number = Number(text);
        return /^[+-]?\d+$/.test(text) && number >= -2147483648 && number <= 2147483647;
      }
      case 'number': return /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text) && Number.isFinite(Number(text));
      case 'boolean': return /^(true|false)$/i.test(text);
      case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text))
        && new Date(text).toISOString().startsWith(text);
      case 'timestamp': return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text) && Number.isFinite(Date.parse(text));
      default: return true;
    }
  }
}
