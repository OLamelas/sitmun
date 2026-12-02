import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { urls } from './ports.mjs';

const repoRoot = path.resolve(__dirname, '..');

/**
 * First-run wizard on its own H2 database. It binds the same admin and backend
 * ports as the other suites in this checkout (e2e/ports.mjs).
 */
export default defineConfig({
  testDir: '.',
  outputDir: path.join(repoRoot, 'test-results'),
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 120_000,
  expect: {
    timeout: 20_000,
  },
  reporter: process.env.CI
    ? [['line'], ['html', { open: 'never', outputFolder: path.join(repoRoot, 'playwright-report') }]]
    : [['list'], ['html', { open: 'never', outputFolder: path.join(repoRoot, 'playwright-report') }]],
  use: {
    baseURL: urls.admin,
    locale: 'es-ES',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'pnpm run e2e:backend',
      cwd: repoRoot,
      env: { ...process.env, SITMUN_E2E_FIRST_RUN: '1' },
      url: `${urls.backend}/api/dashboard/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
    {
      command: 'pnpm run e2e:admin',
      cwd: repoRoot,
      url: urls.admin,
      timeout: 120_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
  ],
  projects: [
    {
      name: 'first-run',
      testMatch: /admin\/first-run\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], locale: 'es-ES' },
    },
  ],
});
