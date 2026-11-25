import { defineConfig } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const baseURL = process.env.E2E_BASE_URL || '';
if (!baseURL) {
  throw new Error('E2E_BASE_URL is not set. Run the suite with e2e/run.sh, which starts a local test stack.');
}
// Hard stop: this suite creates, edits and deletes data. It must never run against production.
if (/ordercenteriq\.com/i.test(baseURL)) {
  throw new Error(`Refusing to run the e2e suite against production (${baseURL}).`);
}

const DEFAULT_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const chromePath = process.env.CHROME_PATH || (fs.existsSync(DEFAULT_CHROME) ? DEFAULT_CHROME : '');
const reportDir = process.env.E2E_REPORT_DIR || path.join(__dirname, 'test-results', 'report');

export default defineConfig({
  testDir: './tests',
  outputDir: path.join(reportDir, 'artifacts'),
  timeout: 90_000,
  expect: { timeout: 10_000 },
  // One browser, one worker: tests share one backend and keep memory use low
  workers: 1,
  fullyParallel: false,
  retries: 0,
  reporter: [
    ['list'],
    ['json', { outputFile: path.join(reportDir, 'results.json') }],
    ['html', { outputFolder: path.join(reportDir, 'html'), open: 'never' }],
  ],
  use: {
    baseURL,
    headless: true,
    viewport: { width: 1280, height: 860 },
    locale: 'en-US',
    timezoneId: 'Asia/Baghdad',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    ...(chromePath ? { launchOptions: { executablePath: chromePath } } : { channel: 'chrome' }),
  },
  projects: [{ name: 'chrome' }],
});
