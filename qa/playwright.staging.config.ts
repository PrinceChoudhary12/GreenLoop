import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

const address = process.env.QA_STAGING_BASE_URL;
if (!address || !process.env.QA_STAGING_ADMIN_EMAIL || !process.env.QA_STAGING_ADMIN_PASSWORD) {
  throw new Error('Set the approved staging HTTPS origin and synthetic administrator credentials.');
}

const origin = new URL(address);
if (origin.protocol !== 'https:' || origin.origin !== address || origin.hostname !== process.env.QA_STAGING_HOSTNAME) {
  throw new Error('The HTTPS staging origin must match the explicitly configured staging hostname.');
}

process.env.QA_LIVE_ADMIN_EMAIL = process.env.QA_STAGING_ADMIN_EMAIL;
process.env.QA_LIVE_ADMIN_PASSWORD = process.env.QA_STAGING_ADMIN_PASSWORD;

export default defineConfig({
  testDir: './playwright-live',
  outputDir: join(tmpdir(), `greenloop-qa-staging-${process.pid}`),
  timeout: 60_000,
  workers: 1,
  reporter: 'list',
  use: { baseURL: origin.origin, browserName: 'chromium', headless: true },
});
