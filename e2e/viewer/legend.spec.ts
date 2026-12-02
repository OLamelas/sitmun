import { test, expect, type Page } from '@playwright/test';
import {
  APP_ID,
  CHECKBOX_LOAD_FOLDER_TITLE,
  isBackendRequest,
  NON_RADIO_LEAF_CARTOGRAPHY_ID,
  NON_RADIO_LEAF_NODE_ID,
  NON_RADIO_ROOT_FOLDER_TITLE,
  readViewerCredentials,
  TERRITORY_ID,
} from './fixtures';
import { urls } from '../ports.mjs';

const WMS_STUB = urls.wmsStub.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Map Legend task (#164): DiBa/ArcGIS-style WMS exposes Style/LegendURL (Capas “i”
 * works) but denies DescribeLayer so native sitna.legend getLegend stays empty.
 * Stub mirrors CAE1M/PCE5M; see e2e/scripts/e2e-wms-stub.mjs.
 */
async function loginAndOpenMap(page: Page): Promise<void> {
  const credentials = await readViewerCredentials();

  await page.goto('/auth/login');
  await expect(page.locator('h1')).toBeVisible();

  await page.locator('input[name="username"]').fill(credentials.username);
  await page.locator('input[name="password"]').fill(credentials.password);

  const authenticate = page.waitForResponse(
    (response) => isBackendRequest(response, '/authenticate', 'POST') && response.ok(),
  );
  const account = page.waitForResponse(
    (response) => isBackendRequest(response, '/account', 'GET') && response.ok(),
  );

  await page.locator('form .login-button button').click();
  await Promise.all([authenticate, account]);
  await expect(page).toHaveURL(/\/user\/dashboard/);

  const profile = page.waitForResponse(
    (response) =>
      isBackendRequest(
        response,
        `/config/client/profile/${APP_ID}/${TERRITORY_ID}`,
        'GET',
      ) && response.ok(),
  );

  await page.goto(`/user/map/${APP_ID}/${TERRITORY_ID}`, {
    waitUntil: 'domcontentloaded',
  });
  const profileResponse = await profile;
  const profileBody = (await profileResponse.json()) as {
    tasks?: Array<{ 'ui-control'?: string }>;
  };
  expect(
    profileBody.tasks?.some((task) => task['ui-control'] === 'sitna.legend'),
    'profile must include sitna.legend (setup task-availability)',
  ).toBeTruthy();
  expect(
    profileBody.tasks?.some((task) => task['ui-control'] === 'sitna.layerCatalog'),
    'profile must include sitna.layerCatalog (setup task-availability)',
  ).toBeTruthy();

  await page.locator('#tc-slot-toc').waitFor({ state: 'attached', timeout: 90_000 });
  await page.locator('.tc-tools-panel').evaluate((panel) => {
    panel.classList.remove('tc-collapsed-right');
  });
  await expect(page.locator('.tc-tools-panel')).not.toHaveClass(/tc-collapsed-right/);

  await expect(page.getByText(NON_RADIO_ROOT_FOLDER_TITLE, { exact: true })).toBeVisible({
    timeout: 90_000,
  });
}

async function expandNodeByTitle(page: Page, title: string): Promise<void> {
  const item = page.locator('#tc-slot-toc li').filter({
    has: page.locator(':scope > span, :scope > .tc-ctl-lcat-node-title').filter({
      hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
    }),
  });
  await expect(item).toBeVisible({ timeout: 30_000 });
  const branch = item.locator(':scope > ul').first();
  if ((await branch.count()) > 0 && (await branch.isVisible())) {
    return;
  }
  await item.getByRole('button', { name: /Expandir|Expand|Desplegar/i }).click();
  await expect(branch).toBeVisible({ timeout: 15_000 });
}

async function expandWorkLayerManager(page: Page): Promise<void> {
  const wlm = page.locator('#tc-slot-wlm');
  await wlm.waitFor({ state: 'attached', timeout: 30_000 });
  await wlm.evaluate((el) => el.classList.remove('tc-collapsed'));
}

async function loadNonRadioLeafIntoCapas(page: Page): Promise<void> {
  await expandWorkLayerManager(page);
  await expandNodeByTitle(page, NON_RADIO_ROOT_FOLDER_TITLE);
  await expandNodeByTitle(page, CHECKBOX_LOAD_FOLDER_TITLE);

  const leafLoad = page.locator(
    `#tc-slot-toc input.sitmun-lcat-leaf-load[data-layer-name="${NON_RADIO_LEAF_NODE_ID}"]`,
  );
  await expect(leafLoad).toBeVisible({ timeout: 30_000 });
  await leafLoad.click();
  await expect(leafLoad).toHaveAttribute('aria-checked', 'true', { timeout: 30_000 });
  await expect(page.locator('#tc-slot-wlm li.tc-ctl-wlm-elm[data-layer-id]')).toBeVisible({
    timeout: 90_000,
  });
}

