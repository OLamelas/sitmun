#!/usr/bin/env node
/**
 * Local secured WMS stub for root Playwright viewer E2E.
 *
 * DiBa/ArcGIS-style behavior for sitmun-viewer-app#164 (CAE1M / PCE5M oracle):
 * - DescribeLayer → RequestNotAllowed
 * - GetCapabilities Style/LegendURL → /legend (distinct from /wms MapServer path)
 * - GetLegendGraphic on /wms fails (native SITNA getLegend path cannot paint)
 * - GET /legend returns a stable PNG (>100 bytes) for Capas + LegendURL fallback
 * - GetFeatureInfo advertised in capabilities (application/json) so SITNA sets INFO_FORMAT;
 *   wrap.getFeatureInfo only parses when Content-Type equals that param.
 * - GetFeatureInfo for 34_TOPO_TX / tu007rts_ccavalls → JSON FeatureCollection (or XML fixture)
 * - GetFeatureInfo for 03_ALTI_LN alone → JSON FeatureCollection (#202 guard)
 * - /last-query → names and values of recent upstream queries
 *
 * /wfs (same process): WFS 2.0.0 GetCapabilities with GetFeature GET and no CountDefault,
 * plus GetFeature GML2 for type e2e_wfs_point (include-list fields code and place, plus secret).
 * /wfs-inspire: DescribeFeatureType only, an XML Schema with no `xsd:` prefix (INSPIRE style, #419).
 * /embed/viewer?path=/embedded-map/…: host page that frames the viewer from another origin (#416).
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import { urls } from '../ports.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const GFI_XML_PATH = join(__dirname, '../mia-cross/fixtures/gfi-34_TOPO_TX.xml');
/** GML2 FeatureCollection — id prefix 34_TOPO_TX. maps to the queryable layer. */
const GFI_GML = `<?xml version="1.0" encoding="UTF-8"?>
<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs" xmlns:gml="http://www.opengis.net/gml" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <gml:featureMember>
    <34_TOPO_TX fid="34_TOPO_TX.1">
      <gml:name>e2e-gfi-click</gml:name>
      <id>1</id>
      <name>e2e-gfi-click</name>
    </34_TOPO_TX>
  </gml:featureMember>
</wfs:FeatureCollection>
`;

let GFI_XML = GFI_GML;
try {
  GFI_XML = readFileSync(GFI_XML_PATH, 'utf8');
} catch {
  GFI_XML = GFI_GML;
}

// Coordinates in EPSG:25831 (viewer map CRS) so ol.format.GeoJSON readFeatures does not throw.
const GFI_JSON = JSON.stringify({
  type: 'FeatureCollection',
  crs: { type: 'name', properties: { name: 'EPSG:25831' } },
  features: [
    {
      type: 'Feature',
      id: '34_TOPO_TX.1',
      geometry: {
        type: 'Point',
        coordinates: [422500, 4608500],
      },
      properties: {
        id: 1,
        name: 'e2e-gfi-click',
      },
    },
  ],
});

/** Altimetría (GEO 10007) answer for the shared-service identify guard (#202). */
const GFI_ALTI_JSON = JSON.stringify({
  type: 'FeatureCollection',
  crs: { type: 'name', properties: { name: 'EPSG:25831' } },
  features: [
    {
      type: 'Feature',
      id: '03_ALTI_LN.1',
      geometry: { type: 'Point', coordinates: [422500, 4608500] },
      properties: { id: 2, name: 'e2e-gfi-alti' },
    },
  ],
});

const { hostname: HOST, port: PORT } = new URL(urls.wmsStub);
const USER = 'e2e-wms';
const PASSWORD = 'e2e-wms-secret';
const EXPECTED_AUTH = `Basic ${Buffer.from(`${USER}:${PASSWORD}`).toString('base64')}`;

