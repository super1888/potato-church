import {randomUUID} from 'node:crypto';
import {expect,type Page} from '@playwright/test';
import {fitsViewport,origin,query,sendCode,test,verifyCode} from './support';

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
    await b.getByRole('link',{name:/接着做刚才的事/}).click();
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
    const candidates=page.getByRole('group',{name:'选择本次公开的语句'});
    await expect(page.locator('blockquote')).toHaveCount(3);
    await expect(page.locator('blockquote')).toContainText(['我家叫洋芋。',/山药蛋|lunch-hour/,/山药蛋|lunch-hour/]);
    await expect(page.getByText('记录人 · 河谷来客',{exact:true})).toBeVisible();
    await expect(page.getByText('记录人 · 窑边食客',{exact:true})).toHaveCount(2);
    await expect(page.getByText('待授本卡展示许可',{exact:true})).toHaveCount(3);
    await expect(candidates.locator('input:disabled')).toHaveCount(3);
    await grantDisplay(page,'zh',0);
    await b.goto(preview.replace('/zh/','/en/'));
    await fitsViewport(b);
    await expect(b.getByRole('checkbox',{name:'Site display',exact:true})).toHaveCount(2);
    await expect(b.locator('blockquote')).toHaveCount(3);
    await expect(b.getByText('Waiting for display permission on this card',{exact:true})).toHaveCount(2);
    await grantDisplay(b,'en',0);
    await b.setViewportSize({width:390,height:844});
    await expect(b.getByRole('checkbox',{name:'Site display',exact:true}).nth(1)).not.toBeChecked();
    await fitsViewport(b);
    await b.screenshot({path:test.info().outputPath('duo-permissions-390.png'),fullPage:true});
    const uses=b.getByRole('heading',{name:'Permissions for this card'}).locator('..');
    await expect(uses).toContainText('Card exportNot granted');
    await expect(uses).toContainText('Submit to Potato God AINot granted');
    await page.reload();
    const selection=page.getByRole('group',{name:'选择本次公开的语句'});
    await selection.getByRole('checkbox').nth(0).check();
    await expect(selection.getByRole('button',{name:'公开选中语句'})).toBeDisabled();
    await expect(selection.getByRole('checkbox').nth(2)).toBeDisabled();
    await selection.getByRole('checkbox').nth(1).check();
    await expect(selection.getByRole('button',{name:'公开选中语句'})).toBeEnabled();
    await selection.getByRole('button',{name:'公开选中语句'}).click();
    await expect(page).toHaveURL(/\/zh\/works\//);
    const publicPath=new URL(page.url()).pathname;
    const anonymous=await request.get(publicPath);
    expect(anonymous.status()).toBe(200);
    const html=await anonymous.text();
    expect(html).toContain('我家叫洋芋。');
    expect(html.includes('我家灶前叫它山药蛋。')!==html.includes('My lunch-hour potato is ready.')).toBe(true);
    await fitsViewport(page);
    await page.screenshot({path:test.info().outputPath('duo-published-1280.png'),fullPage:true});

    await b.reload();
    await expect(uses).toContainText('Site displayGranted');
    await expect(b.getByText('Waiting for display permission on this card',{exact:true})).toHaveCount(1);
    await page.goto('/zh/rights');
    await openDetails(page,'按范围撤回授权');
    await page.getByLabel('撤回范围').selectOption('purpose');
    await page.getByLabel('选择要撤回的项目').selectOption('display');
    await page.getByRole('checkbox',{name:'我已核对本次影响范围'}).check();
    await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'确认撤回选中授权'}).click()]);
    await b.goto(publicPath);
    await expect(b.getByText('来源已撤回',{exact:true})).toBeVisible();
    await expect(b.getByRole('heading',{name:'整卡用途许可'}).locator('..')).toContainText('站内展示未获许可');
    await page.goto(preview);
    await expect(page.getByText('来源已撤回',{exact:true})).toHaveCount(1);
    await expect(page.locator('body')).not.toContainText('我家叫洋芋。');
    await expect(page.getByRole('heading',{name:'整卡用途许可'}).locator('..')).toContainText('站内展示未获许可');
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
    expect((await request.get(preview)).status()).toBe(404);
    await b.goto('/en/rights');
    const archivePath=preview.replace('/zh/','/en/');
    const recordLink=b.getByRole('link',{name:'Open record',exact:true}).and(b.locator('a[href="'+archivePath+'"]')).first();
    await expect(recordLink.locator('..')).toContainText('This duo card has been withdrawn.');
    const [archive]=await Promise.all([
      b.waitForResponse(response=>response.request().isNavigationRequest()&&response.url()===origin+archivePath),
      recordLink.click(),
    ]);
    expect(archive.status()).toBe(200);
    await expect(b.getByText('This duo card has been withdrawn.',{exact:true})).toBeVisible();
    await expect(b.getByRole('group',{name:'Select lines to publish'})).toHaveCount(0);
    await expect(b.locator('blockquote')).toHaveCount(0);
    await expect(b.getByRole('checkbox',{name:'Site display',exact:true})).toHaveCount(1);
    await expect(b.getByRole('checkbox',{name:'Card export',exact:true})).toHaveCount(0);
    await b.getByRole('checkbox',{name:'Site display',exact:true}).uncheck();
    await Promise.all([b.waitForEvent('load'),b.getByRole('button',{name:'Confirm',exact:true}).click()]);
    await expect(b.getByRole('checkbox')).toHaveCount(0);
    await fitsViewport(b);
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

