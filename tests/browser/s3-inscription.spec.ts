import {randomUUID} from 'node:crypto';
import {expect,test,type Page} from '@playwright/test';
import {requestInscription} from '../../src/server/ai-jobs';
import {localAiTransport} from '../../src/server/ai-provider';
import {fitsViewport,origin,query,sendCode,verifyCode} from './support';

async function write(page:Page,path:string,body:object,method='POST',headers:Record<string,string>={}) {
  const response=await page.request.fetch('/api/v1'+path,{method,data:body,headers:{origin,'Idempotency-Key':randomUUID(),...headers}});
  expect(response.ok(),path+' '+await response.text()).toBe(true);
  return (await response.json()).data;
}
async function signIn(page:Page) {
  await page.goto('/zh/login');
  await verifyCode(page,await sendCode(page,randomUUID()+'@example.test'));
}
async function allowAi(page:Page) {
  const toggle=page.getByRole('checkbox',{name:'提交给土豆神',exact:true});
  await toggle.check();
  await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'确认变更'}).click()]);
  await expect(toggle).toBeChecked();
}

test('two authors grant AI submission, stage and publish a marked inscription and keep publishing when the budget closes',async({page,browser,request})=>{
  const peer=await browser.newContext({baseURL:origin,viewport:{width:320,height:730},reducedMotion:'reduce',timezoneId:'Asia/Shanghai'});
  const b=await peer.newPage();
  const unexpected:string[]=[];
  for(const p of [page,b]) {
    p.on('pageerror',error=>unexpected.push(error.message));
    p.on('console',msg=>{
      if(msg.type()==='error' && !(msg.location().url===origin+'/api/v1/ai-requests' && /\b(429|503)\b/.test(msg.text()))) unexpected.push(msg.text());
    });
  }
  try {
    await Promise.all([signIn(page),signIn(b)]);
    const a=await write(page,'/works',{locale:'zh',credit:'河谷甲',subject:'灶火',reason:'烤熟后都是金黄',
      conclusion:'我的月亮是烤洋芋。',displayConsent:true});
    const reply=await write(b,'/works/'+a.id+'/replies',{sourceVersionId:a.versionId,locale:'en',credit:'Kitchen B',
      text:'My moon ripens at lunchtime.',reason:'A different hour for the same moon',displayConsent:true});
    const card=await write(page,'/use-objects',{kind:'duo',sentenceVersionIds:[a.versionId,reply.versionId]});
    const duo='/zh/duos/'+card.useObjectId;
    const publicPath='/zh/works/'+card.cardWorkId;
    const first={'If-None-Match':'*'};
    for(const [author,id] of [[page,a.versionId],[b,reply.versionId]] as const) {
      await write(author,'/grants/'+id+'/'+card.useObjectId+'/display',{state:'granted'},'PUT',first);
    }
    await query('insert into public.ai_budget_admins(account_id) values($1)',[a.ownerId]);
    async function configure(fields:object) {
      const config=await page.request.get('/api/v1/admin/ai-budget');
      expect(config.status()).toBe(200);
      await write(page,'/admin/ai-budget',fields,'PATCH',{'If-Match':config.headers().etag});
    }
    await configure({enabled:true,model_id:'potato-local',account_daily_limit:1,site_token_limit:1000000,site_cost_limit_micros:1000000,
      max_input_tokens:4096,max_output_tokens:256,input_price_micros_per_million:1000000,output_price_micros_per_million:2000000});
    await Promise.all([page.goto(duo),b.goto(duo)]);
    await allowAi(page);
    const form=b.getByRole('group',{name:'请土豆神题跋'});
    await b.reload();
    await expect(form.getByRole('checkbox').nth(1)).toBeDisabled();
    await allowAi(b);
    await fitsViewport(b);
    await form.getByRole('checkbox').first().focus();
    await b.keyboard.press('Space');await b.keyboard.press('Tab');await b.keyboard.press('Space');
    const generate=form.getByRole('button',{name:'生成题跋'});
    await expect(generate).toBeEnabled();
    await b.keyboard.press('Tab');await b.keyboard.press('Tab');
    await expect(generate).toBeFocused();
    const accepted=b.waitForResponse(r=>r.url()===origin+'/api/v1/ai-requests');
    await b.keyboard.press('Enter');
    expect((await accepted).status()).toBe(202);
    await expect(b.getByRole('heading',{name:'土豆神题跋',exact:true})).toBeVisible();
    await expect(b.getByText('AI 生成',{exact:true})).toBeVisible();
    await expect(form.getByRole('status')).toContainText('题跋已收入本卡试排');
    await fitsViewport(b);
    await expect(b.getByText(/下次额度恢复/)).toContainText(/08:00/);
    const aiText=await b.getByRole('heading',{name:'土豆神题跋',exact:true}).locator('..').locator('blockquote').innerText();
    expect(aiText.trim()).not.toBe('');
    expect((await request.get(publicPath)).status()).toBe(404);
    for(const option of await form.getByRole('checkbox').all()) await option.check();
    const capped=b.waitForResponse(r=>r.url()===origin+'/api/v1/ai-requests'&&r.status()===429);
    await generate.click();await capped;
    await expect(form.getByRole('status')).toContainText('今日个人免费次数已用完');
    // The other author can advance the private container without overwriting the first author's receipt.
    const second=await page.request.post('/api/v1/ai-requests',{headers:{origin,'Idempotency-Key':randomUUID()},
      data:{mode:'duo_inscription',locale:'en',useObjectId:card.useObjectId,sentenceVersionIds:[a.versionId,reply.versionId]}});
    expect(second.status()).toBe(202);
    const receipt=(await second.json()).statusUrl;
    await expect.poll(async()=>(await (await page.request.get(receipt)).json()).data.state).toBe('succeeded');
    await b.reload();
    await form.getByRole('button',{name:'查看我上一次的题跋'}).click();
    await expect(form.locator('blockquote')).toHaveText(aiText);
    await page.reload();
    const currentText=await page.getByRole('heading',{name:'土豆神题跋',exact:true}).locator('..').locator('blockquote').innerText();
    expect(currentText).not.toBe(aiText);
    const publish=page.getByRole('group',{name:'选择本次公开的语句'});
    await expect(publish.getByRole('checkbox').last()).toBeDisabled();
    for(const box of await publish.getByRole('checkbox').all()) await box.check();
    await publish.getByRole('button',{name:'公开选中语句'}).click();
    await expect(page).toHaveURL(origin+publicPath);
    await expect(page.getByText('记录人 · 河谷甲',{exact:true})).toBeVisible();
    await expect(page.getByText('记录人 · Kitchen B',{exact:true})).toBeVisible();
    await expect(page.getByText('AI 生成',{exact:true})).toBeVisible();
    await expect(page.getByText('土豆神',{exact:true})).toHaveAttribute('lang','zh');
    await fitsViewport(page);
    await page.screenshot({path:test.info().outputPath('duo-inscription-1280.png'),fullPage:true});
    const en=await request.get(publicPath.replace('/zh/','/en/'));
    expect(await en.text()).toContain('AI-generated');
    await b.setViewportSize({width:390,height:844});await b.goto(publicPath.replace('/zh/','/en/'));
    await expect(b.getByText(currentText,{exact:true})).toBeVisible();
    await fitsViewport(b);
    await configure({enabled:false});
    await page.goto(duo);
    const ownerForm=page.getByRole('group',{name:'请土豆神题跋'});
    for(const box of await ownerForm.getByRole('checkbox').all()) await box.check();
    const paused=page.waitForResponse(r=>r.url()===origin+'/api/v1/ai-requests'&&r.status()===503);
    await ownerForm.getByRole('button',{name:'生成题跋'}).click();await paused;
    await expect(ownerForm.getByRole('status')).toContainText('AI 题跋暂时停用');
    await publish.getByRole('checkbox').nth(0).check();await publish.getByRole('checkbox').nth(1).check();
    await publish.getByRole('button',{name:'公开选中语句'}).click();
    await expect(page).toHaveURL(origin+publicPath);
    await expect(page.locator('blockquote')).toHaveCount(2);
    await expect(page.getByText('AI 生成',{exact:true})).toHaveCount(0);
    expect(await (await request.get(publicPath)).text()).not.toContain(currentText);
    await fitsViewport(page);
    expect(unexpected).toEqual([]);
  } finally {await peer.close();}
});

