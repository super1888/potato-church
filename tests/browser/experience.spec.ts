import {randomUUID} from 'node:crypto';
import {expect} from '@playwright/test';
import sharp from 'sharp';
import {fitsViewport,query,sendCode,test} from './support';

test('无 WebGL 时可以用键盘玩完四幕、保存图片并到达页脚', async ({page}) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this:HTMLCanvasElement,kind:string,...args:unknown[]) {
      return kind === 'webgl2' ? null : Reflect.apply(getContext,this,[kind,...args]);
    } as typeof getContext;
  });
  await page.setViewportSize({width:390,height:844});
  const apiCalls:string[] = [];
  page.on('request',request => {
    if (request.method() === 'POST' && request.url().includes('/api/v1/')) apiCalls.push(request.url());
  });
  await page.goto('/zh');
  await expect(page.locator('#universe .spud-poster')).toBeVisible();
  await expect(page.locator('canvas.spud-canvas')).toHaveCount(0);
  await page.getByRole('button',{name:/芽点 2/}).press('Enter');
  await expect(page.getByTestId('featured-card')).toContainText('饺子是捏出褶的土豆。');

  const asked = new Set<string>();
  const prompts = page.locator('.spud-questions button');
  for (let batch=0;batch<7;batch++) {
    for (const prompt of await prompts.all()) asked.add(await prompt.innerText());
    await prompts.first().press('Enter');
    await expect(page.locator('.spud-answer')).toContainText('AI 生成的预写台词');
    await page.getByRole('button',{name:/换三个问题/}).press('Space');
  }
  expect(asked.size).toBe(21);

  await page.getByRole('textbox',{name:'把什么变成土豆？'}).fill('月球公交车');
  await expect(page.locator('#play .spud-card-front')).toContainText('月球公交车');
  await page.getByRole('button',{name:/翻个面/}).press('Enter');
  await expect(page.locator('#play .spud-card-back')).toHaveAttribute('aria-hidden','false');
  const download = page.waitForEvent('download');
  await page.getByRole('button',{name:/保存图片/}).press('Enter');
  const image = await download;
  expect(image.suggestedFilename()).toBe('potato-theory.png');
  expect(await sharp(await image.path()).metadata()).toMatchObject({format:'png',width:1080,height:1350});
  await page.getByRole('button',{name:/我来接一句/}).press('Enter');
  await expect(page.locator('.spud-dialogue')).toContainText('那月牙呢？');
  await page.getByRole('button',{name:/掀开锅盖/}).press('Space');
  await expect(page.locator('#potato-recipe')).toContainText('Kopytka');
  await page.getByRole('slider',{name:'土豆阶位'}).press('End');
  await expect(page.locator('.spud-level')).toContainText('真理块茎');
  await expect(page.locator('#grow .spud-poster')).toHaveAttribute('src','/art/potato/grow-10.webp');
  await page.getByRole('link',{name:/算我一个/}).focus();
  await page.keyboard.press('Tab');
  await expect(page.locator('.spud-footer a').first()).toBeFocused();
  await fitsViewport(page);
  expect(apiCalls).toEqual([]);
});

test('登录首屏叫出已有昵称，发放欢迎称号并恢复原草稿', async ({page}) => {
  const email = 'sprout-' + randomUUID() + '@example.test';
  await query('with identity as (insert into auth.users(email) values ($1) returning id) '
    + 'insert into public.accounts(id,nickname) select id,$2 from identity',[email,'一只番茄土豆']);
  await page.goto('/zh');
  await page.getByRole('textbox',{name:'把什么变成土豆？'}).fill('新土豆朋友');
  await page.getByRole('link',{name:'带去发表'}).click();
  await expect(page.getByRole('textbox',{name:'对象',exact:true})).toHaveValue('新土豆朋友');
  await page.getByRole('textbox',{name:'共同点',exact:true}).fill('朋友和土豆都在发芽。');
  await page.getByRole('textbox',{name:'署名',exact:true}).fill('检测欢迎的土豆');
  await page.getByRole('button',{name:'登录后发表'}).click();
  const code = await sendCode(page,email);
  await page.getByRole('textbox',{name:'6 位验证码'}).fill(code);
  await page.getByRole('button',{name:'验证并继续'}).click();
  await expect(page.locator('.spud-welcome h1')).toContainText('一只番茄土豆');
  await expect(page.locator('.spud-welcome-title')).toContainText('新芽土豆');
  await expect(page.getByRole('textbox',{name:'对象',exact:true})).toHaveCount(0);
  await page.getByRole('link',{name:/去做第一张歪理卡/}).click();
  await expect(page.getByRole('textbox',{name:'对象',exact:true})).toHaveValue('新土豆朋友');
  await expect(page.getByRole('textbox',{name:'共同点',exact:true})).toHaveValue('朋友和土豆都在发芽。');
  await page.goto('/zh');
  await expect(page.locator('#join').getByRole('link',{name:/去创作/})).toHaveAttribute('href','/zh/compose');
});

test('作品与创作路由分别显示短转场，遮罩不拦截输入', async ({page}) => {
  await page.addInitScript(() => {
    const observed:unknown[] = [];
    (window as Window & {potatoVeils?:unknown[]}).potatoVeils = observed;
    const mutations = new MutationObserver(() => {
      const veils = Array.from(document.querySelectorAll<HTMLElement>('.spud-route-veil'));
      for (const veil of veils) {
        const style = getComputedStyle(veil);
        observed.push({theme:veil.dataset.theme, seconds:Number.parseFloat(style.animationDuration),
          pointer:style.pointerEvents,count:veils.length});
      }
    });
    mutations.observe(document,{childList:true,subtree:true});
  });
  const observed = () => page.evaluate(() => (window as Window & {potatoVeils?:unknown[]}).potatoVeils);
  await page.goto('/zh');
  await page.getByRole('link',{name:/去看作品/}).click();
  await expect(page).toHaveURL(/\/zh\/works\//);
  await expect.poll(observed).toContainEqual({theme:'roll',seconds:.46,pointer:'none',count:1});
  await page.locator('.museum-nav a[href="/zh/compose"]').click();
  await expect(page).toHaveURL(/\/zh\/compose$/);
  await expect.poll(observed).toContainEqual({theme:'mash',seconds:.43,pointer:'none',count:1});
  await expect(page.locator('.spud-route-veil')).toHaveCount(0);
  await expect(page.getByRole('textbox',{name:'对象',exact:true})).toBeEditable();
});