/**
 * Open the left Legend drawer (not Capas / tools). Collapsed content uses
 * `left: -340px`, so Playwright toBeVisible alone is not enough — require an
 * on-screen panel content box and legend-tab active (tools-tab hidden).
 */
async function openLegendPanel(page: Page): Promise<void> {
  const leftPanel = page.locator('section.tc-left-panel');
  await leftPanel.waitFor({ state: 'attached', timeout: 30_000 });

  const legendTab = page.locator('#legend-tab');
  await expect(legendTab).toBeAttached({ timeout: 30_000 });
  await legendTab.evaluate((tab) => tab.classList.remove('tc-hidden'));

  const panelContent = leftPanel.locator(':scope > .tc-panel-content');
  const alreadyOpen = await leftPanel.evaluate(
    (el) =>
      !el.classList.contains('tc-collapsed-left') &&
      !el.classList.contains('tc-collapsed'),
  );
  if (!alreadyOpen) {
    await legendTab.click();
  } else {
    // Panel open on tools: switch to legend content.
    const toolsVisible = await page.locator('#tools-tab').evaluate((el) => {
      return !el.classList.contains('tc-hidden');
    });
    if (toolsVisible) {
      // Collapse then reopen on legend-tab so script.js shows .tc-ctl-legend.
      await page.locator('#tools-tab').click();
      await expect(leftPanel).toHaveClass(/tc-collapsed-left/, { timeout: 10_000 });
      await legendTab.evaluate((tab) => tab.classList.remove('tc-hidden'));
      await legendTab.click();
    }
  }

  await expect(leftPanel).not.toHaveClass(/tc-collapsed-left/, { timeout: 15_000 });
  await expect(leftPanel).not.toHaveClass(/tc-collapsed/);
  await expect(page.locator('#tools-tab')).toHaveClass(/tc-hidden/, { timeout: 10_000 });
  await expect(legendTab).not.toHaveClass(/tc-hidden/);

  await expect
    .poll(
      async () => {
        const box = await panelContent.boundingBox();
        return box != null && box.x >= -1 && box.width > 100;
      },
      { timeout: 15_000, message: 'left legend panel content must be on-screen' },
    )
    .toBe(true);

  // SITNA applies `.tc-ctl-legend` on `#tc-slot-legend` itself (not a child).
  await expect(
    page.locator('#tc-slot-legend.tc-ctl-legend h2, #tc-slot-legend h2').first(),
  ).toBeVisible({ timeout: 30_000 });
}

/**
 * API-SITNA LayerLegend re-reads the legend 300 ms after the panel enters view or the map
 * zooms, and that read clears and redraws the entry. Wait until no entry is loading and the
 * legend DOM has been quiet for longer than that delay.
 */
async function waitLegendSettled(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const slot = document.getElementById('tc-slot-legend');
        if (!slot) {
          reject(new Error('#tc-slot-legend missing'));
          return;
        }
        const quietMs = 700;
        let timer: ReturnType<typeof setTimeout>;
        const arm = () => {
          clearTimeout(timer);
          timer = setTimeout(() => {
            if (slot.querySelector('.tc-ctl-layer-legend-loading')) {
              arm();
              return;
            }
            observer.disconnect();
            clearTimeout(deadline);
            resolve();
          }, quietMs);
        };
        const observer = new MutationObserver(arm);
        observer.observe(slot, { childList: true, subtree: true });
        const deadline = setTimeout(() => {
          observer.disconnect();
          clearTimeout(timer);
          reject(new Error('legend did not settle within 15 s'));
        }, 15_000);
        arm();
      }),
  );
}

