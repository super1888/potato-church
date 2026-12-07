import {readFileSync, readdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
import {expect, type BrowserContext, type Page} from '@playwright/test';
import {fitsViewport, origin, query, test} from './support';

test.use({launchOptions:{args:['--enable-unsafe-swiftshader'],ignoreDefaultArgs:['--disable-back-forward-cache']}});

async function measureRoute(context: BrowserContext, page: Page, locale: 'zh' | 'en') {
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', {cacheDisabled: true});
  const scripts = new Map<string, string>();
  page.on('response', response => {
    if (new URL(response.url()).pathname.endsWith('.js')) {
      scripts.set(new URL(response.url()).pathname, response.headers()['content-encoding'] || 'identity');
    }
  });
  const navigation = await page.goto('/' + locale);
  expect(navigation?.status()).toBe(200);
  await expect(page.locator('#universe [data-rendered="true"]')).toBeAttached();
  await page.waitForLoadState('networkidle');
  const timing = await page.evaluate(() => ({
    files: performance.getEntriesByType('resource').map(entry => entry as PerformanceResourceTiming)
      .filter(entry => new URL(entry.name).pathname.endsWith('.js'))
      .map(entry => ({path: new URL(entry.name).pathname, encodedBytes: entry.encodedBodySize, started:entry.startTime})),
    required: Array.from(document.querySelectorAll<HTMLScriptElement>('script[src]:not([nomodule])'))
      .map(script => new URL(script.src).pathname),
    inline: Array.from(document.scripts).filter(script => !script.src).map(script => script.text),
    sceneRequested: performance.getEntriesByName('potato-scene-request')[0].startTime,
    sceneReady: performance.getEntriesByName('potato-scene-ready')[0].startTime,
    firstContentfulPaint: performance.getEntriesByName('first-contentful-paint')[0].startTime,
  }));
  expect(timing.files.length).toBeGreaterThan(0);
  expect(timing.files.every(file => file.encodedBytes > 0)).toBe(true);
  expect([...new Set(timing.files.map(file => file.path))].sort()).toEqual([...scripts.keys()].sort());
  expect(timing.sceneRequested).toBeGreaterThan(timing.firstContentfulPaint);
  expect(timing.sceneReady).toBeGreaterThan(timing.sceneRequested);
  const sceneFiles = timing.files.filter(file => file.started >= timing.sceneRequested && !timing.required.includes(file.path));
  expect(sceneFiles.length).toBeGreaterThan(0);
  const initialFiles = timing.files.filter(file => !sceneFiles.includes(file));
  const externalBytes = initialFiles.reduce((sum, file) => sum + file.encodedBytes, 0);
  const sceneGzipBytes = sceneFiles.reduce((sum,file) => sum + file.encodedBytes,0);
  const inlineGzipBytes = gzipSync(timing.inline.join('\n')).byteLength;
  return {
    locale, externalBytes, inlineGzipBytes, inlineRawBytes: Buffer.byteLength(timing.inline.join('\n')),
    totalBytes: externalBytes + inlineGzipBytes, sceneGzipBytes,
    firstContentfulPaint:timing.firstContentfulPaint, sceneRequested:timing.sceneRequested, sceneReady:timing.sceneReady,
    sceneFiles:sceneFiles.map(file => file.path),
    files: timing.files.map(file => ({...file, encoding: scripts.get(file.path)})),
  };
}

test('首屏冷加载 · 桌面和两种语言的实际传输预算', async ({browser, watchContext}) => {
  const measurements = [];
  for (const locale of ['zh', 'en'] as const) {
    const context = await browser.newContext({baseURL: origin, viewport: {width: 1280, height: 800}});
    watchContext(context);
    try {
      const page = await context.newPage();
      measurements.push(await measureRoute(context, page, locale));
      await expect(page.getByTestId('featured-card')).toContainText(locale === 'zh' ? '月球是一颗土豆。' : 'The Moon is a potato.');
      await expect(page.locator('canvas.spud-canvas')).toHaveCount(1);
      await fitsViewport(page);
      if (locale === 'zh') await page.screenshot({path: test.info().outputPath('atlas-desktop-1280.png')});
    } finally { await context.close(); }
  }
  const migrations = (await query('select name from public.local_migrations order by name')).rows
    .map(row => String(row.name));
  expect(migrations).toEqual(readdirSync('supabase/migrations').filter(name => name.endsWith('.sql')).sort());
  const chunkDir='.next/static/chunks';
  const clientScripts=readdirSync(chunkDir,{recursive:true,encoding:'utf8'}).filter(name=>name.endsWith('.js'));
  expect(clientScripts.length).toBeGreaterThan(0);
  for(const script of clientScripts) {
    expect(readFileSync(join(chunkDir,script),'utf8'),script).not.toMatch(/dangerouslyAllowBrowser|OPENAI_API_KEY|offline-protocol-stub|fontkit|@img\/sharp|ticket-render|Museum(?:Text|Title|Symbols)|photo-worker|SUPABASE_STORAGE_SERVICE_KEY/);
  }
  const mediaTrace=JSON.parse(readFileSync('.next/server/app/api/v1/media/route.js.nft.json','utf8')) as {files:string[]};
  expect(mediaTrace.files.some(path=>path.replaceAll('\\','/').endsWith('/photo-worker.cjs'))).toBe(true);
  expect(mediaTrace.files.some(path=>path.replaceAll('\\','/').includes('/node_modules/sharp/'))).toBe(true);
  for (const route of ['og/[id]', 'exports']) {
    const trace = JSON.parse(readFileSync('.next/server/app/api/v1/'+route+'/route.js.nft.json','utf8')) as {files:string[]};
    for (const asset of ['MuseumText.otf','MuseumTitle.ttf','MuseumSymbols.ttf','potato-armillary.svg']) {
      expect(trace.files.some(path=>path.replaceAll('\\','/').endsWith('/'+asset)),route+' packages '+asset).toBe(true);
    }
  }
  const report = {
    clientScriptsCheckedForSdk:clientScripts.length,
    buildId: readFileSync('.next/BUILD_ID', 'utf8').trim(), browser: browser.version(),
    viewport: '1280×800 CSS px', limitBytes: 150000, postgresMigrations: migrations,
    method: 'Production next start on loopback. Fresh Chromium context per locale with CDP network cache disabled. Resource Timing records all external .js through network idle. Required initial scripts and any script fetched before the post-paint Three.js import count toward the initial cap. Later non-document scripts are reported separately only after confirming first paint precedes the Three.js request. Inline hydration is estimated using Node gzip.',
    measurements,
  };
  writeFileSync(test.info().outputPath('first-route-js.json'), JSON.stringify(report, null, 2) + '\n');
  for (const item of measurements) expect(item.totalBytes, item.locale + ' compressed initial JS').toBeLessThanOrEqual(150000);
});

test('键盘选芽点、打开作品并返回原来的芽点', async ({page}) => {
  await page.goto('/zh');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', {name: '跳至主要内容'})).toBeFocused();
  const dumpling = page.getByRole('button', {name: /芽点 2/});
  for (let i = 0; i < 16 && !await dumpling.evaluate(element => element === document.activeElement); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(dumpling).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('featured-card')).toContainText('饺子是捏出褶的土豆。');
  await expect(page.getByTestId('featured-card')).toBeFocused();
  await page.getByRole('link', {name: /去看作品/}).click();
  await expect(page.getByRole('heading', {level: 1})).toHaveText('饺子是捏出褶的土豆。');
  await page.goBack();
  await expect(dumpling).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('featured-card')).toContainText('饺子是捏出褶的土豆。');
});

