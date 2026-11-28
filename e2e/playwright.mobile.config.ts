import { defineConfig, devices } from '@playwright/test';
import path from 'node:path';
import { urls } from './ports.mjs';

const repoRoot = path.resolve(__dirname, '..');

export default defineConfig({
  testDir: './mobile',
  outputDir: path.join(repoRoot, 'test-results'),
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  timeout: 180_000,
  expect: {
    timeout: 20_000,
  },
  reporter: process.env.CI
    ? [['line'], ['html', { open: 'never', outputFolder: path.join(repoRoot, 'playwright-report') }]]
    : [['list'], ['html', { open: 'never', outputFolder: path.join(repoRoot, 'playwright-report') }]],
  use: {
    baseURL: urls.gateway,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'pnpm run e2e:backend:mobile',
      cwd: repoRoot,
      url: `${urls.backend}/api/dashboard/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
    {
      command: 'pnpm run e2e:mbtiles',
      cwd: repoRoot,
      url: `${urls.mbtiles}/actuator/health`,
      timeout: 180_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
    {
      command: 'pnpm run e2e:proxy:mobile',
      cwd: repoRoot,
      url: `${urls.proxy}/actuator/health`,
      timeout: 120_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 10_000 },
    },
    {
      command: 'pnpm run e2e:wmts-stub',
      cwd: repoRoot,
      url: `${urls.wmtsStub}/health`,
      timeout: 30_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
    {
      command: 'pnpm run e2e:mobile:gateway',
      cwd: repoRoot,
      url: `${urls.gateway}/health`,
      timeout: 30_000,
      reuseExistingServer: false,
      gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
    },
  ],
  projects: [
    {
      name: 'mobile-setup',
      testMatch: /setup\/.*\.setup\.ts/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-api',
      testMatch: /.*\.spec\.ts/,
      dependencies: ['mobile-setup'],
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
