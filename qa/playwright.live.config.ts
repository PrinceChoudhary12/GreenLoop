import os from 'node:os';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

const baseURL = process.env.QA_LIVE_BASE_URL;
if (!baseURL || !/^http:\/\/127\.0\.0\.1:\d+$/.test(baseURL)) {
  throw new Error('QA_LIVE_BASE_URL must identify a disposable loopback deployment.');
}

export default defineConfig({
  testDir: './playwright-live',
  outputDir: path.join(os.tmpdir(), `greenloop-qa-live-${process.pid}`),
  timeout: 60_000,
  reporter: 'list',
  use: { baseURL, browserName: 'chromium', headless: true },
});
