import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {expect,type Page} from '@playwright/test';
import {evidence,fitsViewport,origin,sendCode,test,verifyCode} from './support';

async function openDetails(page:Page,label:string) {
  // Use the summary itself so its accessible activation also works on a touch viewport.
  await page.locator('summary').filter({hasText:label}).click();
}
async function grantDisplay(page:Page,language:'zh'|'en',index:number) {
  const english=language==='en';
  const input=page.getByRole('checkbox',{name:english?'Site display':'站内展示',exact:true}).nth(index);
  await expect(input).not.toBeChecked();
  await input.check();
  await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:english?'Confirm':'确认变更',exact:true}).click()]);
  await expect(input).toBeChecked();
}

test('two authors arrange selected lines, grant only their own uses and read the surviving reply after withdrawal',async({page,browser,watchContext,request})=>{
  await page.goto('/zh/login');
  await verifyCode(page,await sendCode(page,randomUUID()+'@example.test'));
  const source=await page.request.post('/api/v1/works',{headers:{origin,'Idempotency-Key':randomUUID()},data:{
    locale:'zh',subject:'各家怎么叫土豆',reason:'都在土里长大',conclusion:'我家叫洋芋。',credit:'河谷来客',displayConsent:true,
  }});
  expect(source.status()).toBe(201);
  const work=(await source.json()).data;
  const path='/zh/works/'+work.id;
  const friend=await browser.newContext({baseURL:origin,viewport:{width:320,height:720},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  watchContext(friend);
  try {
    const b=await friend.newPage();
    await b.goto(path);
    await b.getByRole('link',{name:'登录后接话'}).click();
    const code=await sendCode(b,randomUUID()+'@example.test');
    await b.getByRole('textbox',{name:'6 位验证码'}).fill(code);
    await b.getByRole('button',{name:'验证并继续'}).click();
    await expect(b).toHaveURL(origin+path);
    const replies:string[]=[];
    for(const line of ['我家灶前叫它山药蛋。','My lunch-hour potato is ready.']){
      await openDetails(b,'接话、评论与转发');
      const panel=b.locator('details[open]').filter({has:b.locator('select[name="kind"]')});
      await panel.getByLabel('我的话').fill(line);
      await panel.getByLabel('我的署名').fill('窑边食客');
      if(!replies.length) {
        await panel.getByLabel('互动方式').selectOption('challenge');
        await panel.getByRole('button',{name:'发表我的话'}).click();
        await expect(panel.getByLabel('具体理由或反例')).toBeFocused();
        const transmitted:string[]=[];
        b.on('request',req=>{if(req.method()==='POST'&&req.url().endsWith('/reactions')) transmitted.push(req.url());});
        await panel.getByLabel('具体理由或反例').fill('   ');
        await panel.getByRole('checkbox').check();
        await panel.getByRole('button',{name:'发表我的话'}).click();
        await expect(panel.getByLabel('具体理由或反例')).toBeFocused();
        await expect(panel.getByRole('alert')).toHaveText('请补充具体关系、理由或反例。');
        expect(transmitted).toEqual([]);
        await panel.getByLabel('互动方式').selectOption('reply');
      } else await panel.getByLabel('本句语言').selectOption('en');
      await panel.getByLabel('与原句的具体关系').fill('换一个村口也有自己的土豆名字。');
      await panel.getByRole('checkbox').check();
      await fitsViewport(b);
      await panel.getByRole('button',{name:'发表我的话'}).click();
      await expect(b.getByRole('heading',{level:1})).toHaveText(line);
      replies.push(b.url());
      await expect(b.getByRole('link',{name:'查看所引版本'})).toHaveAttribute('href',path+'?version='+work.originalVersionId);
      await b.goto(path);
    }
    await page.goto(path);
    await expect(page.getByText('我家灶前叫它山药蛋。',{exact:true}).first()).toBeVisible();
    await expect(page.getByText('My lunch-hour potato is ready.',{exact:true}).first()).toBeVisible();
    const select=page.getByRole('group',{name:'选择本次合璧的接话'});
    await select.getByRole('checkbox').nth(0).focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await expect(page.getByRole('button',{name:'试排双人卡'})).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/zh\/duos\//);
    const preview=new URL(page.url()).pathname;
    const before=await request.get('/api/v1/use-objects/'+preview.split('/').pop());
    expect(before.status()).toBe(404);
    const privatePage=await request.get(preview);
    expect(privatePage.status()).toBe(404);
    expect(await privatePage.text()).not.toContain('河谷来客');
    await expect(page.getByRole('link',{name:'另一位作者的登录授权入口'})).toHaveAttribute('href','/zh/login?returnTo='+encodeURIComponent(preview));
    await expect(page.getByText('待授本站展示许可',{exact:true})).toHaveCount(3);
    await grantDisplay(page,'zh',0);
    await b.goto(preview.replace('/zh/','/en/'));
    await fitsViewport(b);
    await expect(b.getByRole('checkbox',{name:'Site display',exact:true})).toHaveCount(2);
    await grantDisplay(b,'en',0);
    await b.setViewportSize({width:390,height:844});
    await grantDisplay(b,'en',1);
    await fitsViewport(b);
    await b.screenshot({path:join(evidence,'duo-permissions-390.png'),fullPage:true});
    const uses=b.getByRole('heading',{name:'Permissions for this card'}).locator('..');
    await expect(uses).toContainText('Card exportNot granted');
    await expect(uses).toContainText('Submit to Potato God AINot granted');
    await page.reload();
    const selection=page.getByRole('group',{name:'选择本次公开的语句'});
    await selection.getByRole('checkbox').nth(0).check();
    await selection.getByRole('checkbox').nth(2).check();
    await selection.getByRole('button',{name:'公开选中语句'}).click();
    await expect(page).toHaveURL(/\/zh\/works\//);
    const publicPath=new URL(page.url()).pathname;
    const anonymous=await request.get(publicPath);
    expect(anonymous.status()).toBe(200);
    const html=await anonymous.text();
    expect(html).toContain('我家叫洋芋。');
    expect(html.includes('我家灶前叫它山药蛋。')!==html.includes('My lunch-hour potato is ready.')).toBe(true);
    await fitsViewport(page);
    await page.screenshot({path:join(evidence,'duo-published-1280.png'),fullPage:true});

    await page.goto('/zh/rights');
    await openDetails(page,'按范围撤回授权');
    await page.getByLabel('撤回范围').selectOption('purpose');
    await page.getByLabel('选择要撤回的项目').selectOption('display');
    await page.getByRole('checkbox',{name:'我已核对本次影响范围'}).check();
    await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'确认撤回选中授权'}).click()]);
    await b.goto(publicPath);
    await expect(b.getByText('来源已撤回',{exact:true})).toBeVisible();
    await openDetails(b,'举报此作品');
    await b.getByLabel('举报原因').fill('请核对此卡已选语句的授权。');
    await b.getByRole('button',{name:'提交举报'}).click();
    await expect(b.getByText(/举报已受理/)).toBeVisible();
    for(const url of replies){
      await b.goto(url);
      await expect(b.getByText('来源已撤回',{exact:true})).toBeVisible();
      await expect(b.getByRole('heading',{level:1})).toContainText(/山药蛋|lunch-hour/);
      await expect(b.locator('body')).not.toContainText('我家叫洋芋。');
    }
    await page.goto(publicPath);
    await page.getByRole('button',{name:'撤回公开展示'}).click();
    await page.getByRole('button',{name:'确认撤回'}).click();
    await expect(page).toHaveURL(origin+'/zh?withdrawn=1');
    expect((await request.get(publicPath)).status()).toBe(404);
    expect((await request.get(replies[0])).status()).toBe(200);
  } finally {await friend.close();}
});

