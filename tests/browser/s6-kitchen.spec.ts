import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {expect,test,type APIRequestContext,type APIResponse,type Page} from '@playwright/test';
import sharp from 'sharp';
import jsQR from 'jsqr';
import {photoWithLocation} from '../fixtures/s6-photo';
import {fitsViewport,origin,query,sendCode,verifyCode} from './support';

async function signIn(page:Page) {
  await page.goto('/zh/login');
  await verifyCode(page,await sendCode(page,randomUUID()+'@example.test'));
}
function write(http:APIRequestContext,path:string,data:object,method='POST',headers:Record<string,string>={},key:string=randomUUID()) {
  return http.fetch('/api/v1'+path,{method,data,headers:{origin,'Idempotency-Key':key,...headers}});
}
async function success(response:Promise<APIResponse>) {
  const result=await response;
  expect(result.ok(),await result.text()).toBe(true);
  return (await result.json()).data;
}
async function grant(http:APIRequestContext,version:string,object:string,purpose:string,withdraw=false) {
  return success(write(http,'/grants/'+version+'/'+object+'/'+purpose,{state:withdraw?'withdrawn':'granted'},'PUT',
    withdraw?{'If-Match':'"1"'}:{'If-None-Match':'*'}));
}
async function objectRevision(id:string) {
  return (await query('select revision from public.use_objects where id=$1',[id])).rows[0].revision;
}
function recipe(name:string,credit:string,source:object) {
  return {kind:'personal_recipe',locale:'zh',credit,displayConsent:true,source,
    recipe:{name,ingredients:[{name:'洋芋',amount:'半饭碗'}],steps:['煮软，再捏褶。'],result:'已盛进碟中。',servings:2,minutes:25}};
}

