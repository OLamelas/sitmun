import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { WfsFieldQueryService } from './wfs-field-query.service';

describe('WfsFieldQueryService', () => {
  let service: WfsFieldQueryService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({providers: [provideHttpClient(), provideHttpClientTesting()]});
    service = TestBed.inject(WfsFieldQueryService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('uses the authorized profile URL, encodes values and exposes SQL completeness', () => {
    let result: unknown;
    service.read([{id: 'task/72', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/72'}],
      'task/72', {street: 'A+B', number: 0, active: false}).subscribe((value) => result = value);
    const request = http.expectOne((req) => req.url === '/proxy/1/2/WFS-SQL/72');
    expect(request.request.method).toBe('GET');
    expect(request.request.urlWithParams).toContain('street=A%2BB');
    expect(request.request.params.get('number')).toBe('0');
    expect(request.request.params.get('active')).toBe('false');
    request.flush([{id: '0012'}], {headers: {'X-SITMUN-Truncated': 'true'}});
    expect(result).toEqual({body: [{id: '0012'}], truncated: true, complete: false});
  });

  it('accepts SQL as complete only when the proxy did not truncate the bounded result', () => {
    let result: unknown;
    service.read([{id: 'task/1', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/1'}], 'task/1', {})
      .subscribe((value) => result = value);
    http.expectOne('/proxy/1/2/WFS-SQL/1').flush([{id: 'A'}]);
    expect(result).toEqual({body: [{id: 'A'}], truncated: false, complete: true});
  });

  it('treats API completeness as unknown without an explicit contract', () => {
    let result: unknown;
    service.read([{id: 'task/1', scope: 'API', wfsReadUrl: '/proxy/1/2/WFS-API/1'}], 'task/1', {})
      .subscribe((value) => result = value);
    http.expectOne('/proxy/1/2/WFS-API/1').flush([{id: 'A'}]);
    expect(result).toEqual({body: [{id: 'A'}], truncated: false, complete: false});
  });

  it('rejects absent, ambiguous or non-proxied profile tasks', () => {
    const task = {id: 'task/1', scope: 'URL', url: 'https://example.org'};
    expect(() => service.read([task], 'task/1', {})).toThrow('incompatibleQuery');
    expect(() => service.read([], 'task/1', {})).toThrow('incompatibleQuery');
    expect(() => service.read([task, task], 'task/1', {})).toThrow('incompatibleQuery');
    http.expectNone(() => true);
  });

  it('cancels the request when the subscriber unsubscribes', () => {
    const subscription = service.read([{id: 'task/1', scope: 'API', wfsReadUrl: '/proxy/1/2/WFS-API/1'}],
      'task/1', {}).subscribe();
    const request = http.expectOne('/proxy/1/2/WFS-API/1');
    subscription.unsubscribe();
    expect(request.cancelled).toBe(true);
  });

  it('rejects reserved names and unsafe numeric inputs before making a request', () => {
    const tasks = [{id: 'task/1', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/1'}];
    expect(() => service.read(tasks, 'task/1', {limit: 1})).toThrow('invalidQueryInput');
    expect(() => service.read(tasks, 'task/1', {id: 9007199254740992})).toThrow('invalidQueryInput');
    http.expectNone(() => true);
  });

  it('does not query when a mapped draft value is incompatible with the SQL type', () => {
    const tasks = [{id: 'task/1', scope: 'SQL', wfsReadUrl: '/proxy/1/2/WFS-SQL/1',
      wfsReadInputTypes: {number: 'integer'}}];
    expect(() => service.read(tasks, 'task/1', {number: '1.5'})).toThrow('invalidQueryInput');
    http.expectNone(() => true);
  });
});
