import {existsSync} from 'node:fs';
import {defineConfig} from '@playwright/test';

// The runner supplies a fresh loopback application and a disposable PostgreSQL cluster.
const localChrome = existsSync('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');
export default defineConfig({
  testDir: './tests/browser',
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: {timeout: 10_000},
  reporter: 'list',
  use: {
    baseURL: process.env.APP_ORIGIN,
    browserName: 'chromium',
    channel: process.env.PLAYWRIGHT_CHANNEL || (localChrome ? 'chrome' : undefined),
    viewport: {width: 1280, height: 800},
    serviceWorkers: 'block',
    launchOptions: {ignoreDefaultArgs: ['--disable-back-forward-cache']},
  },
});