test('keyboard kitchen submission returns a dish to its wish, and withdrawing a photo stops both media and ticket pixels',async({page,browser,request})=>{
  const cookContext=await browser.newContext({baseURL:origin,reducedMotion:'reduce',viewport:{width:320,height:760}});
  const third=await browser.newContext({baseURL:origin});
  try {
    const [cook,other]=await Promise.all([cookContext.newPage(),third.newPage()]);
    await Promise.all([signIn(page),signIn(cook),signIn(other)]);
    await cook.goto('/zh');
    const kitchen=cook.getByRole('contentinfo').getByRole('link',{name:'去厨房看看'});
    await kitchen.press('Enter');
    await expect(cook.getByRole('heading',{name:'厨房真菜物证'})).toBeVisible();
    const root=await success(write(page.request,'/works',{locale:'zh',subject:'锅里的褶',reason:'两种食材都能捏褶',
      conclusion:'饺子是会捏褶的土豆',credit:'原作者甲',displayConsent:true}));
    const rootPath='/zh/works/'+root.id;
    await cook.goto(rootPath);
    await cook.getByRole('textbox',{name:'想看哪道菜'}).fill('土豆馅饺子');
    await cook.getByRole('button',{name:'提交意愿票'}).press('Enter');
    await expect(cook.getByText('1 人想看')).toBeVisible();
    await expect(cook.getByRole('button',{name:'已投意愿票'})).toBeDisabled();
    await cook.getByRole('button',{name:'领取题目'}).press('Enter');
    await expect(cook).toHaveURL(/\/zh\/kitchen\?claim=/);
    await expect(cook.getByRole('textbox',{name:'菜名'})).toHaveValue('土豆馅饺子');
    await cook.getByRole('textbox',{name:'署名'}).fill('灶边乙');
    await cook.getByRole('spinbutton',{name:'份量'}).fill('2');
    await cook.getByRole('spinbutton',{name:'耗时（分钟）'}).fill('35');
    await cook.getByRole('textbox',{name:'原料 1',exact:true}).fill('土豆');
    await cook.getByRole('textbox',{name:'成品记录'}).fill('饺子皮留着清楚的褶。');
    await cook.getByRole('textbox',{name:'复现或改做的具体理由'}).fill('用了土豆馅，也复现了褶。');
    await cook.getByRole('checkbox',{name:'允许站内展示这一版实做和署名'}).press('Space');
    const finish=cook.getByRole('button',{name:'交回成品',exact:true});
    await finish.press('Enter');
    await expect(cook.getByText('请填写第 1 项原料的用量。')).toBeVisible();
    await cook.getByRole('textbox',{name:'用量 1'}).fill('约一碗 / 7 oz');
    await finish.press('Enter');
    await expect(cook.getByText('请填写第 1 个步骤。')).toBeVisible();
    await cook.getByRole('textbox',{name:'步骤 1'}).fill('把煮软的土豆包进面皮，逐个捏褶。');
    for(const width of [320,390,1280]) {await cook.setViewportSize({width,height:800});await fitsViewport(cook);}
    await finish.press('Enter');
    await expect(cook).toHaveURL(/\/zh\/works\/[0-9a-f-]{36}$/);
    await expect(cook.getByRole('heading',{name:'土豆馅饺子'})).toBeVisible();
    await expect(cook.getByText('土豆 · 约一碗 / 7 oz')).toBeVisible();
    await expect(cook.getByRole('link',{name:/回到意愿题/})).toHaveAttribute('href',new RegExp(root.id+'.*#wish-'));
    const workPath=new URL(cook.url()).pathname;
    const work=await success(cook.request.get('/api/v1/works/'+workPath.split('/').at(-1)));

    const input=cook.getByLabel('选择成品照片');
    const [chooser]=await Promise.all([cook.waitForEvent('filechooser'),input.press('Enter')]);
    await chooser.setFiles({name:'camera-location.jpg',mimeType:'image/jpeg',buffer:await photoWithLocation()});
    const [uploaded]=await Promise.all([cook.waitForResponse(res=>res.url().includes('/api/v1/media?workId=')),
      cook.getByRole('button',{name:'上传成品照'}).press('Enter')]);
    expect(uploaded.status(),await uploaded.text()).toBe(201);
    const photo=(await uploaded.json()).data.id;
    const photoUrl='/api/v1/media/'+photo;
    expect((await request.get(photoUrl)).status()).toBe(404);
    expect((await page.request.get(photoUrl+'?preview=1')).status()).toBe(404);
    await expect(cook.getByRole('img',{name:'成品照 1'})).toBeVisible();
    await cook.getByRole('checkbox',{name:/我已检查画面/}).press('Space');
    await cook.getByRole('button',{name:'授权照片展示'}).press('Enter');
    await expect(cook.getByRole('button',{name:'撤回照片展示'})).toBeVisible();
    await cook.getByRole('button',{name:'授权照片导出'}).press('Enter');
    await expect(cook.getByRole('button',{name:'撤回照片导出'})).toBeVisible();
    const publicPhoto=await request.get(photoUrl);
    expect(publicPhoto.status()).toBe(200);
    expect(publicPhoto.headers()['cache-control']).toBe('private, no-store');
    expect(await sharp(await publicPhoto.body()).metadata()).toMatchObject({width:160,height:240,format:'jpeg'});
    expect((await sharp(await publicPhoto.body()).metadata()).exif).toBeUndefined();
    expect((await request.get('/_next/image',{params:{url:photoUrl,w:320,q:75}})).status()).toBe(400);
    for(const width of [320,390,1280]) {await cook.setViewportSize({width,height:800});await fitsViewport(cook);}

    const control=process.env.POTATO_TEST_DB_CONTROL!;
    const health=async()=>(await request.get('/api/v1/health')).status();
    try {
      writeFileSync(control,'pause');
      await expect.poll(health,{timeout:20000}).toBe(503);
      const blocked=await request.get(photoUrl,{headers:{'If-None-Match':'*'}});
      expect(blocked.status()).toBe(503);
      expect(blocked.headers()['content-type']).not.toMatch(/^image\//);
    } finally {writeFileSync(control,'resume');await expect.poll(health,{timeout:25000}).toBe(200);}

    // Pick both items through the actual ticket panel, using the current grant revisions.
    await grant(cook.request,work.versionId,work.useObjectId,'export');
    await cook.reload();
    const picker=cook.getByRole('group',{name:'选择完整导出片段'});
    await picker.getByRole('checkbox',{name:/^原文 · /}).press('Space');
    await picker.getByRole('checkbox',{name:'带上成品照 1'}).press('Space');
    const [created]=await Promise.all([cook.waitForResponse(res=>res.url()===origin+'/api/v1/exports'),
      picker.getByRole('button',{name:'生成票根预览'}).press('Enter')]);
    expect(created.status(),await created.text()).toBe(201);
    const receipt=await created.json(),photoPage=receipt.data.pages.find((item:{range:string})=>item.range.includes('成品照'));
    expect(photoPage).toBeTruthy();
    const pageResponse=await cook.request.get(photoPage.url);
    expect(pageResponse.status()).toBe(200);
    const {data,info}=await sharp(await pageResponse.body()).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    expect(jsQR(new Uint8ClampedArray(data),info.width,info.height,{inversionAttempts:'dontInvert'})?.data).toBe(origin+workPath);

    const adaptation=await success(write(other.request,'/works',recipe('捏褶薯泥','灶边丙',{
      workId:root.id,versionId:root.versionId,kind:'adaptation',reason:'借梗在薯泥上捏褶。',
    })));
    await page.goto(rootPath);
    await expect(page.getByRole('heading',{name:'一梗多证'})).toBeVisible();
    await expect(page.getByRole('link',{name:'捏褶薯泥'})).toHaveAttribute('href','/zh/works/'+adaptation.id);
    await expect(page.locator('[id^="wish-"]').getByRole('link',{name:'土豆馅饺子'})).toBeVisible();
    const corrected=await success(write(page.request,'/works/'+root.id+'/versions',{expectedRevision:root.revision,locale:'zh',
      subject:'修订褶形',reason:'现在写清边缘做法',conclusion:'土豆也能留下细褶',credit:'原作者甲',displayConsent:true}));
    await other.goto(workPath);
    await expect(other.getByRole('link',{name:'饺子是会捏褶的土豆'})).toHaveAttribute('href',rootPath+'?version='+root.versionId);
    await expect(other.getByRole('link',{name:'来源已更正 · 阅读当前版本'})).toBeVisible();
    await success(write(page.request,'/works/'+root.id+'/withdrawals',{},'POST',{'If-Match':'"'+corrected.revision+'"'}));
    await page.goto(rootPath);
    await expect(page.getByRole('heading',{name:'来源已撤回'})).toBeVisible();
    await expect(page.getByRole('link',{name:'捏褶薯泥'})).toBeVisible();
    await other.reload();
    await expect(other.getByText('来源已撤回',{exact:true})).toBeVisible();
    expect((await other.request.get(photoUrl)).status()).toBe(200);
    expect((await cook.request.get(photoPage.url)).status()).toBe(200);
    expect((await request.get('/api/v1/og/'+root.id)).status()).toBe(404);

    await cook.getByRole('button',{name:'撤回成品照',exact:true}).press('Enter');
    await expect(cook.getByText('成品照已撤回。')).toBeVisible();
    await other.reload();
    await expect(other.getByRole('img',{name:'成品照 1'})).toHaveCount(0);
    expect((await request.get(photoUrl)).status()).toBe(404);
    expect((await request.head(photoUrl,{headers:{'If-None-Match':'*'}})).status()).toBe(404);
    expect((await cook.request.get(photoPage.url)).status()).toBe(404);
    expect((await cook.request.get(receipt.statusUrl)).status()).toBe(410);
    await expect(other.getByText('土豆 · 约一碗 / 7 oz')).toBeVisible();
    const neutral=await request.get('/api/v1/og/'+work.id);
    expect(neutral.status()).toBe(200);
    expect(await sharp(await neutral.body()).metadata()).toMatchObject({width:1200,height:630});

    await query(`insert into public.recipe_media_attempt_days(account_id,utc_day,attempts)
      select owner_id,(statement_timestamp() at time zone 'UTC')::date,30 from public.works where id=$1
      on conflict(account_id,utc_day) do update set attempts=30`,[work.id]);
    const limited=await cook.request.post('/api/v1/media?workId='+work.id+'&versionId='+work.versionId,
      {data:await photoWithLocation(),headers:{origin,'Idempotency-Key':randomUUID(),'Content-Type':'image/jpeg'}});
    expect(limited.status()).toBe(429);
    expect((await limited.json()).error).toMatchObject({code:'PHOTO_DAILY_LIMIT',resetAt:expect.stringMatching(/T00:00:00\.000Z$/)});
    expect(Number(limited.headers()['retry-after'])).toBeGreaterThan(0);

    await query("update public.works set state='private' where id=$1",[work.id]);
    expect((await request.get(workPath)).status()).toBe(404);
    expect((await other.request.get('/api/v1/works/'+work.id)).status()).toBe(404);
  } finally {await Promise.all([cookContext.close(),third.close()]);}
});

test('a public shrine recipe links to a signed human adaptation without changing either identity',async({page,browser,request})=>{
  const peer=await browser.newContext({baseURL:origin});
  try {
    const cook=await peer.newPage();
    await Promise.all([signIn(page),signIn(cook)]);
    await query(`update public.ai_budget_config set enabled=true,model_id='potato-local',account_daily_limit=15,
      site_token_limit=1000000,site_cost_limit_micros=1000000,max_input_tokens=8192,max_output_tokens=1400,
      input_price_micros_per_million=1000000,output_price_micros_per_million=1000000,revision=revision+1`);
    const shrine=await success(write(page.request,'/use-objects',{kind:'shrine',mode:'recipe',locale:'zh',credit:'来访者甲',text:'一次私问',
      conditions:{ingredients:'土豆',equipment:'一口平底锅',minutes:30,servings:2}}));
    const lookup=()=>success(page.request.get('/api/v1/use-objects/'+shrine.id));
    const question=(await lookup()).parts[0].versionId;
    await grant(page.request,question,shrine.id,'ai_submit');
    const requested=await write(page.request,'/ai-requests',{mode:'recipe',locale:'zh',useObjectId:shrine.id,sentenceVersionIds:[question]});
    expect(requested.status()).toBe(202);
    const pending=await requested.json();
    await expect.poll(async()=>(await success(page.request.get(pending.statusUrl))).state).toBe('succeeded');
    const current=await lookup();
    const answer=current.parts.find((part:{isAi:boolean})=>part.isAi);
    const target={workId:shrine.workId,versionId:answer.versionId,kind:'adaptation',reason:'把平底锅步骤改成蒸煮。'};
    expect((await write(cook.request,'/works',recipe('蒸煮薯泥','炉边乙',target))).status()).toBe(404);
    await grant(page.request,answer.versionId,shrine.id,'display');
    await success(write(page.request,'/use-objects/'+shrine.id+'/publications',{sentenceVersionIds:[answer.versionId],versionId:current.versionId,
      expectedRevision:await objectRevision(shrine.id)}));
    const cooked=await success(write(cook.request,'/works',recipe('蒸煮薯泥','炉边乙',target)));
    const shrinePath='/zh/works/'+shrine.workId,cookedPath='/zh/works/'+cooked.id;
    await page.goto(shrinePath);
    await expect(page.getByText('AI 条件荐菜（待实做）',{exact:true})).toBeVisible();
    await expect(page.getByRole('link',{name:'蒸煮薯泥'})).toHaveAttribute('href',cookedPath);
    await page.getByRole('link',{name:'蒸煮薯泥'}).click();
    await expect(page.getByText('个人实做／我家做法',{exact:true})).toBeVisible();
    await expect(page.getByRole('link',{name:answer.recipe.name})).toHaveAttribute('href',shrinePath+'?version='+answer.versionId);
    await page.getByRole('link',{name:answer.recipe.name}).click();
    await expect(page).toHaveURL(origin+shrinePath+'?version='+answer.versionId);
    await grant(page.request,answer.versionId,shrine.id,'display',true);
    expect((await request.get(shrinePath)).status()).toBe(404);
    expect((await request.get('/api/v1/og/'+shrine.workId)).status()).toBe(404);
    await cook.goto(cookedPath);
    await expect(cook.getByText('来源已撤回',{exact:true})).toBeVisible();
    await expect(cook.getByRole('heading',{name:'蒸煮薯泥'})).toBeVisible();
    await expect(cook.getByRole('link',{name:answer.recipe.name})).toHaveCount(0);
  } finally {await peer.close();}
});

test('the current source keeps a voted challenge pinned to its historical version until that version loses display',async({page,browser})=>{
  const peer=await browser.newContext({baseURL:origin});
  try {
    const cook=await peer.newPage();
    await Promise.all([signIn(page),signIn(cook)]);
    const first=await success(write(page.request,'/works',{locale:'zh',subject:'旧版土豆做法',
      reason:'留一行只在旧版的理由',conclusion:'这里是初版原话',credit:'原作者甲',displayConsent:true}));
    const workPath='/zh/works/'+first.id;
    const challenge=await success(write(page.request,'/works/'+first.id+'/votes',{dish:'想看出锅的薄片',sourceVersionId:first.versionId}));
    await success(write(cook.request,'/works/'+first.id+'/votes',{wishId:challenge.id}));
    const claim=await success(write(cook.request,'/works/'+first.id+'/claims',{wishId:challenge.id}));
    const revised=await success(write(page.request,'/works/'+first.id+'/versions',{locale:'zh',subject:'新写法',
      reason:'增加一句说明',conclusion:'当前版另记做法',credit:'原作者甲',displayConsent:true,expectedRevision:first.revision}));
    expect(revised.versionId).not.toBe(first.versionId);

    await cook.goto(workPath);
    const tile=cook.locator('#wish-'+challenge.id);
    await expect(cook.getByRole('heading',{name:'当前版另记做法'})).toBeVisible();
    await expect(tile.getByRole('heading',{name:'想看出锅的薄片'})).toBeVisible();
    await expect(tile.getByText('2 人想看')).toBeVisible();
    await tile.getByText('举报此意愿题',{exact:true}).click();
    await tile.getByRole('textbox',{name:'举报原因'}).fill('请复核这条题面的表达。');
    await tile.getByRole('button',{name:'提交举报'}).click();
    await expect(tile.getByRole('status')).toContainText('举报已受理');
    await tile.getByRole('link',{name:'针对第 1 版'}).click();
    await expect(cook).toHaveURL(origin+workPath+'?version='+first.versionId);
    await expect(cook.getByRole('heading',{name:'这里是初版原话'})).toBeVisible();
    await cook.goto(workPath);
    await tile.getByRole('link',{name:'交回成品'}).click();
    await expect(cook).toHaveURL(origin+'/zh/kitchen?claim='+claim.id);
    await expect(cook.getByRole('textbox',{name:'菜名'})).toHaveValue('想看出锅的薄片');
    const made=await success(write(cook.request,'/works',{...recipe('烤好的山芋薄片','实做者乙',{
      workId:first.id,versionId:first.versionId,kind:'reproduction',reason:'按初版切成薄片。'}),claimId:claim.id}));
    const recipePath='/zh/works/'+made.id;
    await cook.goto(recipePath);
    await cook.getByRole('link',{name:/回到意愿题/}).click();
    await expect(cook).toHaveURL(origin+workPath+'?wish='+challenge.id+'#wish-'+challenge.id);
    await expect(tile.getByRole('link',{name:'烤好的山芋薄片'})).toBeVisible();
    await expect(tile.getByText('已交回成品')).toBeVisible();

    await grant(page.request,first.versionId,first.useObjectId,'display',true);
    await cook.reload();
    await expect(cook.getByRole('heading',{name:'当前版另记做法'})).toBeVisible();
    await expect(tile.getByRole('heading',{name:'意愿题已撤回'})).toBeVisible();
    await expect(tile.getByText('想看出锅的薄片')).toHaveCount(0);
    await expect(tile.getByRole('link',{name:'针对第 1 版'})).toHaveCount(0);
    await expect(tile.getByRole('link',{name:'烤好的山芋薄片'})).toBeVisible();
    await cook.goto(workPath+'?version='+first.versionId);
    await expect(cook.getByRole('heading',{name:'来源已撤回'})).toBeVisible();
    await expect(cook.getByText('留一行只在旧版的理由')).toHaveCount(0);
    await cook.goto(recipePath);
    await expect(cook.getByRole('heading',{name:'烤好的山芋薄片'})).toBeVisible();
    await expect(cook.getByText('意愿题已撤回',{exact:true})).toBeVisible();
  } finally {await peer.close();}
});
