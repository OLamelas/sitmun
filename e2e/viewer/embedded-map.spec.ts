import { test, expect, type APIRequestContext, type Frame, type Page } from '@playwright/test';
import { urls } from '../ports.mjs';
import { APP_ID, isBackendRequest, TERRITORY_ID } from './fixtures';

/**
 * Embedded viewer (#416): `embedded-map/:applicationId/:territoryId/:lang` has no login
 * guard and takes its language from the address. Application APP_ID is private after
 * viewer setup; each test makes it public only for as long as it needs, then restores it.
 */

const SHOWN: Record<string, { denied: string; sitnaLocale: string }> = {
  en: { denied: 'You cannot open this map.', sitnaLocale: 'en-US' },
  es: { denied: 'No puede abrir este mapa.', sitnaLocale: 'es-ES' },
};

const embeddedPath = (lang: string) => `/embedded-map/${APP_ID}/${TERRITORY_ID}/${lang}`;

/** Another origin and site than the viewer (localhost): the WMS stub on 127.0.0.1 frames it. */
const embedPage = (lang: string) =>
  `${urls.wmsStub}/embed/viewer?path=${encodeURIComponent(embeddedPath(lang))}`;

async function adminLogin(request: APIRequestContext): Promise<void> {
  const login = await request.post('/backend/api/authenticate/admin', {
    data: { username: 'admin', password: 'admin' },
  });
  expect(login.ok(), `admin login failed: ${login.status()}`).toBeTruthy();
}

async function setApplicationPrivate(request: APIRequestContext, appPrivate: boolean) {
  const patch = await request.patch(`/backend/api/applications/${APP_ID}`, {
    headers: {
      'X-SITMUN-Client': 'admin',
      'Content-Type': 'application/merge-patch+json',
    },
    data: { appPrivate },
  });
  expect(patch.ok(), `set appPrivate=${appPrivate}: ${patch.status()}`).toBeTruthy();
}

/** A language other than `language.default`, so the address is the only source of it. */
async function addressLanguage(request: APIRequestContext): Promise<string> {
  const response = await request.get('/backend/api/configuration-parameters');
  const body = await response.json();
  const params = Array.isArray(body) ? body : body?._embedded?.['configuration-parameters'] ?? [];
  const fallback = params.find((p: { name?: string }) => p?.name === 'language.default')?.value;
  return fallback === 'es' ? 'en' : 'es';
}

function profileResponse(page: Page) {
  return page.waitForResponse((response) =>
    isBackendRequest(response, `/config/client/profile/${APP_ID}/${TERRITORY_ID}`, 'GET'),
  );
}

async function sitnaLocale(target: Page | Frame): Promise<string | undefined> {
  return target.evaluate(() => {
    const TC = (window as unknown as { TC?: { Map?: { get: (el: Element) => any } } }).TC;
    const mapEl = document.querySelector('.tc-map');
    return mapEl && TC?.Map?.get ? TC.Map.get(mapEl)?.getLocale?.() : undefined;
  });
}

test.describe('Embedded map', () => {
  test.beforeEach(async ({ request }) => {
    await adminLogin(request);
  });

  test.afterEach(async ({ request }) => {
    await setApplicationPrivate(request, true);
  });

  test('a non-public application shows no-access in the address language; once public it loads in that language', async ({
    page,
    request,
  }) => {
    const lang = await addressLanguage(request);

    const denied = profileResponse(page);
    await page.goto(embeddedPath(lang));
    expect((await denied).status()).toBe(403);

    const dialog = page.getByRole('alertdialog');
    await expect(dialog).toContainText(SHOWN[lang].denied);
    await expect(page.locator('.tc-map')).toHaveCount(0);
    await dialog.getByRole('button').click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${embeddedPath(lang)}$`));
    await expect(page.locator('.tc-map')).toHaveCount(0);

    await setApplicationPrivate(request, false);

    const allowed = profileResponse(page);
    await page.goto(embeddedPath(lang));
    const profile = await allowed;
    expect(profile.status()).toBe(200);
    expect(new URL(profile.url()).searchParams.get('lang')).toBe(lang);

    await expect(page.locator('.tc-map')).toBeVisible({ timeout: 90_000 });
    await expect(page.locator('.map-loading-overlay')).toBeHidden({ timeout: 90_000 });
    await expect(page.getByRole('alertdialog')).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`${embeddedPath(lang)}$`));
    await expect.poll(() => sitnaLocale(page)).toBe(SHOWN[lang].sitnaLocale);
  });

  test('loads inside an iframe on a page from another origin', async ({ page, request, baseURL }) => {
    const lang = await addressLanguage(request);
    await setApplicationPrivate(request, false);

    const src = `${baseURL}${embeddedPath(lang)}`;
    const profile = profileResponse(page);
    await page.goto(embedPage(lang));
    expect((await profile).status()).toBe(200);

    const handle = await page.locator('iframe[name="sitmun"]').elementHandle();
    const frame = await handle?.contentFrame();
    if (!frame) {
      throw new Error('missing embedded map frame');
    }
    await frame.waitForLoadState('load');
    // A refused frame (X-Frame-Options, frame-ancestors, local network access) commits
    // an error URL, not src.
    expect(frame.url()).toBe(src);

    const embedded = page.frameLocator('iframe[name="sitmun"]');
    await expect(embedded.locator('.tc-map')).toBeVisible({ timeout: 90_000 });
    await expect(embedded.locator('.map-loading-overlay')).toBeHidden({ timeout: 90_000 });
    await expect(embedded.getByRole('alertdialog')).toHaveCount(0);
    await expect.poll(() => sitnaLocale(frame)).toBe(SHOWN[lang].sitnaLocale);
  });
});
