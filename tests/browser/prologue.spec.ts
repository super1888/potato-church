import {writeFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {expect} from '@playwright/test';
import sharp from 'sharp';
import {fitsViewport, origin, test} from './support';

test.use({launchOptions:{args:['--enable-unsafe-swiftshader'],ignoreDefaultArgs:['--disable-back-forward-cache']}});

test('原画里的芽随镜头移动，悬停后能展开无框歪理', async ({page}) => {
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
  await expect(sprout.locator('.prologue-spark,.spud-sprout-dot,.prologue-still-bud')).toHaveCount(0);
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

  const ground = page.locator('#ground');
  const answer = ground.getByRole('status');
  async function seek(progress: number, shot: string) {
    await ground.evaluate((element:HTMLElement,p) => window.scrollTo({
      top:(element.offsetTop + element.offsetHeight - innerHeight) * p,behavior:'instant',
    }),progress);
    await expect(stage).toHaveAttribute('data-prologue-shot',shot);
    await expect(canvas).toHaveAttribute('data-test-surface','original');
  }
  await seek(.23,'descent');
  await seek(.45,'clouds');
  await expect.poll(() => page.locator('[data-prologue-view]').evaluate(view => view.getBoundingClientRect().top)).toBe(0);
  await seek(.68,'ground');
  await seek(.93,'arrival');
  await page.getByRole('button',{name:'我老板是不是土豆？'}).press('Enter');
  await expect(answer).toContainText('高淀粉品种');
  await expect(answer).toContainText('AI 生成的预写台词');
  await page.getByRole('button',{name:'换三个问题'}).press('Space');
  await expect(page.getByRole('button',{name:'可以给闹钟放个假吗？'})).toBeVisible();
  await expect(answer).toBeEmpty();

  await seek(.46,'clouds');
  await seek(.94,'arrival');
  for (let index = 0; index < 6; index++) await page.mouse.wheel(0,1500);
  await expect.poll(() => page.evaluate(() => scrollY >= document.documentElement.scrollHeight - innerHeight - 2)).toBe(true);
  await expect(page.getByRole('link',{name:/回到太空/})).toBeInViewport();
  await fitsViewport(page);
});

test('同一张卡片接入接话、厨房、成长和回到太空，访客可存图', async ({page}) => {
  await page.goto('/zh?preview=prologue');
  const stage = page.locator('[data-prologue]');
  await expect(stage).toHaveAttribute('data-prologue-motion','moving');
  const ground = page.locator('#ground');
  await ground.evaluate((element:HTMLElement) => window.scrollTo({
    top:element.offsetTop + element.offsetHeight - innerHeight,behavior:'instant',
  }));
  await expect(stage).toHaveAttribute('data-prologue-shot','arrival');
  await ground.getByRole('link',{name:/接住卡片/}).click();
  const editor = page.locator('[data-stage-editor]');
  const subject = page.getByRole('textbox',{name:'把什么变成土豆？'});
  await expect(editor).toHaveCSS('opacity','1');
  await expect(subject).toBeInViewport();
  await subject.fill('会议纪要');
  await expect(editor).toContainText('所以，它也是土豆。');
  await page.getByRole('button',{name:'翻个面'}).click();
  await expect(editor.locator('[data-back]')).toHaveAttribute('data-back','true');
  const pending = page.waitForEvent('download');
  await page.getByRole('button',{name:'保存图片'}).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe('potato-theory.png');
  expect(await sharp(await download.path()).metadata()).toMatchObject({format:'png',width:1080,height:1350});
  await page.getByRole('button',{name:'翻回正面'}).click();
  await expect(subject).toHaveValue('会议纪要');

  await page.getByRole('link',{name:/给薯条仔看看/}).click();
  const reply = page.locator('[data-stage-reply]');
  await expect(reply).toHaveCSS('opacity','1');
  await expect(reply.getByRole('status')).toContainText('会议纪要');
  await expect(page.locator('[data-stage-paper]')).toContainText('会议纪要');
  await page.getByRole('button',{name:'接一句'}).click();
  await expect(reply.getByRole('status')).toContainText('发芽了吗');

  await page.getByRole('link',{name:/哪儿扑通一声/}).click();
  const kitchen = page.locator('[data-stage-kitchen]');
  await expect(kitchen).toHaveCSS('opacity','1');
  await page.getByRole('button',{name:'掀开锅盖'}).click();
  await expect(kitchen).toContainText('波兰土豆团子');
  await expect(page.locator('[data-prologue-view] [data-stage-pot]')).toHaveAttribute('data-open','true');

  await page.getByRole('link',{name:/小不点在干嘛/}).click();
  const growth = page.locator('[data-stage-growth]');
  await expect(growth).toHaveCSS('opacity','1');
  const slider = growth.getByRole('slider',{name:'土豆阶位'});
  const ranks = new Set<string|null>([await slider.getAttribute('aria-valuetext')]);
  for (let level = 2; level <= 10; level++) {
    await slider.press('ArrowRight');
    await expect(stage.locator('[data-prologue-view] [data-stage-pip]')).toHaveAttribute('data-level',String(level));
    ranks.add(await slider.getAttribute('aria-valuetext'));
  }
  expect(ranks.size).toBe(10);
  await expect(slider).toHaveAttribute('aria-valuetext','真理块茎');
  await page.getByRole('link',{name:/他们围过来了/}).click();
  await expect(stage).toHaveAttribute('data-prologue-shot','return');
  await expect(stage.locator('[data-prologue-view] [data-stage-seed]')).toHaveCSS('opacity','1');
  const invitation = page.getByRole('link',{name:/算我一个/});
  await expect(invitation).toHaveAttribute('href','/zh/login');
  await invitation.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link',{name:/回到太空/})).toBeFocused();
  await page.getByRole('link',{name:'带去发表'}).press('Enter');
  await expect(page.getByRole('textbox',{name:'对象',exact:true})).toHaveValue('会议纪要');
});

for (const fallback of ['减少动态效果','无 WebGL'] as const) {
  test(fallback + '时，390 px 保留按顺序可达的现场互动', async ({page}) => {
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
    await expect(page.locator('#orbit img[fetchpriority="high"]')).toHaveAttribute('src','/art/prologue/orbit.webp');
    await expect.poll(() => sprouts.first().evaluate(button => button.style.getPropertyValue('--pin-still-x'))).not.toBe('');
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
    await expect(page.locator('#ground').getByRole('status')).toContainText('先下锅');
    for (let step = 0; step < 4; step++) await page.keyboard.press('Tab');
    await expect(page.getByRole('link',{name:/接住卡片/})).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    const subject = page.getByRole('textbox',{name:'把什么变成土豆？'});
    await expect(subject).toBeFocused();
    await page.keyboard.type('keyboard potato');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await expect(page.getByRole('button',{name:'翻回正面'})).toBeFocused();
    await page.getByRole('link',{name:/给薯条仔看看/}).press('Enter');
    await expect(page.locator('[data-stage-reply]').getByRole('status')).toContainText('keyboard potato');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button',{name:'接一句'})).toBeFocused();
    await page.keyboard.press('Space');
    await page.getByRole('link',{name:/哪儿扑通一声/}).press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button',{name:'掀开锅盖'})).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.locator('#stage-recipe')).toBeVisible();
    await page.getByRole('link',{name:/小不点在干嘛/}).press('Enter');
    await page.keyboard.press('Tab');
    const slider = page.getByRole('slider',{name:'土豆阶位'});
    await expect(slider).toBeFocused();
    await page.keyboard.press('End');
    await expect(slider).toHaveAttribute('aria-valuetext','真理块茎');
    await page.getByRole('link',{name:/他们围过来了/}).press('Enter');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link',{name:/算我一个/})).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link',{name:/回到太空/})).toBeFocused();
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
