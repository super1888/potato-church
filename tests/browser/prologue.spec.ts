import {writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {expect} from '@playwright/test';
import {fitsViewport, origin, test} from './support';

test.use({launchOptions:{args:['--enable-unsafe-swiftshader'],ignoreDefaultArgs:['--disable-back-forward-cache']}});

test('芽的位置随立体星球转动，悬停时停稳并展开无框歪理', async ({page}) => {
  await page.goto('/zh?preview=prologue');
  await expect(page.locator('[data-prologue]')).toHaveAttribute('data-prologue-motion','moving');
  const sprout = page.getByRole('button',{name:/芽点 1/});
  const position = () => sprout.evaluate(button => [
    Number.parseFloat(button.style.getPropertyValue('--pin-x')),
    Number.parseFloat(button.style.getPropertyValue('--pin-y')),
  ]);
  const before = await position();
  await page.mouse.move(35,150);
  await expect.poll(async () => {
    const after = await position();
    return Math.hypot(after[0] - before[0],after[1] - before[1]);
  }).toBeGreaterThan(.25);

  await sprout.hover({force:true});
  await expect(sprout).toHaveAttribute('data-prologue-engaged','true');
  const whisper = sprout.locator('.prologue-whisper');
  await expect(whisper).toBeVisible();
  await expect(whisper).toHaveCSS('opacity','1');
  await expect(sprout.locator('.prologue-spark,.spud-sprout-dot')).toHaveCount(0);
  await expect(sprout.locator('.prologue-still-bud')).toHaveCSS('opacity','0');
  const held = await position();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  expect(await position()).toEqual(held);

  await sprout.click();
  const reading = page.getByTestId('featured-card');
  await expect(reading).toBeFocused();
  await expect(reading).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
  await expect(whisper).toBeHidden();
  await reading.press('Escape');
  await expect(reading).toBeHidden();
  await expect(sprout).toBeFocused();
});

test('一张舞台跟随滚动穿云落地，可回看、点芽和提问', async ({page}) => {
  await page.goto('/zh?preview=prologue');
  const stage = page.locator('[data-prologue]');
  await expect(stage).toHaveAttribute('data-prologue-motion','moving');
  await expect(stage).toHaveAttribute('data-prologue-shot','orbit');
  const canvas = stage.locator('canvas');
  await expect(canvas).toHaveCount(1);
  await canvas.evaluate(element => element.dataset.testSurface = 'original');

  const sprout = page.getByRole('button',{name:/芽点 2/});
  await sprout.press('Enter');
  const theory = page.getByTestId('featured-card');
  await expect(theory).toContainText('饺子是捏出褶的土豆。');
  await expect(theory.getByRole('link',{name:'去看作品'})).toHaveAttribute('href',/^\/zh\/works\//);
  await theory.press('Escape');
  await expect(theory).toBeHidden();
  await expect(sprout).toBeFocused();
  expect(new URL(page.url()).searchParams.get('preview')).toBe('prologue');

  const track = page.locator('[data-prologue-track]');
  async function seek(progress: number, shot: string) {
    await track.evaluate((element,p) => window.scrollTo(0,(element.clientHeight - innerHeight) * p),progress);
    await expect(stage).toHaveAttribute('data-prologue-shot',shot);
    await expect(canvas).toHaveAttribute('data-test-surface','original');
  }
  await seek(.23,'descent');
  await seek(.45,'clouds');
  await expect.poll(() => page.locator('[data-prologue-view]').evaluate(view => view.getBoundingClientRect().top)).toBe(0);
  await seek(.68,'ground');
  await seek(.93,'arrival');
  await page.getByRole('button',{name:'我老板是不是土豆？'}).press('Enter');
  await expect(page.getByRole('status')).toContainText('高淀粉品种');
  await expect(page.getByRole('status')).toContainText('AI 生成的预写台词');
  await page.getByRole('button',{name:'换三个问题'}).press('Space');
  await expect(page.getByRole('button',{name:'可以给闹钟放个假吗？'})).toBeVisible();
  await expect(page.getByRole('status')).toBeEmpty();

  await seek(.46,'clouds');
  await seek(.94,'arrival');
  await page.mouse.wheel(0,1500);
  await expect.poll(() => page.evaluate(() => scrollY >= document.documentElement.scrollHeight - innerHeight - 2)).toBe(true);
  await expect(page.getByRole('link',{name:/回到太空/})).toBeInViewport();
  await fitsViewport(page);
});

for (const fallback of ['减少动态效果','无 WebGL'] as const) {
  test(fallback + '时，390 px 保留按顺序可达的歪理和提问', async ({page}) => {
    await page.setViewportSize({width:390,height:844});
    if (fallback === '减少动态效果') await page.emulateMedia({reducedMotion:'reduce'});
    else await page.addInitScript(() => {
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...args: unknown[]) {
        return kind.startsWith('webgl') ? null : Reflect.apply(getContext,this,[kind,...args]);
      } as typeof getContext;
    });
    await page.goto('/zh?preview=prologue',{waitUntil:'networkidle'});
    await expect(page.locator('[data-prologue]')).toHaveAttribute('data-prologue-motion','static');
    await expect(page.locator('canvas')).toHaveCount(0);
    const sprouts = page.locator('[data-prologue-sprout]');
    await expect(page.locator('.prologue-spark,.spud-sprout-dot')).toHaveCount(0);
    await expect(page.locator('.prologue-still-bud')).toHaveCount(await sprouts.count());
    await expect.poll(() => page.locator('.prologue-still-bud').evaluateAll(images =>
      images.every(image => image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0))).toBe(true);
    const eye = await sprouts.first().getAttribute('value');
    await page.goto('/zh?preview=prologue&eye=' + eye);
    const opened = page.getByTestId('featured-card');
    await expect(opened).toBeVisible();
    await expect(opened).toHaveCSS('background-color','rgba(0, 0, 0, 0)');
    await expect(opened).toHaveCSS('border-top-width','0px');
    await page.getByRole('button',{name:'合上歪理卡'}).press('Enter');
    await page.getByRole('link',{name:'跳到地面提问'}).press('Enter');
    await page.keyboard.press('Tab');
    const first = page.getByRole('button',{name:'星期一为什么是土豆？'});
    await expect(first).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByRole('status')).toContainText('先下锅');
    expect(await page.evaluate(() => performance.getEntriesByName('prologue-scene-request').length)).toBe(0);
    await fitsViewport(page);
  });
}

