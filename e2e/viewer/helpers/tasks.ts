import { expect, type APIRequestContext } from '@playwright/test';

import { ROLE_ID, TERRITORY_ID } from '../fixtures';

export const ADMIN_HEADERS = {
  'X-SITMUN-Client': 'admin',
  'Content-Type': 'application/json',
};

/** Disposable SQL task (type 5) on H2 connection 90, granted to the viewer role and territory. */
export async function createSqlTask(
  admin: APIRequestContext,
  command: string,
  parameters: Array<Record<string, unknown>>,
): Promise<number> {
  const created = await admin.post('/backend/api/tasks', {
    headers: ADMIN_HEADERS,
    data: {
      name: `e2e-sql-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      properties: {
        scope: 'sql-query',
        command,
        parameters,
      },
    },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const body = (await created.json()) as { id?: number; _links?: { self?: { href?: string } } };
  const id = body.id ?? Number(body._links?.self?.href?.match(/\/tasks\/(\d+)/)?.[1]);
  expect(id).toBeTruthy();
  const typePut = await admin.put(`/backend/api/tasks/${id}/type`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list' },
    data: 'http://localhost/api/task-types/5',
  });
  expect(typePut.ok() || typePut.status() === 204, await typePut.text()).toBeTruthy();
  const connectionPut = await admin.put(`/backend/api/tasks/${id}/connection`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list' },
    data: 'http://localhost/api/connections/90',
  });
  expect(connectionPut.ok() || connectionPut.status() === 204, await connectionPut.text()).toBeTruthy();
  const properties = await admin.patch(`/backend/api/tasks/${id}`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'application/merge-patch+json' },
    data: { properties: { scope: 'sql-query', command, parameters } },
  });
  expect(properties.ok(), await properties.text()).toBeTruthy();
  await grant(admin, id);
  return id;
}

export async function grant(admin: APIRequestContext, taskId: number): Promise<void> {
  const availability = await admin.post('/backend/api/task-availabilities', {
    headers: ADMIN_HEADERS,
    data: {
      task: `http://localhost/api/tasks/${taskId}`,
      territory: `http://localhost/api/territories/${TERRITORY_ID}`,
    },
  });
  expect([201, 409].includes(availability.status()), await availability.text()).toBeTruthy();
  const roles = await admin.put(`/backend/api/tasks/${taskId}/roles`, {
    headers: { 'X-SITMUN-Client': 'admin', 'Content-Type': 'text/uri-list' },
    data: `http://localhost/api/roles/${ROLE_ID}`,
  });
  expect(roles.ok() || roles.status() === 204, await roles.text()).toBeTruthy();
}

export async function loginAdmin(admin: APIRequestContext): Promise<void> {
  const login = await admin.post('/backend/api/authenticate/admin', {
    data: { username: 'admin', password: 'admin' },
  });
  expect(login.ok(), await login.text()).toBeTruthy();
}
