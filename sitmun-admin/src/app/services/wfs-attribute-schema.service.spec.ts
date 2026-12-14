import {provideHttpClient} from '@angular/common/http';
import {HttpTestingController, provideHttpClientTesting} from '@angular/common/http/testing';
import {TestBed} from '@angular/core/testing';
import {CartographyService} from '@app/domain';
import {WfsAttributeSchemaService} from './wfs-attribute-schema.service';

describe('WfsAttributeSchemaService', () => {
  let service: WfsAttributeSchemaService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({providers: [provideHttpClient(), provideHttpClientTesting(),
      {provide: CartographyService, useValue: {resourceService: {
        getResourceUrl: (path: string) => `/api/${path}`
      }}}]});
    service = TestBed.inject(WfsAttributeSchemaService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('shares one in-flight schema request between both task tabs', async () => {
    const first = service.load(8);
    const second = service.load(8);
    expect(second).toBe(first);
    http.expectOne('/api/cartographies/8/wfs-attribute-schema').flush({
      featureType: '{urn:a}roads', attributes: []
    });
    await expect(first).resolves.toMatchObject({featureType: '{urn:a}roads'});
    await expect(service.load(8)).resolves.toMatchObject({featureType: '{urn:a}roads'});
    http.expectNone('/api/cartographies/8/wfs-attribute-schema');
  });

  it('does not publish an obsolete response after cartography changes', async () => {
    let latestCartographyId: number | null = null;
    service.state$.subscribe((state) => latestCartographyId = state.cartographyId);
    const oldRequest = service.load(8);
    const currentRequest = service.load(9);
    http.expectOne('/api/cartographies/8/wfs-attribute-schema').flush({
      featureType: '{urn:a}roads', attributes: []
    });
    http.expectOne('/api/cartographies/9/wfs-attribute-schema').flush({
      featureType: '{urn:b}roads', attributes: []
    });
    await expect(oldRequest).resolves.toBeUndefined();
    await expect(currentRequest).resolves.toMatchObject({featureType: '{urn:b}roads'});
    expect(latestCartographyId).toBe(9);
  });
});