test('序幕首帧和 Three.js 分开加载，中英文首屏压缩 JS 维持 150,000 B 上限', async ({browser,watchContext}) => {
  const measurements = [];
  for (const locale of ['zh','en']) {
    const context = await browser.newContext({baseURL:origin,viewport:{width:1280,height:800}});
    watchContext(context);
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.setCacheDisabled',{cacheDisabled:true});
      const response = await page.goto('/' + locale + '?preview=prologue');
      expect(response?.status()).toBe(200);
      await expect(page.locator('[data-prologue]')).toHaveAttribute('data-prologue-motion','moving');
      await page.waitForLoadState('networkidle');
      const resources = await page.evaluate(() => ({
        scripts:performance.getEntriesByType('resource')
          .map(entry => entry as PerformanceResourceTiming)
          .filter(entry => new URL(entry.name).pathname.endsWith('.js'))
          .map(entry => ({path:new URL(entry.name).pathname,bytes:entry.encodedBodySize,start:entry.startTime})),
        required:[...document.querySelectorAll<HTMLScriptElement>('script[src]:not([nomodule])')]
          .map(script => new URL(script.src).pathname),
        inline:[...document.scripts].filter(script => !script.src).map(script => script.text),
        firstPaint:performance.getEntriesByName('first-contentful-paint')[0].startTime,
        sceneRequest:performance.getEntriesByName('prologue-scene-request')[0].startTime,
        sceneReady:performance.getEntriesByName('prologue-scene-ready')[0].startTime,
      }));
      expect(resources.scripts.every(script => script.bytes > 0)).toBe(true);
      expect(resources.sceneRequest).toBeGreaterThan(resources.firstPaint);
      expect(resources.sceneReady).toBeGreaterThan(resources.sceneRequest);
      const lazy = resources.scripts.filter(script => script.start >= resources.sceneRequest && !resources.required.includes(script.path));
      expect(lazy.length).toBeGreaterThan(0);
      const inlineGzipBytes = gzipSync(resources.inline.join('\n')).byteLength;
      const totalBytes = resources.scripts.filter(script => !lazy.includes(script))
        .reduce((bytes,script) => bytes + script.bytes,inlineGzipBytes);
      expect(totalBytes).toBeLessThanOrEqual(150_000);
      measurements.push({
        locale,totalBytes,inlineGzipBytes,lazyBytes:lazy.reduce((sum,script) => sum + script.bytes,0),
        firstPaint:resources.firstPaint,sceneRequest:resources.sceneRequest,sceneReady:resources.sceneReady,
        scripts:resources.scripts,lazyPaths:lazy.map(script => script.path),
      });
    } finally {
      await context.close();
    }
  }
  writeFileSync(test.info().outputPath('prologue-route-js.json'),JSON.stringify({
    browser:browser.version(),viewport:'1280x800',limit:150000,
    method:'Cold Chromium visits to the production build. External compressed scripts and gzip-estimated inline scripts.',
    measurements,
  },null,2)+'\n');
});
