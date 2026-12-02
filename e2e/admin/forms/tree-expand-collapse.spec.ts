import { type APIRequestContext, type Page } from '@playwright/test';
import { test, expect } from '../fixtures';
import { uniqueValue, waitForFormReady } from '../helpers/form';

// sitmun/sitmun#73: a cartography tree with stored folder and cartography types opens and closes.

const ADMIN_HEADERS = { 'X-SITMUN-Client': 'admin' };
const JSON_HEADERS = { ...ADMIN_HEADERS, 'Content-Type': 'application/json' };
const FOLDERS = 2;
const LAYERS_PER_FOLDER = 3;

async function post(request: APIRequestContext, collection: string, data: object): Promise<number> {
  const response = await request.post(`/backend/api/${collection}`, { headers: JSON_HEADERS, data });
  expect(response.ok(), `POST ${collection}: ${response.status()} ${await response.text()}`).toBeTruthy();
  const body = (await response.json()) as { id: number };
  expect(typeof body.id).toBe('number');
  return body.id;
}

async function anyCartographyId(request: APIRequestContext): Promise<number> {
  const response = await request.get('/backend/api/cartographies?size=1', { headers: ADMIN_HEADERS });
  expect(response.ok(), `GET cartographies: ${response.status()}`).toBeTruthy();
  const body = (await response.json()) as { _embedded?: { cartographies?: { id: number }[] } };
  const id = body._embedded?.cartographies?.[0]?.id;
  expect(typeof id, 'the E2E database needs one cartography').toBe('number');
  return id as number;
}

async function createCartographyTree(
  request: APIRequestContext,
): Promise<{ treeId: number; folderIds: number[]; layerIds: number[] }> {
  const cartographyId = await anyCartographyId(request);
  const treeId = await post(request, 'trees', { name: uniqueValue('e2e-tree-73'), type: 'cartography' });
  const tree = `http://localhost/api/trees/${treeId}`;
  const folderIds: number[] = [];
  const layerIds: number[] = [];
  for (let f = 0; f < FOLDERS; f++) {
    const folderId = await post(request, 'tree-nodes', {
      name: uniqueValue(`e2e-folder-${f}`),
      type: 'folder',
      order: f,
      tree,
    });
    folderIds.push(folderId);
    for (let l = 0; l < LAYERS_PER_FOLDER; l++) {
      layerIds.push(
        await post(request, 'tree-nodes', {
          name: uniqueValue(`e2e-layer-${f}-${l}`),
          type: 'cartography',
          order: l,
          tree,
          parent: `http://localhost/api/tree-nodes/${folderId}`,
          cartography: `http://localhost/api/cartographies/${cartographyId}`,
        }),
      );
    }
  }
  return { treeId, folderIds, layerIds };
}

const row = (page: Page, id: number) => page.locator(`mat-tree-node[data-node-id="${id}"]`);
const toolbarButton = (page: Page, icon: string) =>
  page.locator('.tree-card mat-toolbar button').filter({ has: page.locator('mat-icon', { hasText: icon }) });

test.describe('Cartography tree open and close', () => {
  test('opens and closes branches with folder and layer icons and add buttons', async ({
    page,
    request,
    createdResources,
  }) => {
    test.setTimeout(90_000);
    const { treeId, folderIds, layerIds } = await createCartographyTree(request);
    createdResources.push({ collection: 'trees', id: treeId });

    await page.goto(`/#/trees/${treeId}/treesForm`);
    await waitForFormReady(page, 'name');
    await page.locator('.mat-mdc-tab').nth(1).click();

    const folder = row(page, folderIds[0]);
    await folder.waitFor({ state: 'visible', timeout: 20_000 });
    await expect(row(page, layerIds[0])).toBeHidden();
    await expect(folder.locator('.type-icon')).toHaveText('folder');
    await expect(folder.locator('.node-actions mat-icon')).toHaveText(['stacks', 'folder', 'delete']);

    await folder.getByRole('button', { name: /^toggle / }).click();
    const layer = row(page, layerIds[0]);
    await expect(layer).toBeVisible();
    await expect(layer.locator('.type-icon')).toHaveText('stacks');
    await expect(layer.locator('.type-icon')).toHaveClass(/material-symbols-outlined/);
    await expect(row(page, layerIds[LAYERS_PER_FOLDER])).toBeHidden();

    await folder.getByRole('button', { name: /^toggle / }).click();
    await expect(layer).toBeHidden();

    await toolbarButton(page, 'unfold_more').click();
    for (const id of layerIds) {
      await expect(row(page, id)).toBeVisible();
    }

    await toolbarButton(page, 'unfold_less').click();
    for (const id of layerIds) {
      await expect(row(page, id)).toBeHidden();
    }
    for (const id of folderIds) {
      await expect(row(page, id)).toBeVisible();
    }
  });
});
