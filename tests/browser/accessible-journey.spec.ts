import {randomUUID} from 'node:crypto';
import {expect, type Locator, type Page} from '@playwright/test';
import {fitsViewport, test} from './support';

async function tabTo(page: Page, control: Locator) {
  await expect(control).toBeVisible();
  // Follow the document's keyboard order. A programmatic focus() would hide tab traps.
  for (let i = 0; i < 45; i++) {
    if (await control.evaluate(element => element === element.ownerDocument.activeElement)) return;
    await page.keyboard.press('Tab');
  }
  await expect(control).toBeFocused();
}

for (const device of ['1280px 纯键盘', '320px 触屏减弱动效'] as const) {
  test.describe(device, () => {
    const keyboardOnly = device === '1280px 纯键盘';
    test.use({
      viewport: keyboardOnly ? {width: 1280, height: 800} : {width:320, height:720},
      hasTouch: !keyboardOnly, isMobile: !keyboardOnly,
      reducedMotion: keyboardOnly ? 'no-preference' : 'reduce',
    });
    test('从草稿、站内 OTP 到主动授权、公开阅读与撤回', async ({page, request}) => {
      async function activate(control: Locator, key = 'Enter') {
        if (keyboardOnly) {
          await tabTo(page, control);
          await page.keyboard.press(key);
        } else await control.tap();
      }
      async function write(control: Locator, text: string) {
        if (keyboardOnly) {
          await tabTo(page, control);
          await page.keyboard.insertText(text);
        } else await control.fill(text);
      }
      const credit = '键盘与小屏试写员';
      await page.goto('/zh');
      if (!keyboardOnly) {
        await expect(page.locator('#universe .spud-poster')).toBeVisible();
        await expect(page.locator('canvas')).toHaveCount(0);
      }
      await fitsViewport(page);
      await activate(page.getByRole('link', {name:'带去发表'}));
      await write(page.getByRole('textbox', {name:'对象',exact:true}), '土豆饺子');
      await write(page.getByRole('textbox', {name:'共同点',exact:true}), '它们都在锅里翻身。');
      await write(page.getByRole('textbox', {name:'结论',exact:true}), '锅里翻身的饺子也是土豆。');
      await write(page.getByRole('textbox', {name:'署名',exact:true}), credit);
      await fitsViewport(page);
      await activate(page.getByRole('button', {name:'登录后发表'}));
      await write(page.getByRole('textbox', {name:'邮箱',exact:true}), 'viewport-' + randomUUID().slice(0,8) + '@example.test');
      await fitsViewport(page);
      await activate(page.getByRole('button', {name:'发送验证码',exact:true}));
      const inboxLink = page.getByRole('link', {name:/本机测试收件箱/});
      const [mail] = await Promise.all([page.context().waitForEvent('page'),activate(inboxLink)]);
      const codeField = mail.getByTestId('otp-code');
      await expect(codeField).toHaveText(/^\d{6}$/);
      const code = await codeField.innerText();
      await mail.close();
      await write(page.getByRole('textbox', {name:'6 位验证码'}), code);
      await activate(page.getByRole('button', {name:'验证并继续'}));
      await expect(page).toHaveURL(/\/zh\/compose$/);
      await expect(page.getByText('新芽土豆',{exact:true})).toBeVisible();
      await activate(page.getByRole('link',{name:/去做第一张歪理卡/}));
      await expect(page.getByRole('textbox', {name:'署名',exact:true})).toHaveValue(credit);
      const consent = page.getByRole('checkbox');
      await expect(consent).not.toBeChecked();
      await activate(consent,'Space');
      await expect(consent).toBeChecked();
      await activate(page.getByRole('button', {name:'确认发表'}));
      await expect(page).toHaveURL(/\/zh\/works\/[0-9a-f-]{36}$/);
      const workId = new URL(page.url()).pathname.split('/').at(-1)!;
      await expect(page.getByRole('heading', {level:1})).toHaveText('锅里翻身的饺子也是土豆。');
      await fitsViewport(page);
      await activate(page.getByRole('button', {name:'撤回公开展示'}));
      await activate(page.getByRole('button', {name:'确认撤回'}));
      await expect(page).toHaveURL(/\/zh\?withdrawn=1$/);
      expect((await request.get('/api/v1/works/' + workId)).status()).toBe(404);
    });
  });
}
