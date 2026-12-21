import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

import { APP_ID, CHECKBOX_LOAD_FOLDER_TITLE, CHECKBOX_LOAD_FOLDER_TREE_NODE_DB_ID, NON_RADIO_ROOT_FOLDER_TITLE, ROLE_ID, TERRITORY_ID, readViewerCredentials } from './fixtures';
import { urls } from '../ports.mjs';
import { ADMIN_HEADERS } from './helpers/tasks';
import { expandNodeByTitle, loginAndOpenMap } from './helpers/mia';

test.describe('SQL query binding', () => {
  for (const withActions of [false, true]) {
  test(withActions ? 'compares, confirms WFS and writes the authorized PostgreSQL selection'
    : 'saved WFS task publishes both linked selectors and preserves their chosen codes through WFS', async ({playwright}) => {
    const postgresUrl = process.env.SITMUN_WFS_ACTION_POSTGRES_URL;
    test.skip(withActions && !postgresUrl, 'Requires an isolated PostgreSQL action test database');
    const admin = await playwright.request.newContext({baseURL: urls.backend});
    const viewer = await playwright.request.newContext({baseURL: urls.viewer});
    try {
      await loginAdmin(admin);
      const token = await proxyToken(viewer);
      const auth = {Authorization: `Bearer ${token}`};
      const expectedStreet = withActions ? `C${Date.now()}` : 'C034';
      const street = await createSqlTask(admin, `SELECT '${expectedStreet}' AS "id", 'Carrer Major' AS "label"`, []);
      const portals = await createWfsReadApiTask(admin);
      const serviceId = await createResource(admin, 'services', {
        name: `WFS field queries ${Date.now()}`, type: 'WFS', blocked: false, isProxied: true,
        serviceURL: `${urls.wmsStub}/wfs-edit/flow-${Date.now()}/wfs`
      });
      const cartographyId = await createResource(admin, 'cartographies', {
        name: 'WFS addresses', layers: ['a:address'], queryableFeatureAvailable: true,
        queryableFeatureEnabled: true, blocked: false, service: resource('services', serviceId)
      });
      await grantWfsLayer(admin, cartographyId);
      const editId = await createResource(admin, 'tasks', {name: 'Edit WFS addresses', properties: {scope: 'feat-edit'}});
      await relation(admin, 'tasks', editId, 'type', resource('task-types', 0));
      await relation(admin, 'tasks', editId, 'cartography', resource('cartographies', cartographyId));
      await grant(admin, editId);
      const namespace = 'urn:sitmun:e2e:addresses';
      const field = (name: string) => `{${namespace}}${name}`;
      const streetField = field('street');
      const portalField = field('portal');
      const actionFixture = withActions ? await configureActionFixture(admin, postgresUrl!, portals, streetField) : undefined;
      const save = await admin.patch(`/api/tasks/${editId}`, {
        headers: {...ADMIN_HEADERS, 'Content-Type': 'application/merge-patch+json'},
        data: {properties: {
          wfsAttributePolicy: {version: 2, featureType: field('address'), editableAttributes: [streetField, portalField],
            hiddenAttributes: [], generatedAttributes: []},
          wfsFieldQueries: {version: 2, cartographyId, featureType: field('address'), bindings: [
            {id: 'street-selector', queryTaskId: street, inputs: [], trigger: {mode: 'onOpen'},
              result: {mode: 'select', itemsPath: '', labelPath: 'label',
                targets: [{targetField: streetField, valuePath: 'id'}]}},
            {id: 'portal-selector', queryTaskId: portals, inputs: [{parameter: 'street', fromField: streetField},
              {parameter: 'district', fromField: streetField}],
              trigger: {mode: 'onDependencyChange', watchFields: [streetField]},
              result: {mode: 'select', itemsPath: 'dades.portals', labelPath: 'adreca.nom',
                targets: [{targetField: portalField, valuePath: 'codi'}]}}
          ], panel: actionFixture?.panel}
        }}
      });
      expect(save.ok(), await save.text()).toBeTruthy();
      const profile = await viewer.get(`/backend/api/config/client/profile/${APP_ID}/${TERRITORY_ID}`);
      expect(profile.ok(), await profile.text()).toBeTruthy();
      const tasks = (await profile.json()).tasks as Array<{id: string; wfsReadUrl?: string;
        wfsActionUrl?: string; wfsFieldQueries?: {bindings: {queryTaskId: number}[]} }>;
      expect(tasks.find((task) => task.id === `task/${editId}`)?.wfsFieldQueries?.bindings.map((binding) => binding.queryTaskId))
        .toEqual([street, portals]);
      const readable = async (id: number, params?: Record<string, string>) => {
        const url = tasks.find((task) => task.id === `task/${id}`)?.wfsReadUrl;
        expect(url).toBeTruthy();
        const response = await viewer.get(url!, {headers: auth, params});
        expect(response.ok(), await response.text()).toBeTruthy();
        return response.json();
      };
      const [streetRow] = await readable(street);
      const streetCode = column(streetRow, 'id');
      const response = await readable(portals, {street: String(streetCode), district: String(streetCode)});
      const portalCode: string = response.dades.portals[0].codi;
      expect(streetCode).toBe(expectedStreet);
      expect(portalCode).toBe('0012');
      expect(response.dades.portals[0]).toMatchObject({
        street: String(streetCode), district: String(streetCode)
      });
      if (actionFixture) expect(await readable(actionFixture.destination, {street: expectedStreet})).toEqual([]);
      const wfs = `/middleware/proxy/${APP_ID}/${TERRITORY_ID}/WFS/${serviceId}/${cartographyId}`;
      const transaction = await viewer.post(wfs, {
        headers: {...auth, 'Content-Type': 'application/xml'},
        data: `<wfs:Transaction xmlns:wfs="http://www.opengis.net/wfs" xmlns:ogc="http://www.opengis.net/ogc" xmlns:a="${namespace}" version="1.1.0">
          <wfs:Update typeName="a:address">
            <wfs:Property><wfs:Name>a:street</wfs:Name><wfs:Value>${streetCode}</wfs:Value></wfs:Property>
            <wfs:Property><wfs:Name>a:portal</wfs:Name><wfs:Value>${portalCode}</wfs:Value></wfs:Property>
            <ogc:Filter><ogc:FeatureId fid="address.1"/></ogc:Filter>
          </wfs:Update>
        </wfs:Transaction>`
      });
      expect(transaction.ok(), await transaction.text()).toBeTruthy();
      expect(await transaction.text()).toContain('<wfs:totalUpdated>1</wfs:totalUpdated>');
      const saved = await viewer.get(`${wfs}?SERVICE=WFS&REQUEST=GetFeature&TYPENAME=a%3Aaddress&FEATUREID=address.1&OUTPUTFORMAT=application%2Fjson`, {headers: auth});
      expect(saved.ok(), await saved.text()).toBeTruthy();
      expect((await saved.json()).features[0].properties).toEqual({street: expectedStreet, portal: '0012'});
      const actions = `/middleware/proxy/${APP_ID}/${TERRITORY_ID}/WFS-ACTION/${cartographyId}`;
      expect((await viewer.get(`${actions}/execute`, {headers: auth})).status()).toBe(405);
      expect((await viewer.post(`${actions}/verify`, {data: {featureId: 'address.1'}})).status()).toBe(401);
      if (actionFixture) {
        expect(tasks.find((task) => task.id === `task/${editId}`)?.wfsActionUrl).toContain(actions);
        let receipt: string | undefined;
        await expect.poll(async () => {
          const verified = await viewer.post(`${actions}/verify`, {headers: auth, data: {featureId: 'address.1'}});
          expect(verified.ok(), await verified.text()).toBeTruthy();
          const confirmation = await verified.json() as {kind: string; receipt: string};
          receipt = confirmation.receipt;
          return confirmation.kind;
        }).toBe('saved');
        const data = {featureId: 'address.1', actionTaskId: actionFixture.action, receipt,
          items: [{key: portalCode, values: {street: expectedStreet, reference: portalCode}}]};
        expect((await viewer.post(`${actions}/execute`, {headers: auth, data: {...data, sql: 'unused'}})).status()).toBe(400);
        const forged = {...data, items: [{...data.items[0], values: {...data.items[0].values, reference: 'other'}}]};
        expect((await viewer.post(`${actions}/execute`, {headers: auth, data: forged})).status()).toBe(409);
        const executed = await viewer.post(`${actions}/execute`, {headers: auth, data});
        expect(executed.ok(), await executed.text()).toBeTruthy();
        expect(await executed.json()).toEqual({outcome: 'success'});
        expect(await readable(actionFixture.destination, {street: expectedStreet})).toEqual([{street: expectedStreet, ref: portalCode}]);
      } else {
        expect((await viewer.post(`${actions}/verify`, {headers: auth, data: {featureId: 'address.1'}})).status()).toBe(403);
      }
    } finally {
      await admin.dispose();
      await viewer.dispose();
    }
  });
  }

  test('selects GeoJSON query result on map and saves both attributes through WFSEdit', async ({page, playwright}) => {
    const admin = await playwright.request.newContext({baseURL: urls.backend});
    let nodeId: number | undefined;
    let editId: number | undefined;
    let editControls: WfsEditControls | undefined;
    let queryId: number | undefined;
    let cartographyId: number | undefined;
    let serviceId: number | undefined;
    try {
      await loginAdmin(admin);
      serviceId = await createResource(admin, 'services', {
        name: `WFS map query ${Date.now()}`, type: 'WFS', blocked: false, isProxied: true,
        serviceURL: `${urls.wmsStub}/wfs-edit/map-save-${Date.now()}/wfs`
      });
      const cartographyName = `WFS map query layer ${Date.now()}`;
      cartographyId = await createResource(admin, 'cartographies', {
        name: cartographyName, layers: ['a:address'], blocked: false,
        queryableFeatureAvailable: true, queryableFeatureEnabled: true, service: resource('services', serviceId)
      });
      await grantWfsLayer(admin, cartographyId);
      queryId = await createMapGeoJsonApiTask(admin);
      editId = await createResource(admin, 'tasks', {name: `WFS map edit ${Date.now()}`, properties: {scope: 'feat-edit'}});
      await relation(admin, 'tasks', editId, 'type', resource('task-types', 0));
      await relation(admin, 'tasks', editId, 'cartography', resource('cartographies', cartographyId));
      await grant(admin, editId);
      editControls = await createWfsEditControls(admin, true);

      const field = (name: string) => `{https://sitmun.org/e2e/addresses}${name}`;
      const street = field('street');
      const portal = field('portal');
      const parent = await admin.get(`/api/tree-nodes/${CHECKBOX_LOAD_FOLDER_TREE_NODE_DB_ID}/tree`,
        {headers: {'X-SITMUN-Client': 'admin'}});
      expect(parent.ok(), await parent.text()).toBeTruthy();
      const treeId = Number((await parent.json()).id);
      const createdNode = await admin.post('/api/tree-nodes', {
        headers: ADMIN_HEADERS,
        data: {name: `WFS map ${Date.now()}`, tree: resource('trees', treeId),
          parent: resource('tree-nodes', CHECKBOX_LOAD_FOLDER_TREE_NODE_DB_ID),
          cartography: resource('cartographies', cartographyId), queryableActive: true, visible: true, active: false, order: 91}
      });
      expect(createdNode.ok(), await createdNode.text()).toBeTruthy();
      nodeId = Number(createdNode.headers().location?.match(/\/(\d+)$/)?.[1]);
      expect(nodeId).toBeTruthy();
      const saved = await admin.patch(`/api/tasks/${editId}`, {
        headers: {...ADMIN_HEADERS, 'Content-Type': 'application/merge-patch+json'},
        data: {properties: {
          wfsAttributePolicy: {version: 2, featureType: field('address'), editableAttributes: [street, portal],
            hiddenAttributes: [], generatedAttributes: []},
          wfsFieldQueries: {version: 2, cartographyId, featureType: field('address'), bindings: [{
            id: 'map-street-query', queryTaskId: queryId, inputs: [], trigger: {mode: 'onOpen'},
            result: {mode: 'map', itemsPath: 'results', labelPath: 'label', geometryPath: 'geometry',
              geometryCrs: 'EPSG:25831',
              targets: [{targetField: street, valuePath: 'code'}, {targetField: portal, valuePath: 'portal'}]}
          }]}
        }}
      });
      expect(saved.ok(), await saved.text()).toBeTruthy();
      const viewer = await playwright.request.newContext({baseURL: urls.viewer});
      try {
        const token = await proxyToken(viewer);
        expect(token).toBeTruthy();
        const profile = await viewer.get(`/backend/api/config/client/profile/${APP_ID}/${TERRITORY_ID}`);
        expect(profile.ok(), await profile.text()).toBeTruthy();
        const profileTasks = (await profile.json()).tasks as Array<{
          id: string; 'ui-control'?: string; typeId?: number;
        }>;
        expect(profileTasks.some((task) =>
          task['ui-control'] === 'sitmun.WFSEditAdvanced' && task.typeId === 1),
        'effective profile must include the WFSEditAdvanced basic task').toBe(true);
      } finally {
        await viewer.dispose();
      }

      await loginAndOpenMap(page);
      await expandNodeByTitle(page, NON_RADIO_ROOT_FOLDER_TITLE);
      await expandNodeByTitle(page, CHECKBOX_LOAD_FOLDER_TITLE);
      const layerNode = page.locator('#tc-slot-toc li').filter({hasText: /^WFS map \d+$/});
      await layerNode.locator('input.sitmun-lcat-leaf-load').check();
      const editControl = page.locator('#tc-slot-wfsedit');
      const toolsPanel = page.locator('.tc-left-panel');
      const toolsTab = page.locator('#tools-tab');
      await expect.poll(async () => {
        if (await toolsPanel.evaluate((element) => element.classList.contains('tc-collapsed-left'))) {
          await toolsTab.evaluate((tab: HTMLElement) => tab.click());
        }
        return toolsPanel.evaluate((element) => !element.classList.contains('tc-collapsed-left'));
      }).toBe(true);
      const editHeading = editControl.getByRole('heading').first();
      await editHeading.click();
      const editLayerSelector = editControl.locator('select.tc-ctl-wfsedit-layer-sel');
      await expect(editLayerSelector).toBeVisible();
      await expect(editLayerSelector).toBeEnabled();
      await expect(editLayerSelector.getByRole('option', {name: cartographyName, exact: true})).toBeAttached();
      await editLayerSelector.selectOption({label: cartographyName});
      // WFSEdit activates selection when the edit session opens. Clicking this
      // toggle again would deactivate it and leave ordinary map popups enabled.
      const selectTool = editControl.getByRole('button', {name: 'Seleccionar', exact: true});
      await expect(selectTool).toHaveClass(/(?:^|\s)active(?:\s|$)/, {timeout: 30_000});
      const map = page.locator('#mapa');
      const bounds = await map.boundingBox();
      expect(bounds).toBeTruthy();
      await page.evaluate((center) => {
        const mapElement = document.querySelector('.tc-map');
        const view = (window as any).TC?.Map?.get(mapElement)?.wrap?.map?.getView?.();
        view?.setCenter(center);
        view?.setZoom(12);
      }, [422500, 4608500]);
      await page.mouse.click(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
      const pickerStatus = page.locator('.sitmun-wfs-query-map-label');
      await expect(pickerStatus).toBeAttached({timeout: 30_000});
      // Move the non-modal form away from the candidate at the map centre.
      const toolbar = page.locator('.sitmun-map-feature-panel-toolbar');
      const toolbarBounds = await toolbar.boundingBox();
      expect(toolbarBounds).toBeTruthy();
      await page.mouse.move(toolbarBounds!.x + toolbarBounds!.width / 2, toolbarBounds!.y + toolbarBounds!.height / 2);
      await page.mouse.down();
      await page.mouse.move(bounds!.x + 20, toolbarBounds!.y + toolbarBounds!.height / 2);
      await page.mouse.up();
      await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
      await expect(pickerStatus).toContainText('Carrer Major', {timeout: 30_000});
      await page.mouse.click(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
      await expect(page.getByLabel('street')).toHaveValue('C034');
      await expect(page.getByLabel('portal')).toHaveValue('0012');
      const form = page.getByRole('dialog', {name: /Atributs de WFS map/});
      await form.getByRole('button', {name: 'Aplicar a la sessió', exact: true}).click();
      await expect(form.getByText('Sense canvis d’atributs per aplicar')).toBeVisible();
      await expect(form.getByText('Canvis pendents de desar al servidor')).toBeVisible();
      await form.getByRole('button', {name: 'Tancar', exact: true}).click();
      await expect(form).toBeHidden();
      const wfsSave = editControl.getByRole('button', {name: 'Sincronizar canvis', exact: true});
      await expect(wfsSave).toBeEnabled();
      const confirmation = page.waitForEvent('dialog', {timeout: 30_000}).then(async (dialog) => {
        expect(dialog.type()).toBe('confirm');
        await dialog.accept();
      });
      const [transaction] = await Promise.all([
        page.waitForResponse((response) => response.request().method() === 'POST' &&
          response.url().includes('/WFS/'), {timeout: 30_000}),
        wfsSave.click({timeout: 30_000}),
        confirmation
      ]);
      expect(transaction.ok(), await transaction.text()).toBeTruthy();
      expect(await transaction.text()).toContain('<wfs:totalUpdated>1</wfs:totalUpdated>');
      const wfs = `/middleware/proxy/${APP_ID}/${TERRITORY_ID}/WFS/${serviceId}/${cartographyId}`;
      const savedViewer = await playwright.request.newContext({baseURL: urls.viewer});
      const token = await proxyToken(savedViewer);
      const response = await savedViewer.get(`${wfs}?SERVICE=WFS&REQUEST=GetFeature&TYPENAME=a%3Aaddress&FEATUREID=address.1&OUTPUTFORMAT=application%2Fjson`,
        {headers: {Authorization: `Bearer ${token}`}});
      expect(response.ok(), await response.text()).toBeTruthy();
      expect((await response.json()).features[0].properties).toEqual({street: 'C034', portal: '0012'});
      await savedViewer.dispose();
    } finally {
      const cleanup: Array<() => Promise<unknown>> = [];
      if (nodeId) {
        cleanup.push(() => admin.delete(`/api/tree-nodes/${nodeId}/cartography`, {headers: {'X-SITMUN-Client': 'admin'}}));
        cleanup.push(() => admin.delete(`/api/tree-nodes/${nodeId}`, {headers: ADMIN_HEADERS}));
      }
      if (editControls) cleanup.push(() => editControls!.dispose());
      if (editId) cleanup.push(() => admin.delete(`/api/tasks/${editId}`, {headers: ADMIN_HEADERS}));
      if (queryId) cleanup.push(() => admin.delete(`/api/tasks/${queryId}`, {headers: ADMIN_HEADERS}));
      if (cartographyId) cleanup.push(() => admin.delete(`/api/cartographies/${cartographyId}`, {headers: ADMIN_HEADERS}));
      if (serviceId) cleanup.push(() => admin.delete(`/api/services/${serviceId}`, {headers: ADMIN_HEADERS}));
      const failures: unknown[] = [];
      try {
        for (const operation of cleanup) {
          try {
            await operation();
          } catch (error) {
            failures.push(error);
          }
        }
      } finally {
        await admin.dispose();
      }
      if (failures.length) {
        throw new AggregateError(failures, 'Failed to clean up WFS map query fixture');
      }
    }
  });

  test('renders comparison results in the real AG Grid with checkbox, header and keyboard selection rules', async ({ page, playwright }) => {
    const admin = await playwright.request.newContext({baseURL: urls.backend});
    const viewer = await playwright.request.newContext({baseURL: urls.viewer});
    let leftQueryId: number | undefined;
    let rightQueryId: number | undefined;
    let scene: WfsMapScene | undefined;
    try {
      await loginAdmin(admin);
      const leftTaskId = await createSqlTask(admin,
        `SELECT 'A' AS "id", 'Alpha' AS "name" UNION ALL SELECT 'B' AS "id", 'Beta' AS "name" `
        + `UNION ALL SELECT 'dup' AS "id", 'Duplicate one' AS "name" UNION ALL SELECT 'dup' AS "id", 'Duplicate two' AS "name" `
        + `UNION ALL SELECT '' AS "id", 'Missing key' AS "name"`, []);
      leftQueryId = leftTaskId;
      const rightTaskId = await createSqlTask(admin,
        `SELECT 'A' AS "id", 'Alpha' AS "name" UNION ALL SELECT 'B' AS "id", 'Beta' AS "name"`, []);
      rightQueryId = rightTaskId;
      const activeScene = await createWfsMapScene(admin, {
        label: 'WFS comparison grid',
        editLabel: 'WFS comparison edit',
        withAttributeForm: true,
        properties: (cartographyId, field) => ({
          wfsAttributePolicy: {version: 2, featureType: field('address'),
            editableAttributes: [field('street'), field('portal')],
            hiddenAttributes: [], generatedAttributes: []},
          wfsFieldQueries: {version: 2, cartographyId, featureType: field('address'), bindings: [], panels: [{
            title: 'Comparison grid', trigger: {mode: 'manual'},
            left: {label: 'Left', queryTaskId: leftTaskId, inputs: [], itemsPath: '', keyPath: 'id',
              columns: [{label: 'Name', path: 'name'}]},
            right: {label: 'Right', queryTaskId: rightTaskId, inputs: [], itemsPath: '', keyPath: 'id',
              columns: [{label: 'Name', path: 'name'}]}
          }]}
        })
      });
      scene = activeScene;
      const token = await proxyToken(viewer);
      expect(token).toBeTruthy();
      const profile = await viewer.get(`/backend/api/config/client/profile/${APP_ID}/${TERRITORY_ID}`);
      expect(profile.ok(), await profile.text()).toBeTruthy();
      const profileTasks = (await profile.json()).tasks as Array<{
        id: string; 'ui-control'?: string; typeId?: number;
        wfsFieldQueries?: {panels?: Array<{title: string}>};
      }>;
      expect(profileTasks.some((task) =>
        task['ui-control'] === 'sitmun.WFSEditAdvanced' && task.typeId === 1),
      'effective profile must include the WFSEditAdvanced basic task').toBe(true);
      expect(profileTasks.find((task) => task.id === `task/${activeScene.editId}`)
        ?.wfsFieldQueries?.panels?.map((panel) => panel.title)).toEqual(['Comparison grid']);

      await loginAndOpenMap(page);
      await expandNodeByTitle(page, NON_RADIO_ROOT_FOLDER_TITLE);
      await expandNodeByTitle(page, CHECKBOX_LOAD_FOLDER_TITLE);
      await page.locator('#tc-slot-toc li').filter({hasText: /^WFS comparison grid \d+$/})
        .locator('input.sitmun-lcat-leaf-load').check();
      await openWfsEditLayer(page, activeScene.cartographyName);
      await centerMap(page, [422500, 4608500], 12);
      const point = await mapPixel(page, [422500, 4608500]);
      await page.mouse.click(point.x, point.y);
      const panel = page.locator('.sitmun-map-feature-panel app-wfs-query-comparison');
      await expect(panel).toBeVisible({timeout: 30_000});
      await expect(panel.getByRole('heading', {name: 'Comparison grid'})).toBeVisible();
      await panel.getByRole('button', {name: 'Compara les fonts', exact: true}).click();
      const grid = panel.locator('app-data-grid-wrapper');
      const rows = grid.locator('.ag-row[row-id]');
      await expect(rows).toHaveCount(5, {timeout: 30_000});

      const validA = grid.locator('.ag-row[row-id="key:A"]');
      const validB = grid.locator('.ag-row[row-id="key:B"]');
      const invalidRows = grid.locator('.ag-row[row-id^="invalid:"]');
      await expect(invalidRows).toHaveCount(3);
      const checkbox = (row: typeof validA) => row.locator('.ag-selection-checkbox input.ag-checkbox-input');
      const headerCheckbox = grid.getByRole('checkbox', {name: 'Column with Header Selection', exact: true});
      const selectedRows = grid.locator('.ag-row-selected');
      await expect(checkbox(validA)).toBeEnabled();
      await expect(checkbox(validB)).toBeEnabled();
      for (let index = 0; index < 3; index += 1) {
        await expect(checkbox(invalidRows.nth(index))).toBeDisabled();
      }
      await checkbox(invalidRows.nth(0)).evaluate((element) => (element as HTMLInputElement).click());
      await expect(selectedRows).toHaveCount(0);

      await checkbox(validA).click({force: true});
      await expect(validA).toHaveClass(/ag-row-selected/);
      await expect(validB).not.toHaveClass(/ag-row-selected/);
      await expect.poll(() => headerCheckbox.evaluate(
        (element) => (element as HTMLInputElement).indeterminate)).toBe(true);

      await headerCheckbox.click({force: true});
      await expect(selectedRows).toHaveCount(2);
      await expect(validA).toHaveClass(/ag-row-selected/);
      await expect(validB).toHaveClass(/ag-row-selected/);
      await expect.poll(() => headerCheckbox.evaluate(
        (element) => ({checked: (element as HTMLInputElement).checked,
          indeterminate: (element as HTMLInputElement).indeterminate}))).toEqual({checked: true, indeterminate: false});

      await headerCheckbox.click({force: true});
      await expect(selectedRows).toHaveCount(0);
      await expect.poll(() => headerCheckbox.evaluate(
        (element) => (element as HTMLInputElement).checked)).toBe(false);

      await validB.locator('.ag-cell[col-id="key"]').click();
      await expect(selectedRows).toHaveCount(0);

      const keyboardCellA = validA.locator('.ag-cell[col-id="key"]');
      await keyboardCellA.click();
      await expect(keyboardCellA).toHaveClass(/ag-cell-focus/);
      await page.keyboard.press('Space');
      await expect(validA).toHaveClass(/ag-row-selected/);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Space');
      await expect(validB).toHaveClass(/ag-row-selected/);
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Space');
      await expect(invalidRows.nth(0)).not.toHaveClass(/ag-row-selected/);
      await expect(selectedRows).toHaveCount(2);

      await headerCheckbox.focus();
      await expect(headerCheckbox).toBeFocused();
      await page.keyboard.press('Space');
      await expect(selectedRows).toHaveCount(0);

      await expect(grid.locator('.ag-floating-filter')).toHaveCount(0);
      await expect(grid.locator('.ag-header-cell-menu-button')).toHaveCount(0);
      await expect(grid.locator('.ag-pagination')).toHaveCount(0);
      await expect(panel.getByRole('searchbox')).toHaveCount(0);
      await expect(grid.locator('.ag-root')).toHaveClass(/ag-layout-auto-height/);

      await checkbox(validA).click({force: true});
      await expect(selectedRows).toHaveCount(1);
      await page.setViewportSize({width: 390, height: 844});
      await expect.poll(() => panel.locator('.sources').evaluate(
        (element) => getComputedStyle(element).gridTemplateColumns.trim().split(/\s+/).length)).toBe(1);
      await expect.poll(() => panel.evaluate((element) => element.clientWidth)).toBeLessThan(420);

      const largeCommand = `SELECT 'A' AS "id", 'Alpha' AS "name" UNION ALL SELECT 'B' AS "id", 'Beta' AS "name" `
        + `UNION ALL SELECT CAST(X AS VARCHAR) AS "id", CAST(X AS VARCHAR) AS "name" FROM SYSTEM_RANGE(1, 499)`;
      const updatedQuery = await admin.patch(`/api/tasks/${leftQueryId}`, {
        headers: {...ADMIN_HEADERS, 'Content-Type': 'application/merge-patch+json'},
        data: {properties: {scope: 'sql-query', command: largeCommand, parameters: []}}
      });
      expect(updatedQuery.ok(), await updatedQuery.text()).toBeTruthy();
      await panel.getByRole('button', {name: 'Compara les fonts', exact: true}).click();
      await expect(rows).toHaveCount(500, {timeout: 30_000});
      await expect(selectedRows).toHaveCount(0);
      await expect(panel.locator('.truncated-note')).toBeVisible();
      await expect(grid.locator('.ag-root')).toHaveClass(/ag-layout-auto-height/);
    } finally {
      if (scene) await scene.dispose();
      if (leftQueryId) await admin.delete(`/api/tasks/${leftQueryId}`, {headers: ADMIN_HEADERS});
      if (rightQueryId) await admin.delete(`/api/tasks/${rightQueryId}`, {headers: ADMIN_HEADERS});
      await admin.dispose();
      await viewer.dispose();
    }
  });

  test('keeps geometry editing and hides attribute form when profile lacks the WFSEditAdvanced task', async ({ page, playwright }) => {
    const admin = await playwright.request.newContext({baseURL: urls.backend});
    const viewer = await playwright.request.newContext({baseURL: urls.viewer});
    let panelQueryId: number | undefined;
    let scene: WfsMapScene | undefined;
    try {
      await loginAdmin(admin);
      const queryId = await createSqlTask(admin, "SELECT 'A' AS id, 'Alpha' AS name", []);
      panelQueryId = queryId;
      const activeScene = await createWfsMapScene(admin, {
        label: 'WFS geometry only',
        editLabel: 'WFS geometry edit',
        withAttributeForm: false,
        properties: (cartographyId, field) => ({
          wfsAttributePolicy: {version: 2, featureType: field('address'),
            editableAttributes: [field('street'), field('portal')],
            hiddenAttributes: [], generatedAttributes: []},
          wfsFieldQueries: {version: 2, cartographyId, featureType: field('address'), bindings: [], panels: [{
            title: 'Geometry panel', trigger: {mode: 'manual'},
            left: {label: 'Left', queryTaskId: queryId, inputs: [], itemsPath: '', keyPath: 'id',
              columns: [{label: 'Name', path: 'name'}]},
            right: {label: 'Right', queryTaskId: queryId, inputs: [], itemsPath: '', keyPath: 'id',
              columns: [{label: 'Name', path: 'name'}]}
          }]}
        })
      });
      scene = activeScene;
      const token = await proxyToken(viewer);
      expect(token).toBeTruthy();
      const profile = await viewer.get(`/backend/api/config/client/profile/${APP_ID}/${TERRITORY_ID}`);
      expect(profile.ok(), await profile.text()).toBeTruthy();
      const profileTasks = (await profile.json()).tasks as Array<{
        id: string; 'ui-control'?: string; typeId?: number;
        wfsFieldQueries?: {panels?: unknown[]};
      }>;
      expect(profileTasks.some((task) => task['ui-control'] === 'sitna.WFSEdit' && task.typeId === 1),
        'geometry edit control must remain in the effective profile').toBe(true);
      expect(profileTasks.some((task) =>
        task['ui-control'] === 'sitmun.WFSEditAdvanced' && task.typeId === 1),
      'profile must not include the WFSEditAdvanced basic task').toBe(false);
      expect(profileTasks.find((task) => task.id === `task/${activeScene.editId}`)
        ?.wfsFieldQueries?.panels).toHaveLength(1);

      await loginAndOpenMap(page);
      await expandNodeByTitle(page, NON_RADIO_ROOT_FOLDER_TITLE);
      await expandNodeByTitle(page, CHECKBOX_LOAD_FOLDER_TITLE);
      await page.locator('#tc-slot-toc li').filter({hasText: /^WFS geometry only \d+$/})
        .locator('input.sitmun-lcat-leaf-load').check();
      const {editControl, selectTool} = await openWfsEditLayer(page, activeScene.cartographyName);
      await expect(selectTool).toHaveClass(/(?:^|\s)active(?:\s|$)/);
      await expect(editControl.locator('.tc-ctl-wfsedit-edit')).toBeVisible();
      await centerMap(page, [422500, 4608500], 12);
      const point = await mapPixel(page, [422500, 4608500]);
      await page.mouse.click(point.x, point.y);
      await expect(page.locator('.sitmun-map-feature-panel')).toHaveCount(0);
      await expect(page.locator('app-wfs-query-comparison')).toHaveCount(0);

      await page.mouse.move(point.x, point.y);
      await page.mouse.down();
      await page.mouse.move(point.x + 48, point.y + 32, {steps: 8});
      await page.mouse.up();
      const wfsSave = editControl.getByRole('button', {name: 'Sincronizar canvis', exact: true});
      await expect(wfsSave).toBeEnabled({timeout: 30_000});
      await expect.poll(() => page.evaluate(() => {
        const mapElement = document.querySelector('.tc-map');
        const map = (window as any).TC?.Map?.get(mapElement);
        const control = map?.controls?.find((item: any) => typeof item.getLayerEditData === 'function');
        const data = control?.getLayerEditData?.();
        return data?.modifiedFeaturesLayer?.features?.length ?? 0;
      }), {timeout: 30_000}).toBe(1);
      await expect(page.locator('.sitmun-map-feature-panel')).toHaveCount(0);
      await expect(page.locator('app-wfs-query-comparison')).toHaveCount(0);
    } finally {
      if (scene) await scene.dispose();
      if (panelQueryId) await admin.delete(`/api/tasks/${panelQueryId}`, {headers: ADMIN_HEADERS});
      await admin.dispose();
      await viewer.dispose();
    }
  });

  test('WFSEditAdvanced UI task does not grant server-side WFS write permission', async ({ playwright }) => {
    const admin = await playwright.request.newContext({baseURL: urls.backend});
    const viewer = await playwright.request.newContext({baseURL: urls.viewer});
    let scene: WfsMapScene | undefined;
    try {
      await loginAdmin(admin);
      scene = await createWfsMapScene(admin, {
        label: 'WFS UI without server permission',
        editLabel: 'WFS UI only edit',
        withAttributeForm: true,
        grantLayerPermission: false,
        properties: (cartographyId, field) => ({
          wfsAttributePolicy: {version: 2, featureType: field('address'),
            editableAttributes: [field('street'), field('portal')],
            hiddenAttributes: [], generatedAttributes: []},
          wfsFieldQueries: {version: 2, cartographyId, featureType: field('address'), bindings: []}
        })
      });
      const token = await proxyToken(viewer);
      const profile = await viewer.get(`/backend/api/config/client/profile/${APP_ID}/${TERRITORY_ID}`);
      expect(profile.ok(), await profile.text()).toBeTruthy();
      const profileTasks = (await profile.json()).tasks as Array<{ 'ui-control'?: string; typeId?: number }>;
      expect(profileTasks.some((task) =>
        task['ui-control'] === 'sitmun.WFSEditAdvanced' && task.typeId === 1)).toBe(true);

      const wfs = `/middleware/proxy/${APP_ID}/${TERRITORY_ID}/WFS/${scene.serviceId}/${scene.cartographyId}`;
      const write = await viewer.post(wfs, {
        headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/xml'},
        data: `<wfs:Transaction xmlns:wfs="http://www.opengis.net/wfs" xmlns:ogc="http://www.opengis.net/ogc" xmlns:a="urn:sitmun:e2e:addresses" version="1.1.0">
          <wfs:Update typeName="a:address">
            <wfs:Property><wfs:Name>a:street</wfs:Name><wfs:Value>forbidden</wfs:Value></wfs:Property>
            <wfs:Property><wfs:Name>a:portal</wfs:Name><wfs:Value>forbidden</wfs:Value></wfs:Property>
            <ogc:Filter><ogc:FeatureId fid="address.1"/></ogc:Filter>
          </wfs:Update>
        </wfs:Transaction>`
      });
      expect(write.status(), await write.text()).toBe(403);
    } finally {
      if (scene) await scene.dispose();
      await admin.dispose();
      await viewer.dispose();
    }
  });

  test('WFS read routes keep SQL types and reject undeclared API inputs', async ({ playwright }) => {
    const admin = await playwright.request.newContext({ baseURL: urls.backend });
    const viewer = await playwright.request.newContext({ baseURL: urls.viewer });
    try {
      await loginAdmin(admin);
      const token = await proxyToken(viewer);
      const headers = {Authorization: `Bearer ${token}`};
      const taskId = await createSqlTask(admin, 'SELECT ${street} AS street, ${district} AS district', [
        {name: 'street', dataType: 'string'}, {name: 'district', dataType: 'integer'}
      ]);
      const sqlRoute = `/middleware/proxy/${APP_ID}/${TERRITORY_ID}/WFS-SQL/${taskId}`;
      const response = await viewer.get(`${sqlRoute}?street=A%2BB&district=0`, {headers});
      expect(response.ok(), await response.text()).toBeTruthy();
      const [row] = await response.json() as Array<Record<string, unknown>>;
      expect(column(row, 'street')).toBe('A+B');
      expect(column(row, 'district')).toBe(0);
      expect((await viewer.get(`${sqlRoute}?street=A`, {headers})).status()).toBe(400);
      expect((await viewer.get(`${sqlRoute}?street=A&district=1&limit=1`, {headers})).status()).toBe(400);

      const apiTaskId = await createWfsReadApiTask(admin);
      const profile = await viewer.get(`/backend/api/config/client/profile/${APP_ID}/${TERRITORY_ID}`);
      expect(profile.ok(), await profile.text()).toBeTruthy();
      const profileTasks = (await profile.json()).tasks as Array<{id: string; wfsReadUrl?: string}>;
      const apiUrl = profileTasks.find((task) => task.id === `task/${apiTaskId}`)?.wfsReadUrl;
      expect(apiUrl).toBeTruthy();
      // Successful API path expansion is exercised by the linked-selector scenario above.
      expect((await viewer.get(apiUrl!, {headers, params: {street: 'C034', district: 'D02', unexpected: 'true'}})).status()).toBe(400);
      expect((await viewer.post(apiUrl!, {headers: {...headers, 'Content-Type': 'application/xml'}, data: '<request/>'})).status()).toBe(405);
    } finally {
      await admin.dispose();
      await viewer.dispose();
    }
  });

  test('an undeclared key is rejected', async ({ playwright }) => {
    const admin = await playwright.request.newContext({ baseURL: urls.backend });
    const viewer = await playwright.request.newContext({ baseURL: urls.viewer });
    try {
      await loginAdmin(admin);
      const taskId = await createSqlTask(admin, 'SELECT 1 AS n', []);
      const token = await proxyToken(viewer);
      const response = await viewer.get(proxyUrl(taskId, { id: '1 OR 1=1 --' }), {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(response.status()).toBe(400);
    } finally {
      await admin.dispose();
      await viewer.dispose();
    }
  });

  test('territory id, a quoted user, provided and optional values, and the row cap', async ({ playwright }) => {
    const admin = await playwright.request.newContext({ baseURL: urls.backend });
    const viewer = await playwright.request.newContext({ baseURL: urls.viewer });
    try {
      await loginAdmin(admin);
      const token = await proxyToken(viewer);
      const territory = await admin.get(`/api/territories/${TERRITORY_ID}`, {
        headers: { 'X-SITMUN-Client': 'admin' },
      });
      expect(territory.ok()).toBeTruthy();
      const code = String(((await territory.json()) as { code?: string }).code);

      const territoryTask = await createSqlTask(admin, 'SELECT #{TERR_ID} AS id', []);
      const territoryRows = await sql(viewer, token, territoryTask);
      expect(territoryRows, JSON.stringify(territoryRows)).toHaveLength(1);
      expect(String(column(territoryRows[0], 'id'))).toBe(String(TERRITORY_ID));

      const quoteUser = await createQuotedUser(admin);
      const quoteToken = await loginProxy(viewer, quoteUser.username, quoteUser.password);
      const nameTask = await createSqlTask(admin, 'SELECT #{USER_NAME} AS name', []);
      const nameRows = await sql(viewer, quoteToken, nameTask);
      expect(column(nameRows[0], 'name')).toBe(quoteUser.username);

      const matched = await createSqlTask(admin, `SELECT 1 AS hit WHERE '${code}' IN (#{MUN_INES})`, []);
      expect(await sql(viewer, token, matched)).toHaveLength(1);
      const unmatched = await createSqlTask(admin, "SELECT 1 AS hit WHERE '___none___' IN (#{MUN_INES})", []);
      expect(await sql(viewer, token, unmatched)).toEqual([]);

      const provided = await createSqlTask(admin, 'SELECT ${p} AS echo', [
        { name: 'p', label: 'Echo', dataType: 'string', provided: true, value: 'stored' },
      ]);
      const providedRows = await sql(viewer, token, provided, { p: 'other' });
      expect(column(providedRows[0], 'echo')).toBe('stored');

      const missing = await createSqlTask(admin, 'SELECT ${p} AS echo', [
        { name: 'p', label: 'Echo', dataType: 'string' },
      ]);
      const missingResponse = await viewer.get(proxyUrl(missing, {}), {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(missingResponse.status()).toBe(400);
      const optional = await createSqlTask(admin, 'SELECT ${p} AS echo', [
        { name: 'p', label: 'Echo', dataType: 'string', optional: true },
      ]);
      expect((await viewer.get(proxyUrl(optional, {}), { headers: { Authorization: `Bearer ${token}` } })).status()).toBe(200);

      const wide = await createSqlTask(admin, 'SELECT X AS id FROM SYSTEM_RANGE(1, 1001)', []);
      const wideResponse = await viewer.get(proxyUrl(wide, {}), {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(wideResponse.ok()).toBeTruthy();
      expect((await wideResponse.json()) as unknown[]).toHaveLength(1000);
      expect(wideResponse.headers()['x-sitmun-truncated']).toBe('true');

      const page = await viewer.get(proxyUrl(wide, { limit: '5', offset: '10' }), {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(((await page.json()) as unknown[]).length).toBeLessThanOrEqual(5);
      const negative = await viewer.get(proxyUrl(wide, { limit: '-1' }), {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(negative.status()).toBe(400);
    } finally {
      await admin.dispose();
      await viewer.dispose();
    }
  });
});

function resource(type: string, id: number): string {
  return `http://localhost/api/${type}/${id}`;
}

async function loginAdmin(admin: APIRequestContext): Promise<void> {
  const login = await admin.post('/api/authenticate/admin', {
    data: {username: 'admin', password: 'admin'},
  });
  expect(login.ok(), await login.text()).toBeTruthy();
}

async function createResource(admin: APIRequestContext, type: string, data: object): Promise<number> {
  const result = await admin.post(`/api/${type}`, {headers: ADMIN_HEADERS, data});
  expect(result.ok(), await result.text()).toBeTruthy();
  const id = Number(result.headers()['location']?.match(/\/(\d+)$/)?.[1]);
  expect(id).toBeTruthy();
  return id;
}

async function relation(admin: APIRequestContext, type: string, id: number, name: string, target: string) {
  const response = await admin.put(`/api/${type}/${id}/${name}`, {
    headers: {'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list'}, data: target
  });
  expect(response.ok(), await response.text()).toBeTruthy();
}

async function grantWfsLayer(admin: APIRequestContext, id: number) {
  const grants = await admin.get('/api/cartographies/10004/permissions', {headers: ADMIN_HEADERS});
  expect(grants.ok(), await grants.text()).toBeTruthy();
  const value = await grants.json() as {_embedded?: Record<string, {id?: number; _links?: {self?: {href?: string}}}[]>};
  const group = Object.values(value._embedded ?? {}).flat()[0];
  const groupId = group?.id ?? Number(group?._links?.self?.href?.match(/\/(\d+)$/)?.[1]);
  expect(groupId).toBeTruthy();
  const linked = await admin.post(`/api/cartography-groups/${groupId}/members`, {
    headers: {'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list'}, data: resource('cartographies', id)
  });
  expect(linked.ok(), await linked.text()).toBeTruthy();
  await createResource(admin, 'cartography-availabilities', {
    cartography: resource('cartographies', id), territory: resource('territories', TERRITORY_ID)
  });
}

async function configureActionFixture(admin: APIRequestContext, url: string, origin: number, streetField: string) {
  const connection = await createResource(admin, 'connections', {
    name: `WFS action PostgreSQL ${Date.now()}`, driver: 'org.postgresql.Driver', url,
    user: process.env.SITMUN_WFS_ACTION_POSTGRES_USER, password: process.env.SITMUN_WFS_ACTION_POSTGRES_PASSWORD
  });
  const street = {name: 'street', dataType: 'string'};
  const destination = await createSqlTask(admin,
    'SELECT street, reference AS ref FROM sitmun_wfs_action_e2e WHERE street = ${street}', [street], connection);
  const action = await createSqlTask(admin,
    'INSERT INTO sitmun_wfs_action_e2e (street, reference) VALUES (${street}, ${reference})',
    [street, {name: 'reference', dataType: 'string'}], connection, true);
  const left = {label: 'API', queryTaskId: origin, inputs: [{parameter: 'street', fromField: streetField},
    {parameter: 'district', fromField: streetField}], itemsPath: 'dades.portals', keyPath: 'codi',
    columns: [{label: 'Code', path: 'codi'}]};
  const right = {label: 'Database', queryTaskId: destination, inputs: [{parameter: 'street', fromField: streetField}],
    itemsPath: '', keyPath: 'ref', columns: [{label: 'Reference', path: 'ref'}]};
  return {destination, action, panel: {title: 'Addresses', left, right, actions: [{
    label: 'Import', taskId: action, source: 'left', maxItems: 5, parameters: {street: 'street', reference: 'codi'},
    reconciliation: right, checks: {street: 'street', ref: 'codi'}
  }]}};
}

async function createWfsReadApiTask(admin: APIRequestContext): Promise<number> {
  const created = await admin.post('/api/tasks', {headers: ADMIN_HEADERS, data: {
    name: `e2e-wfs-read-api-${Date.now()}`, properties: {
      scope: 'web-api-query', wfsReadOnly: true,
      command: `${urls.wmsStub}/field-query/streets/{street}/portals`,
      parameters: [{variable: 'street', type: 'template'}, {variable: 'district', type: 'query', required: true}]
    }
  }});
  expect(created.ok(), await created.text()).toBeTruthy();
  const body = await created.json() as { id?: number; _links?: { self?: { href?: string } } };
  const id = body.id ?? Number(body._links?.self?.href?.match(/\/tasks\/(\d+)/)?.[1]);
  expect(id).toBeTruthy();
  const type = await admin.put(`/api/tasks/${id}/type`, {
    headers: {'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list'},
    data: 'http://localhost/api/task-types/5',
  });
  expect(type.ok(), await type.text()).toBeTruthy();
  await grant(admin, id);
  return id;
}

async function sql(
  viewer: APIRequestContext,
  token: string,
  taskId: number,
  params: Record<string, string> = {},
): Promise<Array<Record<string, unknown>>> {
  const response = await viewer.get(proxyUrl(taskId, params), {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  return (await response.json()) as Array<Record<string, unknown>>;
}

function column(row: Record<string, unknown> | undefined, name: string): unknown {
  if (!row) {
    return undefined;
  }
  const key = Object.keys(row).find((candidate) => candidate.toLowerCase() === name);
  return key ? row[key] : undefined;
}

function proxyUrl(taskId: number, params: Record<string, string>): string {
  const query = new URLSearchParams(params).toString();
  return `/middleware/proxy/${APP_ID}/${TERRITORY_ID}/SQL/${taskId}${query ? `?${query}` : ''}`;
}

async function createSqlTask(
  admin: APIRequestContext,
  command: string,
  parameters: Array<Record<string, unknown>>,
  connectionId = 90,
  write = false,
): Promise<number> {
  const created = await admin.post('/api/tasks', {
    headers: ADMIN_HEADERS,
    data: {
      name: `e2e-sql-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      properties: {
        scope: 'sql-query',
        command,
        parameters,
        ...(write ? {wfsWriteEnabled: true} : {}),
      },
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const body = (await created.json()) as { id?: number; _links?: { self?: { href?: string } } };
  const id = body.id ?? Number(body._links?.self?.href?.match(/\/tasks\/(\d+)/)?.[1]);
  expect(id).toBeTruthy();
  const typePut = await admin.put(`/api/tasks/${id}/type`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list' },
    data: 'http://localhost/api/task-types/5',
  });
  expect(typePut.ok() || typePut.status() === 204, await typePut.text()).toBeTruthy();
  const connectionPut = await admin.put(`/api/tasks/${id}/connection`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list' },
    data: `http://localhost/api/connections/${connectionId}`,
  });
  expect(connectionPut.ok() || connectionPut.status() === 204, await connectionPut.text()).toBeTruthy();
  const properties = await admin.patch(`/api/tasks/${id}`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'application/merge-patch+json' },
    data: { properties: { scope: 'sql-query', command, parameters, ...(write ? {wfsWriteEnabled: true} : {}) } },
  });
  expect(properties.ok(), await properties.text()).toBeTruthy();
  await grant(admin, id);
  return id;
}

async function createMapGeoJsonApiTask(admin: APIRequestContext): Promise<number> {
  const created = await admin.post('/api/tasks', {headers: ADMIN_HEADERS, data: {
    name: `e2e-map-geojson-${Date.now()}`, properties: {
      scope: 'web-api-query', wfsReadOnly: true,
      command: `${urls.wmsStub}/field-query/map/streets`,
      parameters: []
    }
  }});
  expect(created.ok(), await created.text()).toBeTruthy();
  const body = await created.json() as {id?: number; _links?: {self?: {href?: string}}};
  const id = body.id ?? Number(body._links?.self?.href?.match(/\/tasks\/(\d+)/)?.[1]);
  expect(id).toBeTruthy();
  const type = await admin.put(`/api/tasks/${id}/type`, {
    headers: {'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list'},
    data: 'http://localhost/api/task-types/5'
  });
  expect(type.ok(), await type.text()).toBeTruthy();
  await grant(admin, id);
  return id;
}

async function grant(admin: APIRequestContext, taskId: number): Promise<void> {
  const availability = await admin.post('/api/task-availabilities', {
    headers: ADMIN_HEADERS,
    data: {
      task: `http://localhost/api/tasks/${taskId}`,
      territory: `http://localhost/api/territories/${TERRITORY_ID}`,
    },
  });
  expect([201, 409].includes(availability.status()), await availability.text()).toBeTruthy();
  const roles = await admin.put(`/api/tasks/${taskId}/roles`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list' },
    data: `http://localhost/api/roles/${ROLE_ID}`,
  });
  expect(roles.ok() || roles.status() === 204, await roles.text()).toBeTruthy();
}

async function createQuotedUser(admin: APIRequestContext): Promise<{ username: string; password: string }> {
  const username = `o'brien-${Date.now()}`;
  const password = 'E2e-viewer-pass-1';
  const created = await admin.post('/api/users', {
    headers: ADMIN_HEADERS,
    data: {
      username,
      password,
      administrator: false,
      blocked: false,
      firstName: "O'Brien",
      lastName: 'Viewer',
      email: `e2e-quote-${Date.now()}@example.com`,
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const body = (await created.json()) as { id?: number; _links?: { self?: { href?: string } } };
  const userId = body.id ?? Number(body._links?.self?.href?.match(/\/users\/(\d+)/)?.[1]);
  const origin = new URL(body._links?.self?.href ?? `http://localhost/api/users/${userId}`).origin;
  const config = await admin.post('/api/user-configurations', {
    headers: ADMIN_HEADERS,
    data: {
      user: `${origin}/api/users/${userId}`,
      territory: `${origin}/api/territories/${TERRITORY_ID}`,
      role: `${origin}/api/roles/${ROLE_ID}`,
      appliesToChildrenTerritories: false,
    },
  });
  expect(config.status(), await config.text()).toBe(201);
  return { username, password };
}

async function proxyToken(viewer: APIRequestContext): Promise<string> {
  const credentials = await readViewerCredentials();
  return loginProxy(viewer, credentials.username, credentials.password);
}

async function loginProxy(viewer: APIRequestContext, username: string, password: string): Promise<string> {
  const login = await viewer.post('/backend/api/authenticate', { data: { username, password } });
  expect(login.ok(), await login.text()).toBeTruthy();
  const proxy = await viewer.post('/backend/api/authenticate/proxy');
  expect(proxy.ok(), await proxy.text()).toBeTruthy();
  const body = (await proxy.json()) as { proxy_token?: string };
  expect(body.proxy_token).toBeTruthy();
  return body.proxy_token as string;
}

type WfsEditControls = {
  editControlTaskId: number;
  editControlUiId: number;
  attributeTaskId?: number;
  attributeUiId?: number;
  dispose(): Promise<void>;
};

async function createWfsEditControls(
  admin: APIRequestContext,
  withAttributeForm: boolean,
): Promise<WfsEditControls> {
  let editControlUiId: number | undefined;
  let editControlTaskId: number | undefined;
  let attributeUiId: number | undefined;
  let attributeTaskId: number | undefined;
  const dispose = async () => {
    const cleanup: Array<() => Promise<unknown>> = [];
    if (attributeTaskId) cleanup.push(() => admin.delete(`/api/tasks/${attributeTaskId}`, {headers: ADMIN_HEADERS}));
    if (attributeUiId) cleanup.push(() => admin.delete(`/api/task-uis/${attributeUiId}`, {headers: ADMIN_HEADERS}));
    if (editControlTaskId) cleanup.push(() => admin.delete(`/api/tasks/${editControlTaskId}`, {headers: ADMIN_HEADERS}));
    if (editControlUiId) cleanup.push(() => admin.delete(`/api/task-uis/${editControlUiId}`, {headers: ADMIN_HEADERS}));
    const failures: unknown[] = [];
    for (const operation of cleanup) {
      try {
        await operation();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) {
      throw new AggregateError(failures, 'Failed to clean up WFS edit control fixture');
    }
  };
  try {
    editControlUiId = await createResource(admin, 'task-uis', {name: 'sitna.WFSEdit'});
    editControlTaskId = await createResource(admin, 'tasks', {name: `Enable WFS edit ${Date.now()}`});
    await relation(admin, 'tasks', editControlTaskId, 'type', resource('task-types', 1));
    await relation(admin, 'tasks', editControlTaskId, 'ui', resource('task-uis', editControlUiId));
    await grant(admin, editControlTaskId);
    if (withAttributeForm) {
      attributeUiId = await createResource(admin, 'task-uis', {name: 'sitmun.WFSEditAdvanced'});
      attributeTaskId = await createResource(admin, 'tasks', {name: `Enable WFS attribute form ${Date.now()}`});
      await relation(admin, 'tasks', attributeTaskId, 'type', resource('task-types', 1));
      await relation(admin, 'tasks', attributeTaskId, 'ui', resource('task-uis', attributeUiId));
      await grant(admin, attributeTaskId);
    }
    return {
      editControlTaskId, editControlUiId, attributeTaskId, attributeUiId, dispose
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

type WfsMapScene = {
  serviceId: number;
  cartographyId: number;
  cartographyName: string;
  editId: number;
  nodeId: number;
  attributeTaskId?: number;
  dispose(): Promise<void>;
};

async function createWfsMapScene(
  admin: APIRequestContext,
  options: {
    label: string;
    editLabel: string;
    withAttributeForm: boolean;
    grantLayerPermission?: boolean;
    properties: (cartographyId: number, field: (name: string) => string) => Record<string, unknown>;
  },
): Promise<WfsMapScene> {
  let serviceId: number | undefined;
  let cartographyId: number | undefined;
  let editId: number | undefined;
  let nodeId: number | undefined;
  let editControls: WfsEditControls | undefined;
  let cartographyName = '';
  const dispose = async () => {
    const cleanup: Array<() => Promise<unknown>> = [];
    if (nodeId) {
      cleanup.push(() => admin.delete(`/api/tree-nodes/${nodeId}/cartography`, {headers: {'X-SITMUN-Client': 'admin'}}));
      cleanup.push(() => admin.delete(`/api/tree-nodes/${nodeId}`, {headers: ADMIN_HEADERS}));
    }
    if (editControls) cleanup.push(() => editControls!.dispose());
    if (editId) cleanup.push(() => admin.delete(`/api/tasks/${editId}`, {headers: ADMIN_HEADERS}));
    if (cartographyId) cleanup.push(() => admin.delete(`/api/cartographies/${cartographyId}`, {headers: ADMIN_HEADERS}));
    if (serviceId) cleanup.push(() => admin.delete(`/api/services/${serviceId}`, {headers: ADMIN_HEADERS}));
    const failures: unknown[] = [];
    for (const operation of cleanup) {
      try {
        await operation();
      } catch (error) {
        failures.push(error);
      }
    }
    if (failures.length) {
      throw new AggregateError(failures, 'Failed to clean up WFS map fixture');
    }
  };
  try {
    serviceId = await createResource(admin, 'services', {
      name: `${options.label} service ${Date.now()}`, type: 'WFS', blocked: false, isProxied: true,
      serviceURL: `${urls.wmsStub}/wfs-edit/map-${Date.now()}/wfs`
    });
    cartographyName = `${options.label} ${Date.now()}`;
    cartographyId = await createResource(admin, 'cartographies', {
      name: cartographyName, layers: ['a:address'], blocked: false,
      queryableFeatureAvailable: true, queryableFeatureEnabled: true, service: resource('services', serviceId)
    });
    if (options.grantLayerPermission !== false) await grantWfsLayer(admin, cartographyId);
    editId = await createResource(admin, 'tasks', {name: `${options.editLabel} ${Date.now()}`, properties: {scope: 'feat-edit'}});
    await relation(admin, 'tasks', editId, 'type', resource('task-types', 0));
    await relation(admin, 'tasks', editId, 'cartography', resource('cartographies', cartographyId));
    await grant(admin, editId);
    editControls = await createWfsEditControls(admin, options.withAttributeForm);
    const parent = await admin.get(`/api/tree-nodes/${CHECKBOX_LOAD_FOLDER_TREE_NODE_DB_ID}/tree`,
      {headers: {'X-SITMUN-Client': 'admin'}});
    expect(parent.ok(), await parent.text()).toBeTruthy();
    const treeId = Number((await parent.json()).id);
    const createdNode = await admin.post('/api/tree-nodes', {
      headers: ADMIN_HEADERS,
      data: {name: `${options.label} ${Date.now()}`, tree: resource('trees', treeId),
        parent: resource('tree-nodes', CHECKBOX_LOAD_FOLDER_TREE_NODE_DB_ID),
        cartography: resource('cartographies', cartographyId), queryableActive: true, visible: true, active: false, order: 91}
    });
    expect(createdNode.ok(), await createdNode.text()).toBeTruthy();
    nodeId = Number(createdNode.headers().location?.match(/\/(\d+)$/)?.[1]);
    expect(nodeId).toBeTruthy();
    const field = (name: string) => `{urn:sitmun:e2e:addresses}${name}`;
    const saved = await admin.patch(`/api/tasks/${editId}`, {
      headers: {...ADMIN_HEADERS, 'Content-Type': 'application/merge-patch+json'},
      data: {properties: options.properties(cartographyId, field)}
    });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    return {
      serviceId, cartographyId, cartographyName, editId, nodeId,
      attributeTaskId: editControls.attributeTaskId,
      dispose
    };
  } catch (error) {
    await dispose();
    throw error;
  }
}

async function openWfsEditLayer(page: Page, cartographyName: string) {
  const editControl = page.locator('#tc-slot-wfsedit');
  const toolsPanel = page.locator('.tc-left-panel');
  const toolsTab = page.locator('#tools-tab');
  await expect.poll(async () => {
    if (await toolsPanel.evaluate((element) => element.classList.contains('tc-collapsed-left'))) {
      await toolsTab.evaluate((tab: HTMLElement) => tab.click());
    }
    return toolsPanel.evaluate((element) => !element.classList.contains('tc-collapsed-left'));
  }).toBe(true);
  await editControl.getByRole('heading').first().click();
  const editLayerSelector = editControl.locator('select.tc-ctl-wfsedit-layer-sel');
  await expect(editLayerSelector).toBeVisible();
  await expect(editLayerSelector).toBeEnabled();
  await expect(editLayerSelector.getByRole('option', {name: cartographyName, exact: true})).toBeAttached();
  await editLayerSelector.selectOption({label: cartographyName});
  const selectTool = editControl.getByRole('button', {name: 'Seleccionar', exact: true});
  await expect(selectTool).toHaveClass(/(?:^|\s)active(?:\s|$)/, {timeout: 30_000});
  return {editControl, selectTool};
}

async function centerMap(page: Page, center: [number, number], zoom: number): Promise<void> {
  await page.evaluate(([coordinate, level]) => {
    const mapElement = document.querySelector('.tc-map');
    const view = (window as any).TC?.Map?.get(mapElement)?.wrap?.map?.getView?.();
    view?.setCenter(coordinate);
    view?.setZoom(level);
  }, [center, zoom] as const);
}

async function mapPixel(page: Page, coordinate: [number, number]): Promise<{x: number; y: number}> {
  return page.evaluate(([x, y]) => {
    const mapElement = document.querySelector('.tc-map');
    const map = (window as any).TC?.Map?.get(mapElement)?.wrap?.map;
    const pixel = map.getPixelFromCoordinate([x, y]);
    const rect = map.getViewport().getBoundingClientRect();
    return {x: rect.left + pixel[0], y: rect.top + pixel[1]};
  }, coordinate);
}
