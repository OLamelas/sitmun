import path from 'node:path';
import { urls } from '../ports.mjs';

export const MOBILE_FIXTURE_FILE = path.join(process.cwd(), 'e2e', '.auth', 'mobile.json');
export const EDITION_APP_ID = 10001;
export const EDITION_TERRITORY_ID = 10001;
export const EDITION_ROLE_ID = 10001;
export const TOURISTIC_APP_ID = 10006;
export const WMTS_SERVICE_ID = 10001;
export const WMTS_LAYER_ID = 10001;
export const WMTS_UPSTREAM_URL = `${urls.wmtsStub}/wmts`;

export const GATEWAY = urls.gateway;
export const BACKEND = `${GATEWAY}/backend`;
export const MIDDLEWARE = `${GATEWAY}/middleware`;

export function uniqueEditionUsername(): string {
  return `e2e-edition-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

export function generateEditionPassword(): string {
  return `E2e!${Date.now().toString(36)}A1`;
}

export type MobileFixture = {
  username: string;
  password: string;
  expiryUsername: string;
  expiryPassword: string;
  appId: number;
  territoryId: number;
  serviceId: number;
  layerId: number;
};
