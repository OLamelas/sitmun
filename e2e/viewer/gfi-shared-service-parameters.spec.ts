import { expect, test, type APIRequestContext, type Request } from '@playwright/test';
import {
  APP_ID,
  NON_RADIO_ROOT_FOLDER_TITLE,
  QUERYABLE_LEAF_CARTOGRAPHY_ID,
  QUERYABLE_LEAF_NODE_ID,
  RADIO_FOLDER_TITLE,
  RADIO_SECOND_CHILD_NODE_ID,
  TERRITORY_ID,
} from './fixtures';
import { enableCapasGfi, expandNodeByTitle, identifyAtMapCenter, loginAndOpenMap } from './helpers/mia';
import { urls } from '../ports.mjs';

/** Altimetría (GEO 10007) shares stub service 10005 with Toponímia (GEO 10006). */
const ALTIMETRY_CARTOGRAPHY_ID = 10007;
const SERVICE_ID_OF_BOTH = 10005;
const ALTIMETRY_LAYERS = ['03_ALTI_LN', '04_ALTI_LN', '29_ALTI_PNTX', '30_ALTI_TX'];
const TOPONYMY_LAYER = '34_TOPO_TX';
const FILTER_NAME = 'CQL_FILTER';
const FILTER_VALUE = "e2e_alti='202'";
const RADIO_FOLDER_KEY = 'node/10002';

type ProfileBody = {
  layers?: Array<{ id?: string; queryableFeatureEnabled?: boolean }>;
  trees?: Array<{ nodes?: Record<string, { isRadio?: boolean; queryableActive?: boolean }> }>;
  tasks?: Array<Record<string, unknown>>;
};

/**
 * The Lleida case of #202: one identify over two layers of one service, where only Altimetría
 * has its own INFO parameter. On the shared service address the proxy refuses that call with
 * 403. Since 1.3.0 the viewer asks each layer on its own address, so both calls succeed, the
 * popup lists both layers, and the filter reaches the stub on Altimetría's call only.
 */