test('a saved unresolved provider receipt survives a new inscription in the same tab',async({page,browser})=>{
  const peer=await browser.newContext({baseURL:origin});
  try {
    const b=await peer.newPage();
    await Promise.all([signIn(page),signIn(b)]);
    const a=await write(page,'/works',{locale:'zh',credit:'灶边甲',subject:'石头和土豆',reason:'都能在土里找到',
      conclusion:'这一铲挖出了晚饭。',displayConsent:true});
    const reply=await write(b,'/works/'+a.id+'/replies',{sourceVersionId:a.versionId,locale:'zh',credit:'灶边乙',
      text:'另一铲替我们挖出了月亮。',reason:'将土层与夜色相连',displayConsent:true});
    const {useObjectId}=await write(page,'/use-objects',{kind:'duo',sentenceVersionIds:[a.versionId,reply.versionId]});
    for(const [author,id] of [[page,a.versionId],[b,reply.versionId]] as const) {
      await write(author,'/grants/'+id+'/'+useObjectId+'/ai_submit',{state:'granted'},'PUT',{'If-None-Match':'*'});
    }
    await query(`update public.ai_budget_config set enabled=true,model_id='potato-local',account_daily_limit=2,
      site_token_limit=1000000,site_cost_limit_micros=1000000,max_input_tokens=4096,max_output_tokens=512,
      input_price_micros_per_million=1000000,output_price_micros_per_million=2000000,revision=revision+1`);
    await page.goto('/zh/duos/'+useObjectId);
    const form=page.getByRole('group',{name:'请土豆神题跋'});
    async function chooseAndGenerate() {
      for(const box of await form.getByRole('checkbox').all()) await box.check();
      const accepted=page.waitForResponse(r=>r.url()===origin+'/api/v1/ai-requests');
      await form.getByRole('button',{name:'生成题跋'}).click();
      const response=await accepted;
      expect(response.status()).toBe(202);
      return (await response.json()).operationId as string;
    }
    // Dispatch the first browser intent through the real ledger with a lost local provider response,
    // then let its HTTP request replay against the server. Subsequent traffic uses the regular provider.
    await page.route('**/api/v1/ai-requests',async route=>{
      const request=route.request();
      await requestInscription(a.ownerId,await request.headerValue('idempotency-key'),request.postDataJSON(),
        {transport:localAiTransport('timeout')});
      await route.continue();
    },{times:1});
    const first=await chooseAndGenerate();
    await expect(form.getByRole('status')).toContainText('上游回执待核对');
    await expect(form.getByRole('checkbox').first()).toBeDisabled();
    await form.getByRole('button',{name:'保留待对账回执并发起新请求'}).click();
    await expect(form.getByRole('checkbox').first()).toBeEnabled();
    const second=await chooseAndGenerate();
    expect(second).not.toBe(first);
    await expect(form.getByRole('status')).toContainText('题跋已收入本卡试排');

    await page.reload();
    const restored=page.waitForResponse(r=>r.url()===origin+'/api/v1/operations/'+first);
    await form.getByRole('button',{name:'查询保留的回执 · '+first.slice(0,8)}).click();
    expect((await (await restored).json()).data.state).toBe('reconciling');
    await expect(form.getByRole('status')).toContainText('上游回执待核对');
    expect((await query('select used,reserved from public.account_ai_day where account_id=$1',[a.ownerId])).rows)
      .toEqual([{used:1,reserved:1}]);
  } finally {await peer.close();}
});