// OnlineResource must be the stub base URL so proxy middleware can rewrite it to
// the public proxy path (empty OnlineResource made OL GetMap hit the viewer origin).
const STUB_WMS_URL = `${urls.wmsStub}/wms`;
const STUB_LEGEND_URL = `${urls.wmsStub}/legend`;
const STUB_WFS_URL = `${urls.wmsStub}/wfs`;
const WFS_TYPE_NAME = 'e2e_wfs_point';
const EDIT_NAMESPACE = 'urn:sitmun:e2e:addresses';
const EDIT_SCHEMA = `
<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:gml="http://www.opengis.net/gml"
  xmlns:a="${EDIT_NAMESPACE}" targetNamespace="${EDIT_NAMESPACE}" elementFormDefault="qualified">
  <xsd:element name="address" type="a:AddressType"/>
  <xsd:complexType name="AddressType">
    <xsd:sequence>
      <xsd:element name="street" type="xsd:string"/>
      <xsd:element name="portal" type="xsd:string"/>
      <xsd:element name="geometry" type="gml:PointPropertyType"/>
    </xsd:sequence>
  </xsd:complexType>
</xsd:schema>`;
function editCapabilities(path) {
  const endpoint = `${urls.wmsStub}${path}`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<wfs:WFS_Capabilities xmlns:wfs="http://www.opengis.net/wfs" xmlns:ows="http://www.opengis.net/ows"
  xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:a="${EDIT_NAMESPACE}" version="1.1.0">
  <ows:ServiceIdentification>
    <ows:Title>E2E WFS edit service</ows:Title>
    <ows:ServiceType>WFS</ows:ServiceType>
    <ows:ServiceTypeVersion>1.1.0</ows:ServiceTypeVersion>
  </ows:ServiceIdentification>
  <ows:OperationsMetadata>
    <ows:Operation name="GetFeature"><ows:DCP><ows:HTTP><ows:Get xlink:href="${endpoint}"/></ows:HTTP></ows:DCP></ows:Operation>
    <ows:Operation name="DescribeFeatureType"><ows:DCP><ows:HTTP><ows:Get xlink:href="${endpoint}"/></ows:HTTP></ows:DCP></ows:Operation>
    <ows:Operation name="Transaction"><ows:DCP><ows:HTTP><ows:Post xlink:href="${endpoint}"/></ows:HTTP></ows:DCP></ows:Operation>
  </ows:OperationsMetadata>
  <wfs:FeatureTypeList>
    <wfs:FeatureType>
      <wfs:Name>a:address</wfs:Name><wfs:Title>Address</wfs:Title>
      <wfs:DefaultSRS>urn:ogc:def:crs:EPSG::25831</wfs:DefaultSRS>
    </wfs:FeatureType>
  </wfs:FeatureTypeList>
</wfs:WFS_Capabilities>`;
}
const editProperties = new Map();

function addressWfs(method, path, url, req, res) {
  // The SITNA capabilities parser preserves namespace prefixes for HTTP URIs.
  const namespace = path.includes('/map-save-') ? 'https://sitmun.org/e2e/addresses' : EDIT_NAMESPACE;
  const operation = [...url.searchParams].find(([name]) => name.toUpperCase() === 'REQUEST')?.[1]?.toLowerCase();
  if (operation !== 'getcapabilities') {
    console.error(`[e2e-wms-stub] WFS ${method} ${operation || 'transaction'} ${path}`);
  }
  if (method === 'GET' && ['getcapabilities', 'describefeaturetype'].includes(operation)) {
    res.writeHead(200, {'Content-Type': 'application/xml'});
    res.end((operation === 'getcapabilities' ? editCapabilities(path) : EDIT_SCHEMA)
      .replaceAll(EDIT_NAMESPACE, namespace));
    return;
  }
  if (method === 'GET' && operation === 'getfeature') {
    const properties = editProperties.get(path) ?? {street: 'C001', portal: '0001'};
    const outputFormat = [...url.searchParams].find(([name]) => name.toLowerCase() === 'outputformat')?.[1] ?? '';
    if (outputFormat.toLowerCase().includes('json')) {
      res.writeHead(200, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({type: 'FeatureCollection', features: [{
        type: 'Feature', id: 'address.1', geometry: {type: 'Point', coordinates: [422500, 4608500]},
        properties
      }]}));
      return;
    }
    res.writeHead(200, {'Content-Type': 'application/xml'});
    res.end(`<?xml version="1.0" encoding="UTF-8"?>
<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs" xmlns:gml="http://www.opengis.net/gml"
  xmlns:a="${namespace}">
  <gml:featureMember><a:address fid="address.1">
    <a:street>${properties.street}</a:street><a:portal>${properties.portal}</a:portal>
    <a:geometry><gml:Point srsName="urn:ogc:def:crs:EPSG::25831"><gml:coordinates>422500,4608500</gml:coordinates></gml:Point></a:geometry>
  </a:address></gml:featureMember>
</wfs:FeatureCollection>`);
    return;
  }
  if (method === 'POST') {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      // OpenLayers writes unprefixed WFS elements; other clients use wfs:.
      const property = (field) => body.match(new RegExp(
        `<(?:[\\w.-]+:)?Name(?:\\s[^>]*)?>\\s*(?:[\\w.-]+:)?${field}\\s*</(?:[\\w.-]+:)?Name>\\s*` +
        `<(?:[\\w.-]+:)?Value(?:\\s[^>]*)?>([^<]+)</(?:[\\w.-]+:)?Value>`
      ))?.[1];
      const street = property('street');
      const portal = property('portal');
      if (!street || !portal || !body.includes('fid="address.1"')) {
        res.writeHead(400).end();
        return;
      }
      editProperties.set(path, {street, portal});
      res.writeHead(200, {'Content-Type': 'application/xml'});
      res.end(`<wfs:TransactionResponse xmlns:wfs="http://www.opengis.net/wfs">
        <wfs:TransactionSummary><wfs:totalUpdated>1</wfs:totalUpdated></wfs:TransactionSummary>
      </wfs:TransactionResponse>`);
    });
    return;
  }
  res.writeHead(405).end();
}

const WFS_CAPABILITIES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<wfs:WFS_Capabilities version="2.0.0" xmlns:wfs="http://www.opengis.net/wfs" xmlns:ows="http://www.opengis.net/ows" xmlns:xlink="http://www.w3.org/1999/xlink">
  <ows:ServiceIdentification>
    <ows:Title>E2E WFS stub</ows:Title>
    <ows:Abstract>E2E WFS capabilities stub</ows:Abstract>
    <ows:ServiceType>WFS</ows:ServiceType>
    <ows:ServiceTypeVersion>2.0.0</ows:ServiceTypeVersion>
  </ows:ServiceIdentification>
  <ows:OperationsMetadata>
    <ows:Operation name="GetFeature">
      <ows:DCP>
        <ows:HTTP>
          <ows:Get xlink:href="${STUB_WFS_URL}"/>
        </ows:HTTP>
      </ows:DCP>
    </ows:Operation>
    <ows:Operation name="DescribeFeatureType">
      <ows:DCP>
        <ows:HTTP>
          <ows:Get xlink:href="${STUB_WFS_URL}"/>
        </ows:HTTP>
      </ows:DCP>
    </ows:Operation>
  </ows:OperationsMetadata>
  <FeatureTypeList>
    <FeatureType>
      <Name>${WFS_TYPE_NAME}</Name>
      <Title>${WFS_TYPE_NAME}</Title>
    </FeatureType>
  </FeatureTypeList>
</wfs:WFS_Capabilities>
`;

/** INSPIRE-style DescribeFeatureType: XSD in the default namespace, no `xsd:` prefix (#419). */
const INSPIRE_TYPE_NAME = 'e2e_inspire_point';
const INSPIRE_SCHEMA_XML = `<?xml version="1.0" encoding="UTF-8"?>
<schema xmlns="http://www.w3.org/2001/XMLSchema" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:app="http://e2e.sitmun/inspire" targetNamespace="http://e2e.sitmun/inspire" elementFormDefault="qualified">
  <import namespace="http://www.opengis.net/gml/3.2" schemaLocation="http://schemas.opengis.net/gml/3.2.1/gml.xsd"/>
  <element name="${INSPIRE_TYPE_NAME}" type="app:${INSPIRE_TYPE_NAME}Type" substitutionGroup="gml:AbstractFeature"/>
  <complexType name="${INSPIRE_TYPE_NAME}Type">
    <complexContent>
      <extension base="gml:AbstractFeatureType">
        <sequence>
          <element name="code" type="string"/>
          <element name="place" type="string"/>
          <element name="geom" type="gml:PointPropertyType"/>
        </sequence>
      </extension>
    </complexContent>
  </complexType>
</schema>
`;

const WFS_GML = `<?xml version="1.0" encoding="UTF-8"?>
<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs" xmlns:gml="http://www.opengis.net/gml" xmlns:app="http://e2e.sitmun/wfs">
  <gml:featureMember>
    <app:${WFS_TYPE_NAME} fid="${WFS_TYPE_NAME}.1">
      <gml:pointProperty>
        <gml:Point srsName="EPSG:25831">
          <gml:coordinates>422500,4608500</gml:coordinates>
        </gml:Point>
      </gml:pointProperty>
      <code>E2E-1</code>
      <place>e2e-wfs-place</place>
      <secret>hidden-extra</secret>
    </app:${WFS_TYPE_NAME}>
  </gml:featureMember>
</wfs:FeatureCollection>
`;

/** Seed WMS names used by catalog E2E leaves (GEO 4/5/6/7 + situation map). */
const LAYER_NAMES = [
  'DTE50_MUN',
  'DTE50_PROV',
  '02_ALTI_PA',
  '03_ALTI_LN',
  '03_POBL_PA',
  '04_ALTI_LN',
  '04_POBL_PA',
  '05_VEGE_PA',
  '06_VEGE_PA',
  '07_POBL_PA',
  '08_VEGE_PA',
  '09_VEGE_LN',
  '10_VEGE_LN',
  '11_HIDR_PA',
  '12_HIDR_PA',
  '13_ALTI_LN',
  '14_ALTI_LN',
  '15_ALTI_LN',
  '16_ALTI_LN',
  '18_POBL_PA',
  '19_HIDR_PA',
  '20_HIDR_LN',
  '21_HIDR_LN',
  '22_HIDR_LN',
  '23_HIDR_LN',
  '24_POBL_LN',
  '25_POBL_LN',
  '26_ALTI_LN',
  '27_ALTI_LN',
  '28_POBL_LN',
  '29_ALTI_PNTX',
  '29_POBL_LN',
  '30_ALTI_TX',
  '30_POBL_PN',
  '31_VIES_LN',
  '32_VIES_LN',
  '33_VIES_LN',
  '34_TOPO_TX',
  'tu007rts_ccavalls',
  '34_VIES_LN',
  '35_VIES_LN',
  '36_VIES_LN',
  '37_VIES_LN',
  '38_POBL_LN',
  '39_HIDR_LN',
  '40_VIES_LN',
  '41_VIES_LN',
  '42_VIES_LN',
  '43_POBL_LN',
  '44_POBL_LN',
  '45_TOPO_TX',
  '46_PREF_PNTX',
  '48_ALTI_TX',
];

/** 32×32 PNG (>100 bytes) so SITNA getLegend blob size gate accepts Capas/fallback imgs. */
const LEGEND_PNG = Buffer.from(
  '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',
  'base64',
);

function getMapPng(url) {
  const size = (name) => {
    const key = [...url.searchParams.keys()].find((k) => k.toLowerCase() === name);
    return Math.min(Math.max(Number.parseInt(url.searchParams.get(key) ?? '', 10) || 1, 1), 4096);
  };
  const [width, height] = [size('width'), size('height')];
  const chunk = (type, data) => {
    const typed = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const out = Buffer.alloc(typed.length + 8);
    out.writeUInt32BE(data.length, 0);
    typed.copy(out, 4);
    out.writeUInt32BE(crc32(typed), typed.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 4);
  for (let x = 0; x < width; x++) row.set([255, 0, 0, 127], 1 + x * 4);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function layerXml(name) {
  // Capas #92 E2E: Toponímia out-of-scale when OGC scale > 100000 (zoom out).
  const scale =
    name === '34_TOPO_TX'
      ? '\n        <MaxScaleDenominator>100000</MaxScaleDenominator>'
      : '';
  // #164: LegendURL on a distinct servlet-like path (not /wms GetLegendGraphic).
  return `      <Layer queryable="1">
        <Name>${name}</Name>
        <Title>${name}</Title>${scale}
        <Style>
          <Name>default</Name>
          <Title>default</Title>
          <LegendURL width="8" height="8">
            <Format>image/png</Format>
            <OnlineResource xlink:type="simple" xlink:href="${STUB_LEGEND_URL}?layer=${encodeURIComponent(name)}"/>
          </LegendURL>
        </Style>
      </Layer>`;
}

const CAPABILITIES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<WMS_Capabilities version="1.3.0" xmlns:xlink="http://www.w3.org/1999/xlink">
  <Service>
    <Name>WMS</Name>
    <Title>E2E Secured WMS Stub</Title>
  </Service>
  <Capability>
    <Request>
      <GetCapabilities>
        <DCPType>
          <HTTP>
            <Get>
              <OnlineResource xlink:type="simple" xlink:href="${STUB_WMS_URL}?"/>
            </Get>
          </HTTP>
        </DCPType>
      </GetCapabilities>
      <GetMap>
        <DCPType>
          <HTTP>
            <Get>
              <OnlineResource xlink:type="simple" xlink:href="${STUB_WMS_URL}?"/>
            </Get>
          </HTTP>
        </DCPType>
      </GetMap>
      <GetFeatureInfo>
        <Format>application/json</Format>
        <Format>application/vnd.ogc.gml</Format>
        <DCPType>
          <HTTP>
            <Get>
              <OnlineResource xlink:type="simple" xlink:href="${STUB_WMS_URL}?"/>
            </Get>
          </HTTP>
        </DCPType>
      </GetFeatureInfo>
    </Request>
    <Layer>
      <Title>Root</Title>
      <CRS>EPSG:25831</CRS>
      <CRS>EPSG:4326</CRS>
      <CRS>EPSG:3857</CRS>
      <EX_GeographicBoundingBox>
        <westBoundLongitude>-1.5</westBoundLongitude>
        <eastBoundLongitude>3.5</eastBoundLongitude>
        <southBoundLatitude>40.0</southBoundLatitude>
        <northBoundLatitude>43.5</northBoundLatitude>
      </EX_GeographicBoundingBox>
${LAYER_NAMES.map(layerXml).join('\n')}
    </Layer>
  </Capability>
</WMS_Capabilities>
`;

function serviceException(code, message, version = '1.3.0') {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ServiceExceptionReport version="${version}">
  <ServiceException code="${code}">
${message}
  </ServiceException>
</ServiceExceptionReport>
`;
}

function fail(message) {
  console.error(`[e2e-wms-stub] ${message}`);
  process.exit(1);
}

function requestNameOf(url) {
  return (url.searchParams.get('REQUEST') || url.searchParams.get('request') || '').toLowerCase();
}

let lastQuery = { request: '', names: [], query: {} };
const recentQueries = [];

function rememberQuery(url) {
  lastQuery = {
    request: requestNameOf(url),
    names: [...url.searchParams.keys()],
    query: Object.fromEntries(url.searchParams),
  };
  recentQueries.push(lastQuery);
  if (recentQueries.length > 20) {
    recentQueries.shift();
  }
}

const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', urls.wmsStub);
  const method = req.method ?? 'GET';

  if (url.pathname.startsWith('/field-query/')) {
    console.error(`[e2e-wms-stub] ${method} ${url.pathname}`);
  }

  if (/^\/wfs-edit\/[a-z0-9-]+\/wfs$/.test(url.pathname)) {
    addressWfs(method, url.pathname, url, req, res);
    return;
  }

  if (method === 'GET' && url.pathname === '/health') {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('ok');
    return;
  }

  const portals = url.pathname.match(/^\/field-query\/streets\/([^/]+)\/portals$/);
  if (method === 'GET' && portals) {
    const street = decodeURIComponent(portals[1]);
    const district = url.searchParams.get('district');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({dades: {portals: [{codi: '0012', adreca: {nom: '12 bis'}, street, district}]}}));
    return;
  }

  if (method === 'GET' && url.pathname === '/field-query/map/streets') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({results: [
      {geometry: {type: 'LineString', coordinates: [[422000, 4608000], [423000, 4609000]]},
        code: 'C034', portal: '0012', name: 'Carrer Major', label: 'Carrer Major'}
    ]}));
    return;
  }

  if (method === 'GET' && url.pathname === '/last-query') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ...lastQuery, recent: recentQueries }));
    return;
  }

  if (method === 'GET' && url.pathname === '/embed/allow') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
    });
    res.end('<!DOCTYPE html><html><body>e2e-embed-allow</body></html>');
    return;
  }

  if (method === 'GET' && url.pathname === '/embed/deny') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'X-Frame-Options': 'DENY',
      'Access-Control-Allow-Origin': '*',
    });
    res.end('<!DOCTYPE html><html><body>e2e-embed-deny</body></html>');
    return;
  }

  // A real loopback page, not page.route: Chromium blocks a routed page's frame to
  // localhost with ERR_BLOCKED_BY_LOCAL_NETWORK_ACCESS_CHECKS.
  if (method === 'GET' && url.pathname === '/embed/viewer') {
    const path = url.searchParams.get('path') ?? '';
    if (!/^\/embedded-map\/\d+\/\d+\/[a-z-]+$/i.test(path)) {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('path must be /embedded-map/{app}/{territory}/{lang}');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(
      `<!DOCTYPE html><html><head><title>host</title></head><body><iframe name="sitmun" src="${urls.viewer}${path}" style="width:1000px;height:700px"></iframe></body></html>`,
    );
    return;
  }

  // Capas / LegendURL fallback: no Basic auth (browser <img> cannot send it).
  if (method === 'GET' && url.pathname === '/legend') {
    console.error(`[e2e-wms-stub] GET /legend layer=${url.searchParams.get('layer') ?? ''}`);
    res.writeHead(200, {
      'Content-Type': 'image/png',
      'Access-Control-Allow-Origin': '*',
      'X-E2E-Upstream': 'legend-url',
    });
    res.end(LEGEND_PNG);
    return;
  }

  if (method === 'OPTIONS' && url.pathname === '/wms') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    });
    res.end();
    return;
  }

  if (method === 'GET' && url.pathname === '/wms') {
    const authorization = req.headers.authorization;
    // Proxied E2E sends Basic; direct Menorca solrustic leaf has no browser auth.
    const accepted = !authorization || authorization === EXPECTED_AUTH;
    const requestName = requestNameOf(url);
    console.error(
      `[e2e-wms-stub] ${method} ${url.pathname} request=${requestName || 'capabilities'} basicAuth=${authorization ? (authorization === EXPECTED_AUTH ? 'accepted' : 'rejected') : 'none'}`,
    );

    rememberQuery(url);

    if (!accepted) {
      res.writeHead(401, {
        'Content-Type': 'text/plain',
        'WWW-Authenticate': 'Basic realm="e2e-wms"',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('unauthorized');
      return;
    }

    const cors = { 'Access-Control-Allow-Origin': '*' };

    if (requestName === 'describelayer') {
      res.writeHead(200, {
        'Content-Type': 'text/xml',
        'X-E2E-Upstream': 'secured-wms',
        ...cors,
      });
      res.end(serviceException('RequestNotAllowed', 'The request not allowed.', '1.1.1'));
      return;
    }

    if (requestName === 'getlegendgraphic') {
      const format = (
        url.searchParams.get('FORMAT') ||
        url.searchParams.get('format') ||
        ''
      ).toLowerCase();
      // JSON probe: InvalidFormat XML → SITNA treats as PNG-capable (DiBa).
      // PNG fetch: body must be <100 bytes so Raster.getLegend discards the blob
      // and Capas-parity LegendURL fallback can run (#164).
      if (format.includes('json')) {
        res.writeHead(200, {
          'Content-Type': 'text/xml',
          'X-E2E-Upstream': 'secured-wms',
          ...cors,
        });
        res.end(
          serviceException('InvalidFormat', "Parameter 'format' contains unacceptable value."),
        );
      } else {
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'X-E2E-Upstream': 'secured-wms',
          ...cors,
        });
        res.end(Buffer.alloc(50));
      }
      return;
    }

    if (requestName === 'getmap') {
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'X-E2E-Upstream': 'secured-wms',
        ...cors,
      });
      res.end(getMapPng(url));
      return;
    }

    if (requestName === 'getfeatureinfo') {
      const queryLayers = (
        url.searchParams.get('QUERY_LAYERS') ||
        url.searchParams.get('query_layers') ||
        url.searchParams.get('LAYERS') ||
        url.searchParams.get('layers') ||
        ''
      ).toLowerCase();
      // SITNA requires Content-Type to equal INFO_FORMAT exactly or it treats the body as an error.
      const infoFormat = (
        url.searchParams.get('INFO_FORMAT') ||
        url.searchParams.get('info_format') ||
        'application/json'
      ).trim();
      const infoFormatLower = infoFormat.toLowerCase();
      console.error(
        `[e2e-wms-stub] GetFeatureInfo queryLayers=${queryLayers} infoFormat=${infoFormat}`,
      );
      const isTopo = queryLayers.includes('34_topo_tx');
      const isCcavalls = queryLayers.includes('tu007rts_ccavalls');
      const isAlti = queryLayers.includes('03_alti_ln');
      if (isAlti && !isTopo && infoFormatLower.includes('json')) {
        res.writeHead(200, {
          'Content-Type': infoFormat,
          'X-E2E-Upstream': 'secured-wms-gfi',
          ...cors,
        });
        res.end(GFI_ALTI_JSON);
        return;
      }
      if (!isTopo && !isCcavalls) {
        res.writeHead(200, {
          'Content-Type': infoFormat || 'application/json',
          'X-E2E-Upstream': 'secured-wms',
          ...cors,
        });
        res.end(
          infoFormatLower.includes('json')
            ? JSON.stringify({ type: 'FeatureCollection', features: [] })
            : GFI_XML.replace('e2e-gfi-click', 'empty'),
        );
        return;
      }
      if (infoFormatLower.includes('json')) {
        const body = isCcavalls
          ? JSON.stringify({
              type: 'FeatureCollection',
              crs: { type: 'name', properties: { name: 'EPSG:25831' } },
              features: [
                {
                  type: 'Feature',
                  id: 'tu007rts_ccavalls.1',
                  geometry: {
                    type: 'Point',
                    coordinates: [589000, 4420000],
                  },
                  properties: { id: 1, nomruta: 'e2e-ccavalls' },
                },
              ],
            })
          : GFI_JSON;
        res.writeHead(200, {
          'Content-Type': infoFormat,
          'X-E2E-Upstream': 'secured-wms-gfi',
          ...cors,
        });
        res.end(body);
        return;
      }
      res.writeHead(200, {
        'Content-Type': infoFormat || 'application/vnd.ogc.gml',
        'X-E2E-Upstream': 'secured-wms-gfi',
        ...cors,
      });
      res.end(GFI_XML);
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'application/xml',
      'X-E2E-Upstream': 'secured-wms',
      ...cors,
    });
    res.end(CAPABILITIES_XML);
    return;
  }

  if (method === 'OPTIONS' && url.pathname === '/wfs') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    });
    res.end();
    return;
  }

  if (method === 'GET' && url.pathname === '/wfs-inspire') {
    const requestName = requestNameOf(url);
    console.error(`[e2e-wms-stub] ${method} /wfs-inspire request=${requestName || 'none'}`);
    rememberQuery(url);
    if (requestName !== 'describefeaturetype') {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('only DescribeFeatureType');
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/xml', 'X-E2E-Upstream': 'wfs-inspire-schema' });
    res.end(INSPIRE_SCHEMA_XML);
    return;
  }

  if (method === 'GET' && url.pathname === '/wfs') {
    const authorization = req.headers.authorization;
    const accepted = !authorization || authorization === EXPECTED_AUTH;
    const requestName = requestNameOf(url);
    if (requestName !== 'getcapabilities') {
      console.error(
        `[e2e-wms-stub] ${method} /wfs request=${requestName || 'unknown'} basicAuth=${authorization ? (authorization === EXPECTED_AUTH ? 'accepted' : 'rejected') : 'none'}`,
      );
    }
    rememberQuery(url);
    if (!accepted) {
      res.writeHead(401, {
        'Content-Type': 'text/plain',
        'WWW-Authenticate': 'Basic realm="e2e-wms"',
        'Access-Control-Allow-Origin': '*',
      });
      res.end('unauthorized');
      return;
    }
    const body = requestName === 'getfeature' ? WFS_GML : WFS_CAPABILITIES_XML;
    res.writeHead(200, {
      'Content-Type': 'text/xml',
      'X-E2E-Upstream': requestName === 'getfeature' ? 'wfs-feature' : 'wfs-capabilities',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(body);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

server.on('error', (error) => {
  fail(`listen failed: ${error.message}`);
});

server.listen(PORT, HOST, () => {
  console.error(`[e2e-wms-stub] Listening on ${urls.wmsStub}`);
});

const shutdown = () => {
  console.error('[e2e-wms-stub] Shutting down (SIGTERM)...');
  server.close(() => process.exit(0));
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
