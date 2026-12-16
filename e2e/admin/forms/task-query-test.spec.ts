import { expect, test, type CreatedResource, type Page } from '../fixtures';
import { dismissBlockingOverlays, gotoCreateForm, saveAndCaptureId } from '../helpers/form';

const LOCALES = ['ca', 'en', 'es', 'fr', 'oc-aranes'] as const;

test.describe('SQL query task test', () => {
  test('undeclared placeholder blocks Test, a declared parameter and a save unblock it, and an edit blocks it again', async ({
    page,
    createdResources,
  }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT ${p} AS echo');
    await expect(page.getByTestId('sql-test')).toBeDisabled();
    await expect(page.getByTestId('sql-test-block')).toContainText('p');
    await expect(page.getByTestId('sql-test-block')).not.toContainText('UNDECLARED');

    await addParameter(page, 'p', 'Echo');
    await openDetails(page);
    await expect(page.getByTestId('sql-test')).toBeDisabled();
    await expect(page.getByTestId('sql-test-save-first')).toBeVisible();
    await saveSqlTask(page, createdResources);
    const testDialog = await openSqlTest(page);
    await testDialog.getByTestId('sql-client-p').fill('hi');
    await testDialog.getByTestId('sql-test-run').click();
    await expect(page.getByTestId('sql-run-Run 1 as written')).toContainText('SELECT ? AS echo');
    const values = page.getByTestId('sql-run-Run 1 as written').locator('.sql-run-grid').first();
    await expect(values).toContainText('1');
    await expect(values).toContainText('hi');
    await testDialog.getByRole('tab').nth(1).click();
    await expect(page.getByTestId('sql-run-Run 2 one page')).toBeVisible();

    await page.keyboard.press('Escape');
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type(' ');
    await expect(page.getByTestId('sql-test')).toBeDisabled();
    await expect(page.getByTestId('sql-test-save-first')).toBeVisible();
    await expect(page.getByTestId('form-save')).toBeEnabled();
  });

  test('a new write SQL task saves its connection and parameter on the first attempt', async ({
    page,
    createdResources,
  }) => {
    const headers = { 'X-SITMUN-Client': 'admin' };
    const name = `e2e-sql-write-${Date.now()}`;
    const connection = await page.request.post('/backend/api/connections', {
      headers,
      data: { name, driver: 'org.postgresql.Driver', url: 'jdbc:postgresql://localhost/e2e' },
    });
    expect(connection.ok(), await connection.text()).toBeTruthy();
    const { id: connectionId } = await connection.json();
    let taskId: number | undefined;

    try {
      await openSqlQuery(page, name);
      await page.locator('[formControlName=wfsWriteEnabled] input').check();
      await page.locator('[data-testid=sql-editor] .cm-content').fill('INSERT INTO target (value) VALUES (${p})');
      await addParameter(page, 'p', 'Value');
      await openDetails(page);
      taskId = await saveSqlTask(page, createdResources);
      await expect(page.getByTestId('sql-test')).toBeDisabled();

      const saved = await page.request.get(`/backend/api/tasks/${taskId}?projection=view`, { headers });
      expect(saved.ok(), await saved.text()).toBeTruthy();
      expect(await saved.json()).toMatchObject({
        connectionId,
        properties: { wfsWriteEnabled: true, parameters: [{ name: 'p', required: true }] },
      });
    } finally {
      if (taskId !== undefined) {
        await page.request.delete(`/backend/api/tasks/${taskId}`, { headers });
      }
      await page.request.delete(`/backend/api/connections/${connectionId}`, { headers });
    }
  });

  test('invalid placeholders are underlined and named', async ({ page }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type("SELECT parcels_${x}, 'a${p}' FROM t");
    await expect(page.locator('.cm-sql-invalid')).toHaveCount(2);
    const problems = page.getByTestId('sql-test-block');
    await expect(problems).toContainText('x');
    await expect(problems).toContainText('p');
    await expect(problems).not.toContainText('NAME_PART');
    await expect(problems).not.toContainText('PARTIAL_LITERAL');
  });

  test('the add-parameter dialog rejects a reserved name and a blank provided value', async ({ page }) => {
    await openSqlQuery(page);
    const dialog = await openParameterDialog(page);
    await dialog.locator('[formControlName=name]').fill('limit');
    await dialog.locator('[formControlName=label]').fill('Limit');
    await confirmParameterDialog(dialog);
    await expect(dialog.locator('mat-error')).toContainText('limit');
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');

    await dialog.locator('[formControlName=name]').fill('secret');
    await dialog.locator('[formControlName=provided]').click();
    await dialog.locator('[formControlName=value]').fill('');
    await confirmParameterDialog(dialog);
    await expect(dialog.locator('mat-error')).toBeVisible();
    await expect(dialog).toBeVisible();
  });

  test('a query that returns more than the row cap shows the truncation notice', async ({ page, createdResources }) => {
    await openSqlQuery(page);
    const sql = process.env.SITMUN_E2E_DATASOURCE_URL
      ? 'SELECT g AS id FROM generate_series(1, 1001) AS g'
      : 'SELECT X AS id FROM SYSTEM_RANGE(1, 1001)';
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type(sql);
    await saveSqlTask(page, createdResources);
    const testDialog = await openSqlTest(page);
    await testDialog.getByTestId('sql-test-run').click();
    await expect(testDialog.getByTestId('sql-truncated')).toBeVisible();
  });

  test('a query that already pages fails the second run', async ({ page, createdResources }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT 1 AS n FETCH FIRST 5 ROWS ONLY');
    await saveSqlTask(page, createdResources);
    const testDialog = await openSqlTest(page);
    await testDialog.getByTestId('sql-test-run').click();
    await expect(testDialog.getByTestId('sql-run-Run 1 as written')).toHaveAttribute('data-ok', 'true');
    await testDialog.getByRole('tab').nth(1).click();
    await expect(testDialog.getByTestId('sql-run-Run 2 one page')).toHaveAttribute('data-ok', 'false');
  });

  test('format inserts line breaks and keeps a system placeholder', async ({ page }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT #{USER_NAME} AS name FROM t WHERE #{USER_NAME} IS NOT NULL');
    await page.getByTestId('sql-format').click();
    const editor = page.locator('[data-testid=sql-editor]');
    await expect(editor.locator('.cm-line')).not.toHaveCount(1);
    await expect(editor).toContainText('#{USER_NAME}');
  });

  test('an empty result shows no rows in both runs', async ({ page, createdResources }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT 1 AS n WHERE 1 = 0');
    await saveSqlTask(page, createdResources);
    const testDialog = await openSqlTest(page);
    await testDialog.getByTestId('sql-test-run').click();
    await expect(testDialog.getByTestId('sql-run-Run 1 as written')).toHaveAttribute('data-ok', 'true');
    await expect(testDialog.getByTestId('sql-run-Run 1 as written')).toContainText(/No rows\.|Sin filas\.|Sense files\.|Aucune ligne\.|Cap de linha\./);
    await testDialog.getByRole('tab').nth(1).click();
    await expect(testDialog.getByTestId('sql-run-Run 2 one page')).toHaveAttribute('data-ok', 'true');
    await expect(testDialog.getByTestId('sql-run-Run 2 one page')).toContainText(/No rows\.|Sin filas\.|Sense files\.|Aucune ligne\.|Cap de linha\./);
  });

  test('a provided parameter shows its stored value and binds it', async ({ page, createdResources }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT ${secret} AS echo');
    await addProvidedParameter(page, 'secret', 'Secret', 'kept');
    await openDetails(page);
    await saveSqlTask(page, createdResources);
    const testDialog = await openSqlTest(page);
    await expect(testDialog).toContainText('secret: kept');
    await expect(testDialog.getByTestId('sql-client-secret')).toHaveCount(0);
    await testDialog.getByTestId('sql-test-run').click();
    await expect(testDialog.getByTestId('sql-run-Run 1 as written')).toContainText('SELECT ? AS echo');
    await expect(testDialog.getByTestId('sql-run-Run 1 as written').locator('.sql-run-grid').first()).toContainText('kept');
  });

  test('the requested page is appended only to the second run', async ({ page, createdResources }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT 1 AS n');
    await saveSqlTask(page, createdResources);
    const testDialog = await openSqlTest(page);
    await testDialog.getByTestId('sql-limit').fill('2');
    await testDialog.getByTestId('sql-offset').fill('1');
    await testDialog.getByTestId('sql-test-run').click();
    await expect(testDialog.getByTestId('sql-run-Run 1 as written')).not.toContainText('OFFSET');
    await testDialog.getByRole('tab').nth(1).click();
    await expect(testDialog.getByTestId('sql-run-Run 2 one page')).toContainText('OFFSET 1 ROWS FETCH NEXT 2 ROWS ONLY');
  });

  test('an unused parameter keeps Test disabled', async ({ page }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT 1 AS n');
    await addParameter(page, 'extra', 'Extra');
    await openDetails(page);
    await expect(page.getByTestId('sql-test')).toBeDisabled();
  });

  test('an unknown table fails both runs', async ({ page, createdResources }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT * FROM table_that_does_not_exist');
    await saveSqlTask(page, createdResources);
    const testDialog = await openSqlTest(page);
    await testDialog.getByTestId('sql-test-run').click();
    await expect(testDialog.getByTestId('sql-run-Run 1 as written')).toHaveAttribute('data-ok', 'false');
    await expect(testDialog.getByTestId('sql-run-Run 1 as written').locator('textarea').last()).not.toHaveValue('');
    await testDialog.getByRole('tab').nth(1).click();
    await expect(testDialog.getByTestId('sql-run-Run 2 one page')).toHaveAttribute('data-ok', 'false');
    await expect(testDialog.getByTestId('sql-run-Run 2 one page').locator('textarea').last()).not.toHaveValue('');
  });

  test('the test dialog has no raw translation keys in any locale', async ({ page, createdResources }) => {
    await openSqlQuery(page);
    await page.locator('[data-testid=sql-editor] .cm-content').click();
    await page.keyboard.type('SELECT 1 AS n');
    const id = await saveSqlTask(page, createdResources);
    for (const locale of LOCALES) {
      await page.evaluate((lang) => localStorage.setItem('lang', lang), locale);
      await page.goto(`/#/taskQuery/${id}/5`);
      await page.reload();
      const dialog = await openSqlTest(page);
      await expect(dialog).not.toContainText('entity.task.query.');
      await page.keyboard.press('Escape');
    }
  });

  test('the save-first hint has no raw translation key in any locale', async ({ page }) => {
    const hints = new Set<string>();
    for (const locale of LOCALES) {
      await page.addInitScript((lang) => {
        localStorage.setItem('lang', lang);
      }, locale);
      // goto to the same hash URL keeps the document, so the locale and connection list would be stale.
      await page.goto('about:blank');
      await openSqlQuery(page);
      const hint = page.getByTestId('sql-test-save-first');
      await expect(hint).toBeVisible();
      await expect(hint).not.toContainText('entity.task.query.');
      hints.add((await hint.textContent()) ?? '');
    }
    expect(hints.size).toBe(LOCALES.length);
  });
});

