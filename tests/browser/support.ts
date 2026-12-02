import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {expect, test as base, type BrowserContext, type Page} from '@playwright/test';
import pg from 'pg';
import {requireLocalDatabase} from '../../src/server/db';

function localUrl(key: string) {
  const raw = process.env[key];
  if (!raw || new URL(raw).hostname !== '127.0.0.1' || process.env.POTATO_MODE !== 'local') {
    throw new Error('Run npm run test:browser against its isolated loopback environment.');
  }
  return raw;
}

export const origin = localUrl('APP_ORIGIN');
export const evidence = resolve('docs/03-development/evidence/s5');
mkdirSync(evidence, {recursive: true});

export const test = base.extend<{watchContext: (context: BrowserContext) => void}>({
  watchContext: [async ({context}, use) => {
    const errors: string[] = [];
    const watch = (target: BrowserContext) => {
      target.on('page', page => page.on('pageerror', error => errors.push(error.message)));
      for (const page of target.pages()) page.on('pageerror', error => errors.push(error.message));
      target.on('console', event => {
        if (event.type() === 'error') errors.push(event.text() + ' ' + event.location().url);
      });
    };
    watch(context);
    await use(watch);
    expect(errors, 'Normal browser journeys must finish without runtime or console errors').toEqual([]);
  }, {auto: true}],
});

export async function query(sql: string, values: unknown[] = []) {
  const client = new pg.Client({connectionString: requireLocalDatabase()});
  await client.connect();
  try {
    return await client.query(sql, values);
  } finally {
    await client.end();
  }
}

export async function fitsViewport(page: Page) {
  const widths = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    layout: Math.max(document.documentElement.scrollWidth, document.body.scrollWidth),
  }));
  expect(widths.viewport, 'Page uses the requested CSS viewport').toBe(page.viewportSize()!.width);
  expect(widths.layout, 'No horizontal scrolling').toBeLessThanOrEqual(widths.viewport);
}

export async function inboxCode(page: Page) {
  const [inbox] = await Promise.all([
    page.context().waitForEvent('page'),
    page.getByRole('link', {name: /本机测试收件箱|local test inbox/i}).click(),
  ]);
  try {
    const entry = inbox.getByTestId('otp-code');
    await expect(entry).toHaveText(/^\d{6}$/);
    return (await entry.innerText()).trim();
  } finally {
    await inbox.close();
  }
}

export async function sendCode(page: Page, email: string) {
  await page.getByRole('textbox', {name: '邮箱', exact: true}).fill(email);
  await page.getByRole('button', {name: '发送验证码', exact: true}).click();
  await expect(page.getByRole('textbox', {name: '6 位验证码'})).toBeVisible();
  return inboxCode(page);
}

export async function verifyCode(page: Page, code: string) {
  await page.getByRole('textbox', {name: '6 位验证码'}).fill(code);
  await page.getByRole('button', {name: '验证并继续'}).click();
  await expect(page).toHaveURL(/\/zh\/compose$/);
}
