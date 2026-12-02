import { expect, type Locator, type Page, type Response } from '@playwright/test';

const miaPanel = '.sitmun-map-feature-panel:has(.sitmun-mia-popup-content)';

export async function waitForMiaRender(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().includes('/api/tasks/template/more-info-advanced/render'),
  );
}

export async function waitForMiaExport(page: Page): Promise<Response> {
  return page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' &&
      response.url().includes('/api/tasks/template/export'),
  );
}

/**
 * Backend wraps each rendered Plantilla in `data-mia-export-template` with its task id. Every
 * MIA parent on the layer renders, hidden tabs included, so the page can hold several bars.
 */
export function miaTemplateDownloadBar(page: Page, templateTaskId: number): Locator {
  return page
    .locator(`[data-mia-export-template][data-mia-template-task-id="${templateTaskId}"]`)
    .locator('.sitmun-mia-download-bar');
}

export async function exportMiaOverlayPdf(page: Page, templateTaskId: number): Promise<Response> {
  const bar = miaTemplateDownloadBar(page, templateTaskId);
  await expect(bar).toBeVisible({ timeout: 15_000 });
  const exportResponse = waitForMiaExport(page);
  await bar.locator('.sitmun-mia-download-toggle').click();
  await bar.locator('.sitmun-mia-download-options .sitmun-mia-download-btn').first().click();
  return exportResponse;
}

/** When several MIA parents match the layer, activate the tab for our created task. */
export async function activateMiaTab(page: Page, miaName: string): Promise<void> {
  const tab = page.locator(miaPanel).locator('.sitmun-mia-main-tab', { hasText: miaName });
  if ((await tab.count()) > 0) {
    await tab.first().click();
  }
}

export async function expectOverlayContains(
  page: Page,
  options: { miaName?: string; text: string | RegExp },
): Promise<void> {
  await expect(page.locator('.sitmun-map-feature-panel:has(.sitmun-mia-popup-content)')).toBeVisible({
    timeout: 15_000,
  });
  if (options.miaName) {
    await activateMiaTab(page, options.miaName);
  }
  await expect(page.locator('.sitmun-map-feature-panel:has(.sitmun-mia-popup-content)')).toContainText(options.text, {
    timeout: 15_000,
  });
}