test('one identify for two layers of one service keeps each filter on its layer', async ({
  page,
  playwright,
}) => {
  const admin = await playwright.request.newContext({ baseURL: urls.viewer });
  let parameterUrl: string | undefined;
  try {
    parameterUrl = await createInfoParameter(admin);

    await page.context().route(/\/config\/client\/profile\//, async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as ProfileBody;
      for (const tree of body.trees ?? []) {
        const folder = tree.nodes?.[RADIO_FOLDER_KEY];
        if (folder) folder.isRadio = false;
        for (const key of [QUERYABLE_LEAF_NODE_ID, RADIO_SECOND_CHILD_NODE_ID]) {
          const node = tree.nodes?.[key];
          if (node) node.queryableActive = true;
        }
      }
      for (const layer of body.layers ?? []) {
        if (
          layer.id === `layer/${ALTIMETRY_CARTOGRAPHY_ID}` ||
          layer.id === `layer/${QUERYABLE_LEAF_CARTOGRAPHY_ID}`
        ) {
          layer.queryableFeatureEnabled = true;
        }
      }
      // Without the MIA parent the attribute popup decides what is shown.
      body.tasks = (body.tasks ?? []).filter((task) => task['typeId'] !== 16);
      await route.fulfill({
        status: response.status(),
        contentType: 'application/json',
        body: JSON.stringify(body),
      });
    });

    await loginAndOpenMap(page, { requireMiaParent: false });
    const wlm = page.locator('#tc-slot-wlm');
    await wlm.waitFor({ state: 'attached', timeout: 30_000 });
    await wlm.evaluate((el) => el.classList.remove('tc-collapsed'));
    await expandNodeByTitle(page, NON_RADIO_ROOT_FOLDER_TITLE);
    await expandNodeByTitle(page, RADIO_FOLDER_TITLE);
    for (const nodeId of [QUERYABLE_LEAF_NODE_ID, RADIO_SECOND_CHILD_NODE_ID]) {
      const leafLoad = page.locator(
        `#tc-slot-toc input.sitmun-lcat-leaf-load[data-layer-name="${nodeId}"]`,
      );
      await expect(leafLoad).toBeVisible({ timeout: 30_000 });
      await leafLoad.click();
      await expect(leafLoad).toHaveAttribute('aria-checked', 'true', { timeout: 30_000 });
    }
    await expect(page.locator('#tc-slot-wlm li.tc-ctl-wlm-elm[data-layer-id]')).toHaveCount(2, {
      timeout: 90_000,
    });
    for (const toggle of await page.locator('#tc-slot-wlm .sitmun-wlm-gfi').all()) {
      if (!(await toggle.evaluate((el) => el.hasAttribute('checked')))) {
        await toggle.click();
      }
    }
    await enableCapasGfi(page);

    const gfiRequests: Request[] = [];
    page.on('request', (request) => {
      if (/REQUEST=GetFeatureInfo/i.test(request.url())) gfiRequests.push(request);
    });
    await identifyAtMapCenter(page);

    expect(
      gfiRequests.map((request) => new URL(request.url()).pathname).sort(),
      'one GetFeatureInfo per layer, each on its own address',
    ).toEqual([
      `/middleware/proxy/${APP_ID}/${TERRITORY_ID}/WMS/${SERVICE_ID_OF_BOTH}/${QUERYABLE_LEAF_CARTOGRAPHY_ID}`,
      `/middleware/proxy/${APP_ID}/${TERRITORY_ID}/WMS/${SERVICE_ID_OF_BOTH}/${ALTIMETRY_CARTOGRAPHY_ID}`,
    ]);
    for (const request of gfiRequests) {
      const response = await request.response();
      expect(response?.status(), `${request.url()} refused: ${await response?.text()}`).toBe(200);
    }

    const popup = page.locator('.tc-ctl-popup');
    for (const title of ['Toponímia', 'Altimetría']) {
      await expect(
        popup.getByRole('heading', { level: 4, name: new RegExp(`› ${title}$`) }),
        `popup lists ${title}`,
      ).toBeVisible({ timeout: 30_000 });
    }
    await expect(popup.getByRole('cell', { name: 'e2e-gfi-alti' })).toBeVisible();

    const upstream = await stubGetFeatureInfos(admin);
    const altimetry = upstream.find((query) => layersOf(query).includes(ALTIMETRY_LAYERS[0]));
    const toponymy = upstream.find((query) => layersOf(query).includes(TOPONYMY_LAYER));
    expect(altimetry?.[keyOf(altimetry ?? {}, FILTER_NAME)]).toBe(FILTER_VALUE);
    expect(toponymy, 'stub has the Toponímia GetFeatureInfo').toBeTruthy();
    expect(Object.keys(toponymy ?? {}).map((key) => key.toUpperCase())).not.toContain(FILTER_NAME);
  } finally {
    if (parameterUrl) {
      await admin.delete(parameterUrl, { headers: { 'X-SITMUN-Client': 'admin' } });
    }
    await admin.dispose();
  }
});

async function createInfoParameter(admin: APIRequestContext): Promise<string> {
  const login = await admin.post('/backend/api/authenticate/admin', {
    data: { username: 'admin', password: 'admin' },
  });
  expect(login.ok(), `admin login failed: ${login.status()}`).toBeTruthy();
  const created = await admin.post('/backend/api/cartography-service-parameters', {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'application/json' },
    data: {
      name: FILTER_NAME,
      value: FILTER_VALUE,
      type: 'INFO',
      cartography: `http://localhost/api/cartographies/${ALTIMETRY_CARTOGRAPHY_ID}`,
    },
  });
  expect(created.ok(), `create parameter failed: ${created.status()} ${await created.text()}`).toBeTruthy();
  const location = created.headers().location ?? '';
  const id = location.match(/\/cartography-service-parameters\/(\d+)/)?.[1];
  expect(id, `parameter id missing from ${location}`).toBeTruthy();
  return `/backend/api/cartography-service-parameters/${id}`;
}

function layersOf(query: Record<string, string>): string[] {
  return (query[keyOf(query, 'LAYERS')] ?? '').split(',');
}

function keyOf(query: Record<string, string>, name: string): string {
  return Object.keys(query).find((key) => key.toUpperCase() === name) ?? name;
}

async function stubGetFeatureInfos(admin: APIRequestContext): Promise<Record<string, string>[]> {
  const last = await admin.get(`${urls.wmsStub}/last-query`);
  expect(last.ok(), `stub last-query failed: ${last.status()}`).toBeTruthy();
  const body = (await last.json()) as {
    recent?: Array<{ request?: string; query?: Record<string, string> }>;
  };
  return (body.recent ?? [])
    .filter((entry) => entry.request === 'getfeatureinfo' && entry.query)
    .map((entry) => entry.query as Record<string, string>)
    .reverse();
}