test('after an independent takedown both authors can open the private permission record from rights', async ({page,browser,watchContext,request}) => {
  const peer=await browser.newContext({baseURL:origin});
  watchContext(peer);
  try {
    const other=await peer.newPage();
    for(const authorPage of [page,other]) {
      await authorPage.goto('/zh/login');
      await verifyCode(authorPage,await sendCode(authorPage,randomUUID()+'@example.test'));
    }
    async function write(authorPage:Page,path:string,body:object,method='POST',conditions:Record<string,string>={}) {
      const response=await authorPage.request.fetch('/api/v1'+path,{
        method,data:body,headers:{origin,'Idempotency-Key':randomUUID(),...conditions},
      });
      expect(response.ok()).toBe(true);
      return (await response.json()).data;
    }
    const source=await write(page,'/works',{locale:'zh',subject:'试吃笔记',reason:'都有芽眼',conclusion:'月亮也发芽',
      credit:'试吃甲',displayConsent:true});
    const reply=await write(other,'/works/'+source.id+'/replies',{locale:'zh',sourceVersionId:source.versionId,
      text:'我的月亮睡着了',reason:'接的是月亮发芽的原句',credit:'试吃乙',displayConsent:true});
    const sentenceVersionIds=[source.versionId,reply.versionId];
    const card=await write(page,'/use-objects',{kind:'duo',sentenceVersionIds});
    for(const [authorPage,id] of [[page,source.versionId],[other,reply.versionId]] as const) {
      await write(authorPage,'/grants/'+id+'/'+card.useObjectId+'/display',{state:'granted'},'PUT',{'If-None-Match':'*'});
    }
    const objectPath='/api/v1/use-objects/'+card.useObjectId;
    const object=await page.request.get(objectPath);
    const published=await write(page,'/use-objects/'+card.useObjectId+'/publications',{
      versionId:card.versionId,sentenceVersionIds,expectedRevision:(await object.json()).data.revision,
    });
    const reviewer=randomUUID();
    await query('insert into auth.users(id,email) values($1,$2)',[reviewer,reviewer+'@example.test']);
    await query('insert into public.accounts(id) values($1)',[reviewer]);
    await query('insert into public.editorial_reviewers(account_id) values($1)',[reviewer]);
    const proposal=await query("select public.decide_s1_editorial($1,'takedown',$2,$3,$4,$5) as id",
      [source.ownerId,randomUUID(),published.id,card.versionId,'核查引用关系']);
    const resolution=await query("select public.resolve_s2_editorial($1,$2,'approved') as state",[reviewer,proposal.rows[0].id]);
    expect(resolution.rows[0].state).toBe('approved');
    for(const [authorPage,locale,notice] of [[page,'zh','该双人卡已撤展下线。'],[other,'en','This duo card has been removed from display.']] as const) {
      const path='/'+locale+'/duos/'+card.useObjectId;
      await authorPage.goto('/'+locale+'/rights');
      const link=authorPage.locator('a[href="'+path+'"]');
      await expect(link.locator('..')).toContainText(notice);
      const [document]=await Promise.all([
        authorPage.waitForResponse(r=>r.request().isNavigationRequest()&&r.url()===origin+path),link.click(),
      ]);
      expect(document.status()).toBe(200);
      await expect(authorPage.getByText(notice,{exact:true})).toBeVisible();
      await expect(authorPage.locator('blockquote')).toHaveCount(0);
      await expect(authorPage.getByRole('checkbox')).toHaveCount(1);
      await expect(authorPage.getByRole('checkbox')).toBeChecked();
      await expect(authorPage.getByRole('button',{name:/公开选中语句|Publish selected lines/})).toHaveCount(0);
    }
    expect((await request.get(objectPath)).status()).toBe(404);
    expect((await request.get('/zh/works/'+published.id)).status()).toBe(404);
    await page.getByRole('checkbox',{name:'站内展示',exact:true}).uncheck();
    await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'确认变更',exact:true}).click()]);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await other.reload();
    await expect(other.getByRole('checkbox')).toBeChecked();
  } finally {await peer.close();}
});
