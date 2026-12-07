import {writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {expect} from '@playwright/test';
import {fitsViewport,test} from './support';

const names = ['薯条仔','泥泥','土豆之神','小不点','红薯卧底','薯片姐','老芽'];

test('七个角色同时在场，有各自的待机动作和键盘反馈', async ({page}) => {
  await page.goto('/zh/characters');
  const stage = page.getByRole('group',{name:'七位角色'});
  const actors = stage.getByRole('button');
  await expect(actors).toHaveText(names);
  const idle = await actors.evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect();
    const idle = node.getAnimations({subtree:true}).filter(animation => animation instanceof CSSAnimation);
    return {animations:idle.map(animation => (animation as CSSAnimation).animationName),top:box.top,bottom:box.bottom};
  }));
  expect(idle.every(actor => actor.top >= 0 && actor.bottom <= 800 && actor.animations.length > 0)).toBe(true);
  expect(new Set(idle.map(actor => actor.animations.join(','))).size).toBe(7);

  const god = stage.getByRole('button',{name:'土豆之神',exact:true});
  await page.mouse.move(120,365);
  await expect.poll(() => god.evaluate(node => Number.parseFloat(node.style.getPropertyValue('--look-x')))).toBeLessThan(0);
  await page.mouse.move(1145,365);
  await expect.poll(() => god.evaluate(node => Number.parseFloat(node.style.getPropertyValue('--look-x')))).toBeGreaterThan(0);

  const pause = page.getByRole('button',{name:'暂停待机动作'});
  await pause.press('Enter');
  await expect(page.getByRole('button',{name:'继续待机动作'})).toHaveAttribute('aria-pressed','true');
  await expect.poll(() => actors.evaluateAll(nodes => nodes.every(node =>
    node.getAnimations({subtree:true}).every(animation => animation.playState === 'paused')))).toBe(true);
  await page.getByRole('button',{name:'继续待机动作'}).press('Space');
  const quotes = new Set<string>();
  for (const actor of await actors.all()) {
    await actor.press('Enter');
    await expect(actor).toBeFocused();
    await expect(actor).toHaveAttribute('data-speaking','true');
    const quote = page.locator('.cast-quote');
    await expect(quote).toBeVisible();
    quotes.add(await quote.innerText());
  }
  expect(quotes.size).toBe(7);
  const chip = stage.getByRole('button',{name:'薯片姐',exact:true});
  const poses = new Set<string>();
  for (let count=0;count<4;count++) {
    await chip.press('Space');
    poses.add((await chip.getAttribute('data-pose')) ?? '');
  }
  expect([...poses].sort()).toEqual(['happy','nervous','smug','surprised']);
  await fitsViewport(page);
});

test('静态角色可在减少动态、禁用 WebGL 后继续发言，两张设定图可打开', async ({page,request}) => {
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(() => {
    const nativeContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this:HTMLCanvasElement,kind:string,...args:unknown[]) {
      return kind.startsWith('webgl') ? null : Reflect.apply(nativeContext,this,[kind,...args]);
    } as typeof nativeContext;
  });
  await page.goto('/zh/characters');
  const actors = page.getByRole('group',{name:'七位角色'}).getByRole('button');
  await expect(actors).toHaveText(names);
  const actor = actors.last();
  await actor.press('Space');
  await expect(actor).toHaveAttribute('data-speaking','true');
  await expect(page.getByRole('status')).toContainText('《芽经》里写过。');
  expect(await actors.evaluateAll(nodes => nodes.flatMap(node => node.getAnimations({subtree:true})).length)).toBe(0);
  await expect(page.locator('canvas')).toHaveCount(0);
  await fitsViewport(page);

  for (const name of ['角色设定图','剪影对比']) {
    const link = page.getByRole('link',{name});
    const response = await request.get((await link.getAttribute('href'))!);
    expect(response.ok()).toBe(true);
    expect(response.headers()['content-type']).toMatch(/^image\/png/);
  }
});

test('角色预览的中英文初始压缩 JS 维持原限值', async ({browser,watchContext}) => {
  const measurements = [];
  for (const locale of ['zh','en']) {
    const context = await browser.newContext({baseURL:process.env.APP_ORIGIN,viewport:{width:1280,height:800}});
    watchContext(context);
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
      const reply = await page.goto('/' + locale + '/characters',{waitUntil:'networkidle'});
      expect(reply?.status()).toBe(200);
      await expect(page.locator('[data-performer]')).toHaveCount(7);
      const resources = await page.evaluate(() => ({
        scripts:performance.getEntriesByType('resource').map(entry => entry as PerformanceResourceTiming)
          .filter(entry => new URL(entry.name).pathname.endsWith('.js'))
          .map(entry => ({path:new URL(entry.name).pathname,bytes:entry.encodedBodySize})),
        inline:[...document.scripts].filter(script => !script.src).map(script => script.textContent ?? ''),
        requested3d:performance.getEntriesByName('potato-scene-request').length,
      }));
      expect(resources.scripts.length).toBeGreaterThan(0);
      expect(resources.scripts.every(script => script.bytes > 0)).toBe(true);
      expect(resources.requested3d).toBe(0);
      const inlineGzipBytes = gzipSync(resources.inline.join('\n')).byteLength;
      const totalBytes = resources.scripts.reduce((sum,script) => sum + script.bytes,inlineGzipBytes);
      expect(totalBytes).toBeLessThanOrEqual(150000);
      measurements.push({locale,totalBytes,inlineGzipBytes,scripts:resources.scripts});
    } finally {
      await context.close();
    }
  }
  writeFileSync(test.info().outputPath('character-route-js.json'),JSON.stringify({
    browser:browser.version(),limit:150000,viewport:'1280x800',
    method:'Cold Chromium visits to each preview route on the local production build. Actual compressed JS and gzip-estimated inline JS.',
    measurements,
  },null,2)+'\n');
});
