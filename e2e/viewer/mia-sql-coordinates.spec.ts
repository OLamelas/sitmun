import { expect, test, type APIRequestContext } from '@playwright/test';

import { QUERYABLE_LEAF_CARTOGRAPHY_ID } from './fixtures';
import {
  enableCapasGfi,
  identifyAtMapCenter,
  loadQueryableLeafIntoCapas,
  loginAndOpenMap,
} from './helpers/mia';
import { ADMIN_HEADERS, createSqlTask, grant, loginAdmin } from './helpers/tasks';
import { urls } from '../ports.mjs';

const RENDER_PATH = '/api/tasks/template/more-info-advanced/render';

/**
 * #359: an identify click on a MIA layer sends its map X/Y, and a SQL child
 * receives them as bound `${clickX}` / `${clickY}` parameters.
 */
test.describe('MIA click coordinates to a SQL child', () => {
  test('SQL child binds the clicked X and Y', async ({ page, playwright }) => {
    const admin = await playwright.request.newContext({ baseURL: urls.viewer });
    const created: number[] = [];
    try {
      await loginAdmin(admin);
      const sqlTaskId = await createSqlTask(admin, 'SELECT ${clickX} AS x, ${clickY} AS y', [
        { name: 'clickX', label: 'X', dataType: 'string' },
        { name: 'clickY', label: 'Y', dataType: 'string' },
      ]);
      created.push(sqlTaskId);
      const miaTaskId = await createMiaTask(admin, sqlTaskId);
      created.unshift(miaTaskId);

      await loginAndOpenMap(page);
      await loadQueryableLeafIntoCapas(page);
      await enableCapasGfi(page);

      const render = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          response.url().includes(RENDER_PATH) &&
          (response.request().postDataJSON() as { miaTaskIds?: number[] })?.miaTaskIds?.includes(
            miaTaskId,
          ) === true,
        { timeout: 60_000 },
      );
      const [x, y] = await identifyAtMapCenter(page);
      const renderResponse = await render;

      const renderBody = renderResponse.request().postDataJSON() as {
        clickCoordinates?: number[];
      };
      expect(renderBody.clickCoordinates).toEqual([x, y]);
      expect(renderResponse.status(), await renderResponse.text()).toBe(200);
      expect(cellsOf(await renderResponse.json(), miaTaskId).map(Number)).toEqual([x, y]);

      const panel = page.locator(`[data-mia-task-id="${miaTaskId}"] td`);
      await expect(panel).toHaveCount(2, { timeout: 15_000 });
      expect(Number(await panel.nth(0).textContent())).toBe(x);
      expect(Number(await panel.nth(1).textContent())).toBe(y);

      // Same MIA → SQL path, values that change the statement if pasted into the SQL text.
      const pastedX = '0 AS x, 1 AS y --';
      const pastedY = '1); DELETE FROM STM_TASK; --';
      const replay = await page.request.post(renderResponse.url(), {
        headers: renderResponse.request().headers(),
        data: {
          ...(renderResponse.request().postDataJSON() as Record<string, unknown>),
          miaTaskIds: [miaTaskId],
          clickCoordinates: undefined,
          parameters: { clickX: pastedX, clickY: pastedY },
        },
      });
      expect(replay.status(), await replay.text()).toBe(200);
      expect(cellsOf(await replay.json(), miaTaskId)).toEqual([pastedX, pastedY]);
    } finally {
      for (const id of created) {
        await admin.delete(`/backend/api/tasks/${id}`, { headers: { 'X-SITMUN-Client': 'admin' } });
      }
      await admin.dispose();
    }
  });
});

function cellsOf(body: unknown, taskId: number): string[] {
  const tasks = (body as { tasks?: Array<{ taskId?: number; html?: string; error?: string }> })
    .tasks;
  const task = tasks?.find((candidate) => candidate.taskId === taskId);
  expect(task, JSON.stringify(body)).toBeTruthy();
  return [...String(task?.html).matchAll(/<td>([^<]*)<\/td>/g)].map((match) => match[1]);
}

async function createMiaTask(admin: APIRequestContext, sqlTaskId: number): Promise<number> {
  const properties = {
    parentLayout: 'scroll',
    moreInfoAdvanced: true,
    childTaskOrderIds: [sqlTaskId],
    childTaskParameters: { [sqlTaskId]: { clickX: 'clickX', clickY: 'clickY' } },
    parameters: [],
  };
  const created = await admin.post('/backend/api/tasks', {
    headers: ADMIN_HEADERS,
    data: { name: `e2e-mia-xy-${Date.now()}`, properties },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const body = (await created.json()) as { id?: number; _links?: { self?: { href?: string } } };
  const id = body.id ?? Number(body._links?.self?.href?.match(/\/tasks\/(\d+)/)?.[1]);
  expect(id).toBeTruthy();
  for (const [relation, target] of [
    ['type', 'task-types/16'],
    ['cartography', `cartographies/${QUERYABLE_LEAF_CARTOGRAPHY_ID}`],
  ]) {
    const put = await admin.put(`/backend/api/tasks/${id}/${relation}`, {
      headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list' },
      data: `http://localhost/api/${target}`,
    });
    expect(put.ok() || put.status() === 204, await put.text()).toBeTruthy();
  }
  const patched = await admin.patch(`/backend/api/tasks/${id}`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'application/merge-patch+json' },
    data: { properties },
  });
  expect(patched.ok(), await patched.text()).toBeTruthy();
  await grant(admin, id);
  return id;
}
