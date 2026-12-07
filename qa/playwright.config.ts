import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from '@playwright/test';

const qaDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(qaDirectory, '..');

export default defineConfig({
  testDir: path.join(qaDirectory, 'playwright'),
  testMatch: '**/*.spec.ts',
  outputDir: path.join(
    process.env.QA_TEMP_DIR ?? path.join(os.tmpdir(), `greenloop-playwright-${process.pid}`),
    'playwright-results',
  ),
  timeout: 20_000,
  expect: { timeout: 5_000 },
  fullyParallel: false,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:4173',
    browserName: 'chromium',
    headless: true,
  },
  webServer: {
    command: 'npm --prefix frontend run dev -- --host 127.0.0.1 --port 4173 --strictPort',
    cwd: repositoryRoot,
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      VITE_API_BASE_URL: '',
    },
  },
});
