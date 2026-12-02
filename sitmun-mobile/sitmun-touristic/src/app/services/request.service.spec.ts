import { TestBed } from '@angular/core/testing';

import { DatabaseService } from './database.service';
import { MapaService } from './mapa.service';
import { RequestService } from './request.service';

const WFS_RESPONSE = `<?xml version="1.0" encoding="UTF-8"?>
<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs" xmlns:poi="http://example.org/poi">
  <gml:featureMember xmlns:gml="http://www.opengis.net/gml">
    <poi:place>
      <poi:id>1</poi:id>
      <poi:name>Museu &amp; Arxiu</poi:name>
    </poi:place>
  </gml:featureMember>
  <gml:featureMember xmlns:gml="http://www.opengis.net/gml">
    <poi:place>
      <poi:id>2</poi:id>
      <poi:name>Castell</poi:name>
    </poi:place>
  </gml:featureMember>
</wfs:FeatureCollection>`;

describe('RequestService', () => {
  let service: RequestService;
  let database: { getCacheData: jest.Mock };

  beforeEach(() => {
    database = { getCacheData: jest.fn() };
    TestBed.configureTestingModule({
      providers: [
        { provide: DatabaseService, useValue: database },
        { provide: MapaService, useValue: {} },
      ],
    });
    service = TestBed.inject(RequestService);
  });

  const cachedXml = (response: string) =>
    database.getCacheData.mockResolvedValue([
      { request_date: Date.now(), request_format: 'xml', response },
    ]);

  it('should be created', () => {
    expect(service).toBeTruthy();
  });

  it('maps an XML response without namespaces through XPath', async () => {
    cachedXml(WFS_RESPONSE);
    const mapping = {
      input: {},
      namespaces: {},
      output: {
        id: { value: '/FeatureCollection/featureMember[pos]/place/id' },
        name: { value: '/FeatureCollection/featureMember[pos]/place/name' },
        label: { value: '${/FeatureCollection/featureMember[pos]/place/id}: ${/FeatureCollection/featureMember[pos]/place/name}', calculated: true },
      },
    };

    const result = await service.templateRequest({ url: 'http://example.org/wfs' }, mapping);

    expect(result.slice(0, 2)).toEqual([
      { id: '1', name: 'Museu & Arxiu', label: '1: Museu & Arxiu' },
      { id: '2', name: 'Castell', label: '2: Castell' },
    ]);
  });

  it('maps an XML response with namespace prefixes', async () => {
    cachedXml(WFS_RESPONSE);
    const mapping = {
      input: {},
      namespaces: {
        wfs: 'http://www.opengis.net/wfs',
        gml: 'http://www.opengis.net/gml',
        poi: 'http://example.org/poi',
      },
      output: {
        name: { value: '/wfs:FeatureCollection/gml:featureMember[pos]/poi:place/poi:name' },
      },
    };

    const result = await service.templateRequest({ url: 'http://example.org/wfs' }, mapping);

    expect(result.slice(0, 2)).toEqual([{ name: 'Museu & Arxiu' }, { name: 'Castell' }]);
  });

  it('maps a malformed XML response leniently instead of rejecting', async () => {
    cachedXml('<html><body><p>Error<br></body></html>');
    const mapping = { input: {}, namespaces: {}, output: { text: { value: '/html/body' } } };

    const result = await service.templateRequest({ url: 'http://example.org/wfs' }, mapping);

    expect(result[0]).toEqual({ text: 'Error' });
  });
});