async function openSqlQuery(page: Page, connectionName?: string): Promise<void> {
  connectionName ??= await ensureConnection(page);
  await gotoCreateForm(page, '/#/taskQuery/-1/5', 'name');
  await page.locator('[formControlName=name]').fill(`e2e-sql-${Date.now()}`);
  await selectOption(page, 'scope', /sql/i);
  await selectOption(page, 'taskGroupId', /.+/);
  await selectOption(page, 'connectionId', new RegExp(escapeRegExp(connectionName), 'i'));
  await expect(page.getByTestId('sql-editor')).toBeVisible();
}

async function ensureConnection(page: Page): Promise<string> {
  const url = process.env.SITMUN_E2E_DATASOURCE_URL;
  if (!url) {
    return 'E2E H2 self (Plantilla SQL)';
  }
  const username = process.env.SITMUN_E2E_DATASOURCE_USERNAME;
  const password = process.env.SITMUN_E2E_DATASOURCE_PASSWORD;
  expect(username, 'SITMUN_E2E_DATASOURCE_USERNAME').toBeTruthy();
  expect(password, 'SITMUN_E2E_DATASOURCE_PASSWORD').toBeTruthy();
  const name = `e2e-pg16-${Date.now()}`;
  const created = await page.request.post('/backend/api/connections', {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'application/json' },
    data: {
      name,
      driver: 'org.postgresql.Driver',
      user: username,
      password,
      url,
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  return name;
}

async function saveSqlTask(page: Page, createdResources: CreatedResource[]): Promise<number> {
  const id = await saveAndCaptureId(page, 'tasks');
  createdResources.push({ collection: 'tasks', id });
  await expect(page.getByTestId('sql-test-save-first')).toHaveCount(0);
  return id;
}

async function openSqlTest(page: Page) {
  const button = page.getByTestId('sql-test');
  await expect(button).toBeEnabled();
  await button.click();
  const dialog = page.locator('mat-dialog-container').getByTestId('sql-test-dialog');
  await expect(dialog).toBeVisible();
  return dialog;
}

async function addParameter(page: Page, name: string, label: string): Promise<void> {
  const dialog = await openParameterDialog(page);
  await fillParameter(page, dialog, name, label);
  await confirmParameterDialog(dialog);
  await expect(dialog).toBeHidden();
}

async function addProvidedParameter(page: Page, name: string, label: string, value: string): Promise<void> {
  const dialog = await openParameterDialog(page);
  await fillParameter(page, dialog, name, label);
  await dialog.locator('[formControlName=value]').fill(value);
  await dialog.locator('[formControlName=provided]').click();
  await confirmParameterDialog(dialog);
  await expect(dialog).toBeHidden();
}

async function fillParameter(
  page: Page,
  dialog: ReturnType<Page['locator']>,
  name: string,
  label: string,
): Promise<void> {
  await dialog.locator('[formControlName=name]').fill(name);
  await dialog.locator('[formControlName=label]').fill(label);
  await dialog.locator('[formControlName=dataType]').click();
  await page.getByRole('option', { name: 'string' }).click();
}

async function openParameterDialog(page: Page) {
  await page.getByRole('tab', { name: /Parameters|Paràmetres|Parámetros|Paramètres/i }).click();
  const grid = page.locator('.mat-mdc-tab-body-active app-relation-grid');
  await expect(grid).toBeVisible();
  await grid
    .locator('button')
    .filter({ has: page.locator('mat-icon', { hasText: 'add_circle_outline' }) })
    .first()
    .click();
  const dialog = page.locator('mat-dialog-container').filter({ has: page.locator('[formControlName=name]') });
  // MatDialog focuses its first field only after the open animation; text typed before then lands in Name.
  await expect(dialog.locator('[formControlName=name]')).toBeFocused();
  return dialog;
}

async function confirmParameterDialog(dialog: ReturnType<Page['locator']>): Promise<void> {
  await dialog.locator('mat-dialog-actions button').filter({ hasText: 'add_circle_outline' }).click();
}

async function openDetails(page: Page): Promise<void> {
  await page.getByRole('tab', { name: /General information|Informació general|Información general|Informations générales|Informacions generalas/i }).click();
}

async function selectOption(page: Page, controlName: string, text: RegExp): Promise<void> {
  const select = page.locator(`[formControlName=${controlName}]`);
  await select.scrollIntoViewIfNeeded();
  await dismissBlockingOverlays(page);
  await select.locator('.mat-mdc-select-trigger').click({ force: true });
  const option = page.getByRole('option').filter({ hasText: text }).first();
  await option.waitFor({ state: 'visible' });
  await option.click();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
