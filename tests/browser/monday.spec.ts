import {writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {expect} from '@playwright/test';
import {fitsViewport, origin, test} from './support';

test('亲手翻面后才出现台词，连续按键不会重启镜头', async ({page}) => {
  await page.goto('/zh/monday');
  const stage = page.getByRole('main');
  const potato = page.getByRole('button', {name: '把土豆翻过来'});
  const caption = page.getByRole('status');
  const cutFace = page.locator('img[src="/art/monday/turned-plate.webp"]');
  await expect(caption).toBeEmpty();
  await expect(cutFace).toHaveCSS('opacity', '0');

  await page.keyboard.press('Tab');
  await expect(potato).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(stage).toHaveAttribute('data-monday-moment', 'turning');
  const animations = await stage.evaluate(element => {
    const running = element.getAnimations({subtree: true});
    for (const animation of running) {
      animation.pause();
      animation.currentTime = 810;
    }
    return running.length;
  });
  expect(animations).toBeGreaterThan(0);
  await expect(cutFace).toHaveCSS('opacity', '1');
  await expect(caption).toBeEmpty();
  await expect(potato).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Space');
  await expect(stage).toHaveAttribute('data-monday-moment', 'turning');

  await stage.evaluate(element => {
    for (const animation of element.getAnimations({subtree: true})) animation.play();
  });
  await expect(caption).toContainText('土豆之神说：就叫它星期一吧。');
  await expect(page.getByRole('button', {name: '重来一次'})).toBeFocused();
  await page.keyboard.press('Space');
  await expect(potato).toBeFocused();
  await expect(caption).toBeEmpty();
  await expect(cutFace).toHaveCSS('opacity', '0');

  await potato.click();
  await expect(stage).toHaveAttribute('data-monday-moment', 'turning');
  await page.emulateMedia({reducedMotion: 'reduce'});
  await expect(caption).toContainText('就叫它星期一吧。');
  await expect(cutFace).toHaveCSS('opacity', '1');
});

test.describe('390 px 触屏静态版本', () => {
  test.use({
    viewport: {width: 390, height: 844},
    reducedMotion: 'reduce',
    isMobile: true,
    hasTouch: true,
  });

  test('无 WebGL 也能用触屏和键盘看到完整的揭晓', async ({page}) => {
    await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...args: unknown[]) {
        return kind.startsWith('webgl') ? null : Reflect.apply(getContext, this, [kind, ...args]);
      } as typeof getContext;
    });
    await page.goto('/en/monday');
    await fitsViewport(page);
    await page.getByRole('button', {name: 'Turn the potato over'}).tap();
    await expect(page.getByRole('status')).toContainText('Let us call it Monday.');
    await expect(page.locator('img[src="/art/monday/turned-plate.webp"]')).toHaveCSS('opacity', '1');
    await expect(page.locator('canvas')).toHaveCount(0);
    expect(await page.getByRole('main').evaluate(element => element.getAnimations({subtree: true}).length)).toBe(0);

    await page.getByRole('button', {name: 'Start over'}).press('Space');
    await expect(page.getByRole('status')).toBeEmpty();
    await page.getByRole('button', {name: 'Turn the potato over'}).press('Enter');
    await expect(page.getByRole('status')).toContainText('Let us call it Monday.');
    await fitsViewport(page);
  });
});

test('油画场景中英文首屏压缩 JS 维持 150,000 B 门槛', async ({browser, watchContext}) => {
  const limit = 150_000;
  const measurements = [];
  for (const locale of ['zh', 'en']) {
    const context = await browser.newContext({baseURL: origin, viewport: {width: 1280, height: 800}});
    watchContext(context);
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled', {cacheDisabled: true});
      const response = await page.goto('/' + locale + '/monday', {waitUntil: 'networkidle'});
      expect(response?.status()).toBe(200);
      const timing = await page.evaluate(() => ({
        files: performance.getEntriesByType('resource').map(entry => entry as PerformanceResourceTiming)
          .map(entry => ({path: new URL(entry.name).pathname, bytes: entry.encodedBodySize})),
        inline: [...document.scripts].filter(script => !script.src).map(script => script.text),
        requested3d: performance.getEntriesByName('potato-scene-request').length,
      }));
      const scripts = timing.files.filter(file => file.path.endsWith('.js'));
      const images = timing.files.filter(file => file.path.startsWith('/art/monday/'));
      expect(scripts.length).toBeGreaterThan(0);
      expect(scripts.every(script => script.bytes > 0)).toBe(true);
      expect(timing.requested3d).toBe(0);
      const inlineGzipBytes = gzipSync(timing.inline.join('\n')).byteLength;
      const totalBytes = scripts.reduce((bytes, script) => bytes + script.bytes, inlineGzipBytes);
      expect(totalBytes).toBeLessThanOrEqual(limit);
      measurements.push({locale, totalBytes, inlineGzipBytes, scripts, images});
    } finally {
      await context.close();
    }
  }
  writeFileSync(test.info().outputPath('monday-route-js.json'), JSON.stringify({
    browser: browser.version(), limit, viewport: '1280x800',
    method: 'Cold Chromium visits to the local production build. Actual compressed JS and gzip-estimated inline JS.',
    measurements,
  }, null, 2) + '\n');
});
