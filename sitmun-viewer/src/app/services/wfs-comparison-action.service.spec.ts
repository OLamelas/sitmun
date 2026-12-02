import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { WfsComparisonActionService } from './wfs-comparison-action.service';

describe('WFS comparison action session', () => {
  const url = '/proxy/1/2/WFS-ACTION/3';
  const context = {url, featureId: 'address.1', user: 'alice'};

  it('retains an uncertain action when the panel closes and permits reconciliation, not replay', () => {
    TestBed.configureTestingModule({providers: [provideHttpClient(), provideHttpClientTesting()]});
    const service = TestBed.inject(WfsComparisonActionService);
    const http = TestBed.inject(HttpTestingController);
    service.verify(context).subscribe();
    http.expectOne(`${url}/verify`).flush({kind: 'saved', receipt: 'receipt'});

    const items = [{key: '0012', values: {reference: '0012'}}];
    const subscription = service.execute(context, 22, items).subscribe();
    const execute = http.expectOne(`${url}/execute`);
    expect(execute.request.body).toEqual({featureId: 'address.1', receipt: 'receipt', actionTaskId: 22, items});
    subscription.unsubscribe();
    expect(execute.cancelled).toBe(true);
    expect(service.hasUnknown(context)).toBe(true);
    service.execute({...context}, 22, items).subscribe();
    http.expectNone(`${url}/execute`);

    service.reconcile(context, 22).subscribe();
    http.expectOne(`${url}/reconcile`).flush({outcome: 'reconciled'});
    expect(service.hasUnknown(context)).toBe(false);
    http.verify();
  });
});