test.describe('Map Legend task (#164)', () => {
  test('shows symbology from capabilities LegendURL when DescribeLayer is denied', async ({
    page,
  }) => {
    await loginAndOpenMap(page);
    // Match issue repro: load layer first, then open Legend task.
    await loadNonRadioLeafIntoCapas(page);

    // Capas path: capabilities Style/LegendURL (stub /legend). SITNA magnifier
    // keeps the URL on data-img; the <img> may stay hidden until enlarge.
    const capasLi = page.locator('#tc-slot-wlm li.tc-ctl-wlm-elm[data-layer-id]').first();
    await expect(capasLi).toBeVisible({ timeout: 30_000 });
    const capasLegendImg = capasLi.locator('.tc-ctl-wlm-legend img, .tc-ctl-wlm-custom-legend img');
    await expect(capasLegendImg.first()).toBeAttached({ timeout: 60_000 });
    await expect(capasLegendImg.first()).toHaveAttribute(
      'data-img',
      new RegExp(`${WMS_STUB}/legend|/legend\\?layer=`, 'i'),
    );

    await openLegendPanel(page);

    // Handler refreshes tree ~100ms after the drawer opens (LAYERADD while collapsed).
    const legendImg = page.locator(
      '#tc-slot-legend sitna-layer-legend img, #tc-slot-legend .tc-ctl-legend-watch img, section.tc-left-panel .tc-ctl-legend img',
    );
    await expect(legendImg.first()).toBeAttached({ timeout: 60_000 });
    const src =
      (await legendImg.first().getAttribute('src')) ||
      (await legendImg.first().getAttribute('data-img'));
    expect(src, 'legend task must show a non-empty image src').toBeTruthy();
    expect(src!).toMatch(new RegExp(`legend|data:image|\\.png|base64|${WMS_STUB}`, 'i'));
  });

  test('folds legend symbols from the heading without redrawing the entry', async ({
    page,
  }) => {
    await loginAndOpenMap(page);
    await loadNonRadioLeafIntoCapas(page);
    await openLegendPanel(page);

    const entry = page.locator('#tc-slot-legend sitna-layer-legend').first();
    await expect(entry).toBeAttached({ timeout: 60_000 });
    const watch = entry.locator('.tc-ctl-legend-watch').first();
    await expect(watch).toBeAttached({ timeout: 60_000 });
    const title = entry.locator(
      ':scope > .tc-ctl-legend-node > .tc-ctl-legend-title',
    );
    await expect(title).toBeVisible();
    const heading = (await title.innerText()).trim();
    expect(heading.length).toBeGreaterThan(0);

    await waitLegendSettled(page);
    await entry.evaluate((el) => {
      el.firstElementChild?.setAttribute('data-sitmun-probe', '1');
    });
    const htmlLength = await entry.evaluate((el) => el.innerHTML.length);

    await title.click();
    await expect(entry).toHaveClass(/sitmun-legend-symbols-collapsed/);
    await expect(entry).toHaveAttribute('aria-expanded', 'false');
    await expect(entry.locator('[data-sitmun-probe="1"]')).toBeAttached();
    await expect
      .poll(async () => entry.evaluate((el) => el.innerHTML.length), {
        timeout: 2_000,
      })
      .toBe(htmlLength);
    await expect
      .poll(
        async () =>
          watch.evaluate((el) => {
            const style = getComputedStyle(el);
            return {
              height: el.getBoundingClientRect().height,
              margin:
                parseFloat(style.marginTop) + parseFloat(style.marginBottom),
            };
          }),
        { timeout: 2_000 },
      )
      .toEqual({ height: 0, margin: 0 });
    await expect(title).toHaveText(heading);

    await title.click();
    await expect(entry).not.toHaveClass(/sitmun-legend-symbols-collapsed/);
    await expect(entry.locator('.tc-ctl-legend-watch img').first()).toBeAttached();
  });

  test('shows a static legend image and does not request GetLegendGraphic', async ({ page, request }) => {
    const staticLegend = `${urls.wmsStub}/legend?static=link`;
    const login = await request.post('/backend/api/authenticate/admin', {
      data: { username: 'admin', password: 'admin' },
    });
    expect(login.ok(), `admin login failed: ${login.status()}`).toBeTruthy();
    const patch = await request.patch(
      `/backend/api/cartographies/${NON_RADIO_LEAF_CARTOGRAPHY_ID}`,
      {
        headers: {
          'X-SITMUN-Client': 'admin',
          'Content-Type': 'application/merge-patch+json',
        },
        data: { legendType: 'LINK', legendURL: staticLegend },
      },
    );
    expect(patch.ok(), `patch legend choice failed: ${patch.status()} ${await patch.text()}`).toBeTruthy();

    const legendGraphic: string[] = [];
    page.on('request', (req) => {
      if (/getlegendgraphic/i.test(req.url())) {
        legendGraphic.push(req.url());
      }
    });

    try {
      await loginAndOpenMap(page);
      await loadNonRadioLeafIntoCapas(page);
      await openLegendPanel(page);

      const legendImg = page.locator(
        '#tc-slot-legend img[src*="static=link"], #tc-slot-legend img[data-img*="static=link"], #tc-slot-wlm img[src*="static=link"], #tc-slot-wlm img[data-img*="static=link"]',
      );
      await expect(legendImg.first()).toBeAttached({ timeout: 60_000 });
      expect(legendGraphic).toEqual([]);
    } finally {
      await request.patch(`/backend/api/cartographies/${NON_RADIO_LEAF_CARTOGRAPHY_ID}`, {
        headers: {
          'X-SITMUN-Client': 'admin',
          'Content-Type': 'application/merge-patch+json',
        },
        data: { legendType: 'LEGENDGRAPHIC', legendURL: null },
      });
    }
  });
});
