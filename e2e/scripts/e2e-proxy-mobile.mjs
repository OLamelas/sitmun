#!/usr/bin/env node
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  attachChildLifecycle,
  fail,
  isWindows,
  spawnDetached,
  waitForHttpOk,
} from './e2e-process.mjs';
import { ports, urls } from '../ports.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const stackRoot = resolve(__dirname, '../..');
const proxyRoot = join(stackRoot, 'sitmun-proxy');
const prefix = 'e2e-proxy-mobile';
const gradlew = join(stackRoot, isWindows ? 'gradlew.bat' : 'gradlew');
const BACKEND_HEALTH_URL = `${urls.backend}/api/dashboard/health`;
const BACKEND_WAIT_MS = 180_000;

if (!existsSync(proxyRoot) || !existsSync(gradlew)) {
  fail(prefix, `Proxy module or Gradle wrapper missing at ${proxyRoot}`);
}

await waitForHttpOk(BACKEND_HEALTH_URL, BACKEND_WAIT_MS, prefix);

console.error(`[e2e-proxy-mobile] Starting proxy middleware on ${urls.proxy}...`);

const child = spawnDetached(
  gradlew,
  [
    ':sitmun-proxy:bootRun',
    '--no-daemon',
    `--args=--server.port=${ports.proxy} --sitmun.backend.config.url=${urls.backend}/api/config/proxy --sitmun.mbtiles.url=${urls.mbtiles}/mbtiles`,
  ],
  {
    cwd: stackRoot,
    env: {
      ...process.env,
      SITMUN_BACKEND_CONFIG_URL: `${urls.backend}/api/config/proxy`,
      SITMUN_BACKEND_CONFIG_SECRET: 'test-only-insecure-middleware-secret',
      SITMUN_MBTILES_URL: `${urls.mbtiles}/mbtiles`,
      SITMUN_MBTILES_JOB_HANDLE_SECRET: 'test-only-insecure-job-handle-secret-32b',
    },
  },
);

attachChildLifecycle(child, { prefix });