test('a new version keeps the cited original accessible; author controls suppress contact and leave the report form open',async({page,browser,watchContext})=>{
  await page.goto('/zh/login');
  await verifyCode(page,await sendCode(page,randomUUID()+'@example.test'));
  const seed=await page.request.post('/api/v1/works',{headers:{origin,'Idempotency-Key':randomUUID()},data:{
    locale:'zh',subject:'午休的人',reason:'都要慢慢熟起来',conclusion:'我到午休才熟。',credit:'甲薯',displayConsent:true,
  }});
  expect(seed.status()).toBe(201);
  const work=(await seed.json()).data;
  const path='/zh/works/'+work.id;
  const friend=await browser.newContext({baseURL:origin,viewport:{width:390,height:844},reducedMotion:'reduce'});
  watchContext(friend);
  try {
    const b=await friend.newPage();
    await b.goto('/zh/login');
    await verifyCode(b,await sendCode(b,randomUUID()+'@example.test'));
    await b.goto(path);
    await openDetails(b,'接话、评论与转发');
    await b.getByLabel('我的话').fill('傍晚才会软。');
    await b.getByLabel('与原句的具体关系').fill('换一个迟熟的时辰');
    await b.getByLabel('我的署名').fill('乙薯');
    await b.getByLabel('我同意在本次作品中公开展示这句原话与署名。').check();
    await b.getByRole('button',{name:'发表我的话'}).click();
    await expect(b.getByRole('heading',{level:1})).toHaveText('傍晚才会软。');
    const reply=b.url();
    await page.goto(path);
    await openDetails(page,'为我的作品改版');
    const revise=page.locator('details[open]').filter({has:page.locator('textarea[name="conclusion"]')});
    await revise.getByLabel('结论').fill('如今早餐就熟了。');
    await revise.getByRole('button',{name:'发表新版本'}).click();
    await expect(revise.getByRole('checkbox')).toBeFocused();
    await revise.getByRole('checkbox').check();
    await revise.getByRole('button',{name:'发表新版本'}).click();
    await expect(page.getByRole('heading',{level:1})).toHaveText('如今早餐就熟了。');
    await b.goto(reply);
    await expect(b.getByRole('link',{name:'来源已更正 · 阅读当前版本'})).toHaveAttribute('href',path);
    await b.getByRole('link',{name:'查看所引版本'}).click();
    await expect(b.getByRole('heading',{level:1})).toHaveText('我到午休才熟。');
    await expect(b.getByText('午休的人',{exact:true})).toBeVisible();
    await expect(b.getByText('都要慢慢熟起来',{exact:true})).toBeVisible();
    await b.getByRole('link',{name:'阅读当前版本'}).click();
    await expect(b.getByRole('heading',{level:1})).toHaveText('如今早餐就熟了。');
    await openDetails(page,'作品互动设置');
    await page.getByLabel('关闭继续接龙与加话转发').check();
    await page.getByLabel('停止接收围攻式触达').check();
    await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'保存互动设置'}).click()]);
    await b.reload();
    await openDetails(b,'接话、评论与转发');
    const interaction=b.getByLabel('互动方式');
    await expect(interaction.locator('option[value="reply"]')).toBeDisabled();
    await expect(interaction.locator('option[value="repost"]')).toBeDisabled();
    await interaction.selectOption('comment');
    await b.getByLabel('我的话').fill('看见了这次改写。');
    await b.getByLabel('我的署名').fill('乙薯');
    await b.getByLabel('我同意在本次作品中公开展示这句原话与署名。').check();
    await b.getByRole('button',{name:'发表我的话'}).click();
    await expect(b.getByRole('heading',{level:1})).toHaveText('看见了这次改写。');
    await page.goto('/zh/rights');
    const notices=page.getByRole('heading',{name:'作品互动提醒'}).locator('..');
    await expect(notices.getByRole('link')).toHaveCount(1);
    await expect(notices.getByRole('link')).toContainText('接话');
    const oldLine=page.getByText('我到午休才熟。',{exact:true}).locator('..');
    await oldLine.getByRole('button',{name:'撤回 · 站内展示',exact:true}).click();
    await Promise.all([page.waitForEvent('load'),oldLine.getByRole('button',{name:'确认撤回此项'}).click()]);
    await b.goto(path);
    await expect(b.getByRole('heading',{level:1})).toHaveText('如今早餐就熟了。');
    const edge=b.getByRole('listitem').filter({has:b.getByText('傍晚才会软。',{exact:true})});
    await expect(edge.getByText('所接原句 · 来源已撤回',{exact:true})).toBeVisible();
    await expect(edge.getByText('乙薯',{exact:true})).toBeVisible();
    await expect(edge.getByRole('link',{name:/来源已更正/})).toHaveCount(0);
    await expect(b.locator('body')).not.toContainText('我到午休才熟。');
    await b.goto(reply);
    await expect(b.getByRole('heading',{level:1})).toHaveText('傍晚才会软。');
    await expect(b.getByRole('listitem').getByText('来源已撤回',{exact:true})).toBeVisible();
    await expect(b.locator('body')).not.toContainText('我到午休才熟。');
    await b.goto(path);
    await openDetails(b,'举报此作品');
    await b.getByLabel('举报原因').fill('请独立核对所引原句。');
    await b.getByRole('button',{name:'提交举报'}).click();
    await expect(b.getByRole('status')).toContainText('举报已受理');
    await fitsViewport(b);
  } finally { await friend.close(); }
});