test('桌面 Tab 依次经过导航、芽点、作品与下幕入口', async ({page}) => {
  await page.goto('/zh');
  const eyes = page.locator('[data-sprout]');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', {name:'跳至主要内容'})).toBeFocused();
  for (const link of await page.locator('.spud-header a, .spud-copy--hero a').all()) {
    await page.keyboard.press('Tab');
    await expect(link).toBeFocused();
  }
  for (const eye of await eyes.all()) {
    await page.keyboard.press('Tab');
    await expect(eye).toBeFocused();
  }
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', {name:/去看作品/})).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('.spud-scroll')).toBeFocused();
});

test.describe('移动触屏与减弱动效', () => {
  test.use({isMobile: true, hasTouch: true, reducedMotion: 'reduce'});
  test('手机 320 与 390 CSS px，减弱动效仍可读、可选', async ({page}) => {
    for (const width of [320,390]) {
      await page.setViewportSize({width, height: width === 320 ? 720 : 844});
      await page.goto('/en');
      await expect(page.locator('#universe .spud-poster')).toBeVisible();
      await expect(page.locator('canvas')).toHaveCount(0);
      await fitsViewport(page);
      if (width === 320) await page.screenshot({path: test.info().outputPath('atlas-mobile-320.png'), fullPage: true});
      const eye = page.getByRole('button', {name: /Sprout 3/});
      await eye.press('Space');
      await expect(page.getByTestId('featured-card')).toContainText('Monday is an undercooked potato.');
      await fitsViewport(page);
    }
  });
});

test('关闭 JavaScript 仍能选择芽眼并阅读服务端返回的精选', async ({browser, watchContext}) => {
  const context = await browser.newContext({baseURL: origin, javaScriptEnabled: false});
  watchContext(context);
  try {
    const page = await context.newPage();
    await page.goto('/zh');
    await expect(page.getByTestId('featured-card')).toContainText('月球是一颗土豆。');
    const eye = page.getByRole('button', {name: /芽点 2/});
    await eye.press('Enter');
    await expect(page).toHaveURL(/\/zh\?eye=/);
    await expect(page.getByTestId('featured-card')).toContainText('饺子是捏出褶的土豆。');
    await expect(eye).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('link', {name: /去看作品/}).click();
    await expect(page.getByRole('heading', {level: 1})).toHaveText('饺子是捏出褶的土豆。');
  } finally { await context.close(); }
});
