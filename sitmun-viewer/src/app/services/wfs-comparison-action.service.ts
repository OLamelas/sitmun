import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable, catchError, map, of, tap, timeout } from 'rxjs';
import type { QueryScalar } from '../utils/wfs-field-query-response';

export interface WfsActionContext { url: string; featureId: string; user: string; }
export interface WfsActionItem { key: string; values: Record<string, QueryScalar>; }
export type WfsActionOutcome = 'success' | 'failed' | 'unknown' | 'reconciled';

interface Session {
  receipt?: string;
  outcomes: Map<number, WfsActionOutcome>;
}

/** Kept in memory for this viewer tab, including when the WFS panel closes. */
@Injectable({providedIn: 'root'})
export class WfsComparisonActionService {
  private readonly http = inject(HttpClient);
  private readonly sessions = new Map<string, Session>();

  outcome(context: WfsActionContext, action: number): WfsActionOutcome | undefined {
    return this.sessions.get(this.key(context))?.outcomes.get(action);
  }

  hasUnknown(context: WfsActionContext): boolean {
    const outcomes = this.sessions.get(this.key(context))?.outcomes;
    return !!outcomes && [...outcomes.values()].includes('unknown');
  }

  verify(context: WfsActionContext): Observable<'verifiedState' | 'saved'> {
    const session = this.session(context);
    const resume = this.hasUnknown(context) ? session.receipt : undefined;
    return this.post<{receipt: string; kind: 'verifiedState' | 'saved'}>(context, 'verify', {receipt: resume}).pipe(map((result) => {
      session.receipt = result.receipt;
      if (!resume) session.outcomes.clear();
      return result.kind;
    }));
  }

  execute(context: WfsActionContext, action: number, items: WfsActionItem[]): Observable<WfsActionOutcome> {
    const session = this.session(context);
    if (!session.receipt || session.outcomes.get(action) === 'unknown') return of('unknown');
    // An aborted browser request is also uncertain until the server is asked.
    session.outcomes.set(action, 'unknown');
    return this.run(context, session, 'execute', action, items);
  }

  reconcile(context: WfsActionContext, action: number): Observable<WfsActionOutcome> {
    const session = this.session(context);
    if (!session.receipt || session.outcomes.get(action) !== 'unknown') return of('unknown');
    return this.run(context, session, 'reconcile', action);
  }

  private run(context: WfsActionContext, session: Session, operation: 'execute' | 'reconcile',
    actionTaskId: number, items?: WfsActionItem[]): Observable<WfsActionOutcome> {
    return this.post<{outcome: WfsActionOutcome}>(context, operation, {receipt: session.receipt, actionTaskId, items}).pipe(
      map(({outcome}) => outcome),
      catchError((error: unknown) => of<WfsActionOutcome>(operation === 'execute' && error instanceof HttpErrorResponse &&
        [400, 401, 403, 409, 413].includes(error.status) ? 'failed' : 'unknown')),
      tap((outcome) => session.outcomes.set(actionTaskId, outcome))
    );
  }

  private post<T>(context: WfsActionContext, operation: string, payload: object): Observable<T> {
    return this.http.post<T>(`${context.url}/${operation}`, {featureId: context.featureId, ...payload}).pipe(timeout(45000));
  }

  private session(context: WfsActionContext): Session {
    const key = this.key(context);
    let session = this.sessions.get(key);
    if (!session) {
      session = {outcomes: new Map()};
      this.sessions.set(key, session);
    }
    return session;
  }

  private key(context: WfsActionContext): string {
    return JSON.stringify([context.user, context.url, context.featureId]);
  }
}
