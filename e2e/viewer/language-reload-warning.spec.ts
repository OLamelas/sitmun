import { test, expect, type Page } from '@playwright/test';
import { APP_ID, isBackendRequest, readViewerCredentials, TERRITORY_ID } from './fixtures';

/**
 * #180 stopgap: on a map, a language change reloads the map to its initial state, so the
 * viewer asks first. Cancel keeps the language and the map; confirm reloads with the new one.
 */
const PROFILE_PATH = `/config/client/profile/${APP_ID}/${TERRITORY_ID}`;

async function loginAndOpenMap(page: Page): Promise<void> {
  const credentials = await readViewerCredentials();
  await page.goto('/auth/login');
  await page.locator('input[name="username"]').fill(credentials.username);
  await page.locator('input[name="password"]').fill(credentials.password);
  const account = page.waitForResponse(
    (response) => isBackendRequest(response, '/account', 'GET') && response.ok(),
  );
  await page.locator('form .login-button button').click();
  await account;
  await expect(page).toHaveURL(/\/user\/dashboard/);

  const profile = page.waitForResponse(
    (response) => isBackendRequest(response, PROFILE_PATH, 'GET') && response.ok(),
  );
  await page.goto(`/user/map/${APP_ID}/${TERRITORY_ID}`, { waitUntil: 'domcontentloaded' });
  await profile;
  await page.locator('#tc-slot-toc').waitFor({ state: 'attached', timeout: 90_000 });
}

async function pickLanguage(page: Page, name: string): Promise<void> {
  await page.locator('button.language-toolbar-button').first().click();
  await page
    .locator('.mat-mdc-menu-panel, .mat-menu-panel')
    .last()
    .getByRole('menuitem', { name })
    .click();
}

test.describe('Language change warning on the map (#180)', () => {
  test('cancel keeps language and map; confirm reloads in the new language', async ({ page }) => {
    await loginAndOpenMap(page);

    const languageButton = page.locator('button.language-toolbar-button').first();
    const startIso = ((await languageButton.textContent()) ?? '').replace('language', '').trim();
    const [target, targetIso] = startIso === 'CA' ? ['English', 'EN'] : ['Català', 'CA'];

    const profileRequests: string[] = [];
    page.context().on('request', (request) => {
      if (request.method() === 'GET' && request.url().includes(PROFILE_PATH)) {
        profileRequests.push(request.url());
      }
    });

    await pickLanguage(page, target);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText(/initial state|estado inicial|estat inicial|état initial|estat iniciau/);
    await dialog.locator('mat-dialog-actions button').first().click();
    await expect(dialog).toBeHidden();
    await expect(languageButton).toContainText(startIso);

    await pickLanguage(page, target);
    await expect(dialog).toBeVisible();
    const reload = page.waitForResponse(
      (response) =>
        isBackendRequest(response, PROFILE_PATH, 'GET') &&
        new URL(response.url()).searchParams.get('lang') === targetIso.toLowerCase(),
    );
    await dialog.locator('mat-dialog-actions button').last().click();
    await reload;
    await expect(languageButton).toContainText(targetIso);
    // A cancelled change would have refetched before the confirmed one: only one refetch is allowed.
    expect(profileRequests, 'only the confirmed change reloads the map').toHaveLength(1);
  });
});
