import {randomUUID} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {expect,test,type APIRequestContext,type APIResponse,type Page} from '@playwright/test';
import sharp from 'sharp';
import jsQR from 'jsqr';
import {fitsViewport,origin,query,sendCode,verifyCode} from './support';

async function signIn(page:Page) {
  await page.goto('/zh/login');
  await verifyCode(page,await sendCode(page,randomUUID()+'@example.test'));
}

function write(http:APIRequestContext,path:string,data:object,method='POST',headers:Record<string,string>={},key:string=randomUUID()) {
  return http.fetch('/api/v1'+path,{method,data,headers:{origin,'Idempotency-Key':key,...headers}});
}

async function success(response:Promise<APIResponse>) {
  const res=await response;
  expect(res.ok(),await res.text()).toBe(true);
  return (await res.json()).data;
}

async function grant(http:APIRequestContext,version:string,object:string,purpose:string,revoke=false) {
  return success(write(http,'/grants/'+version+'/'+object+'/'+purpose,{state:revoke?'withdrawn':'granted'},'PUT',
    revoke?{'If-Match':'"1"'}:{'If-None-Match':'*'}));
}

async function revision(id:string) {
  return (await query('select revision from public.use_objects where id=$1',[id])).rows[0].revision as number;
}

async function exportBody(workId:string,useObjectId:string,ids:string[]) {
  return {workId,useObjectId,expectedRevision:await revision(useObjectId),locale:'zh',sentenceVersionIds:ids,
    template:'museum-ticket',excerpt:false};
}

function noStore(res:APIResponse) {
  expect(res.headers()['cache-control']).toMatch(/\bno-store\b/);
}

async function ticket(res:APIResponse,source:string) {
  expect(res.status()).toBe(200);
  expect(res.headers()['cache-control']).toBe('private, no-store');
  expect(res.headers()['content-type']).toContain('image/png');
  const png=await res.body();
  const meta=await sharp(png).metadata();
  expect(meta.width).toBe(1200);expect(meta.height).toBe(1600);
  expect(meta.exif).toBeUndefined();
  const {data,info}=await sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  expect(jsQR(new Uint8ClampedArray(data),info.width,info.height,{inversionAttempts:'dontInvert'})?.data).toBe(source);
  return png;
}

async function denied(res:APIResponse,statuses=[404,410]) {
  expect(statuses).toContain(res.status());
  noStore(res);
  expect(res.headers()['content-type']??'').not.toMatch(/^image\//);
}

async function gone(http:APIRequestContext,pageUrl:string,statusUrl:string,body:object,key:string) {
  const conditional={headers:{'If-None-Match':'*','If-Modified-Since':'Wed, 25 Nov 2026 12:00:00 GMT'}};
  for(const res of [await http.get(pageUrl),await http.head(pageUrl,conditional),
    await http.get(pageUrl,conditional),await http.get(statusUrl,conditional),
    await write(http,'/exports',body,'POST',{},key)]) await denied(res);
}

async function publishSingle(http:APIRequestContext) {
  return success(write(http,'/works',{locale:'zh',credit:'刻版人甲',subject:'灶上的月球',
    reason:'锅边和月面都有凹坑',conclusion:'这是今天的蒸汽月亮',displayConsent:true}));
}

async function checkSocial(page:Page,path:string,secret:string[]) {
  const res=await page.goto(path);
  expect(res?.status()).toBe(200);
  const meta=page.locator('head meta[property^="og:"],head meta[name^="twitter:"]');
  const values=await meta.evaluateAll(nodes=>nodes.map(node=>node.getAttribute('content')).join(' '));
  for(const content of secret) expect(values).not.toContain(content);
  await expect(page.locator('head meta[property="og:url"]')).toHaveAttribute('content',origin+path);
  await expect(page.locator('head meta[name="twitter:card"]')).toHaveAttribute('content','summary_large_image');
  const og=await page.locator('head meta[property="og:image"]').getAttribute('content');
  expect(og).toMatch(new RegExp('^'+origin+'/api/v1/og/'));
  await expect(page.locator('head meta[name="twitter:image"]')).toHaveAttribute('content',og!);
  await expect(page.locator('head meta[property="og:image:alt"]')).toHaveAttribute('content',/.+/);
  const image=await page.request.get(og!);
  expect(image.status()).toBe(200);
  noStore(image);
  const bytes=await image.body();
  expect(bytes.length).toBeLessThanOrEqual(500000);
  expect(await sharp(bytes).metadata()).toMatchObject({format:'png',width:1200,height:630});
  return {og:og!,bytes};
}

test('Neutral OG in HTML and both share clients, keyboard export and fail-closed pixels through database pause and withdrawal',async({page,request})=>{
  await signIn(page);
  let host=await publishSingle(page.request);
  const source='/zh/works/'+host.id;
  const markers=[host.credit,host.reason,host.conclusion];
  const home=await checkSocial(page,'/en',markers);
  const {og,bytes}=await checkSocial(page,source,markers);
  for(const ua of ['Twitterbot/1.0','facebookexternalhit/1.1']) {
    const html=await request.get(source,{headers:{'User-Agent':ua}});
    expect(html.status()).toBe(200);
    const head=(await html.text()).split('</head>')[0];
    expect(head).toContain(og);
    for(const marker of markers) expect(head).not.toContain(marker);
  }
  // An independent change to the author's displayable text/credit cannot affect any OG pixel.
  await success(write(page.request,'/works/'+host.id+'/versions',{expectedRevision:host.revision,locale:'zh',subject:'新版题面',
    reason:'新版本以蒸汽里的水滴作证',conclusion:'新结论',credit:'新版署名',displayConsent:true}));
  host=(await (await request.get('/api/v1/works/'+host.id)).json()).data;
  expect((await (await request.get(og)).body()).equals(bytes)).toBe(true);
  await page.reload();
  await page.emulateMedia({reducedMotion:'reduce'});
  for(const width of [320,390,1280]) {
    await page.setViewportSize({width,height:800});
    await fitsViewport(page);
  }
  const permit=page.getByRole('button',{name:/^允许导出 · /}).first();
  await permit.focus();
  await Promise.all([page.waitForEvent('load'),permit.press('Enter')]);
  const field=page.getByRole('group',{name:'选择完整导出片段'});
  const line=field.getByRole('checkbox').first();
  if (!await line.isChecked()) await line.press('Space');
  const build=page.getByRole('button',{name:'生成票根预览'});
  const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/v1/exports'),build.press('Enter')]);
  expect(created.status(),await created.text()).toBe(201);
  const receipt=await created.json();
  const url=receipt.data.pages[0].url;
  await expect(page.getByRole('status').filter({hasText:/已生成 1 张票根/})).toBeVisible();
  await expect.poll(()=>page.getByRole('img',{name:'票根预览 1/1'}).evaluate(img=>(img as HTMLImageElement).naturalWidth)).toBe(1200);
  const download=page.getByRole('button',{name:'下载第 1 张',exact:true});
  const [file]=await Promise.all([page.waitForEvent('download'),download.press('Enter')]);
  expect(await file.failure()).toBeNull();
  await ticket(await page.request.get(url,{headers:{'If-None-Match':'*'}}),origin+source);
  const head=await page.request.head(url);
  expect(head.status()).toBe(200);
  noStore(head);
  expect(await head.body()).toHaveLength(0);
  await denied(await request.get(url),[401,404]);
  expect((await request.get('/_next/image',{params:{url,w:'1200',q:'75'}})).status()).toBe(400);
  const key=created.request().headers()['idempotency-key'];
  const body=created.request().postDataJSON();
  const control=process.env.POTATO_TEST_DB_CONTROL!;
  const health=async()=>(await request.get('/api/v1/health')).status();
  try {
    writeFileSync(control,'pause');
    await expect.poll(health,{timeout:20000}).toBe(503);
    for(const path of [og,home.og,url,receipt.statusUrl]) {
      await denied(await page.request.get(path,{headers:{'If-None-Match':'*'}}),[503]);
    }
    await denied(await page.request.head(url),[503]);
    await denied(await write(page.request,'/exports',body,'POST',{},key),[503]);
    const offline=await request.get(source,{headers:{'User-Agent':'Twitterbot/1.0'}});
    noStore(offline);
    expect((await offline.text()).split('</head>')[0]).not.toContain('/api/v1/og/');
  } finally {
    writeFileSync(control,'resume');
    await expect.poll(health,{timeout:25000}).toBe(200);
  }
  await grant(page.request,host.versionId,host.useObjectId,'display',true);
  await gone(page.request,url,receipt.statusUrl,body,key);
  for(const path of [og,source,'/api/v1/works/'+host.id]) await denied(await request.get(path),[404]);
});

test('Two cards signed by the same two authors retain separate QR sources and current export rights',async({page,browser,request})=>{
  const peer=await browser.newContext({baseURL:origin});
  try {
    const b=await peer.newPage();
    await Promise.all([signIn(page),signIn(b)]);
    const root=await publishSingle(page.request);
    const reply=await success(write(b.request,'/works/'+root.id+'/replies',{sourceVersionId:root.versionId,
      locale:'en',credit:'Kitchen B',text:'Steam gathers at noon.',reason:'The lid catches the steam.',displayConsent:true}));
    const ids=[root.versionId,reply.versionId];
    async function card(useInterface:boolean) {
      const host=await success(write(page.request,'/use-objects',{kind:'duo',sentenceVersionIds:ids}));
      for (const [author,id] of [[page,ids[0]],[b,ids[1]]] as const) {
        await grant(author.request,id,host.useObjectId,'export');
        await grant(author.request,id,host.useObjectId,'display');
      }
      const source='/zh/works/'+host.cardWorkId;
      await denied(await request.get(source),[404]);
      await denied(await request.get('/api/v1/og/'+host.cardWorkId),[404]);
      await success(write(page.request,'/use-objects/'+host.useObjectId+'/publications',
        {sentenceVersionIds:ids,versionId:host.versionId,expectedRevision:await revision(host.useObjectId)}));
      let key:string,body:object,receipt;
      if(useInterface) {
        await page.goto('/zh/duos/'+host.useObjectId);
        const picker=page.getByRole('group',{name:'选择完整导出片段'});
        const build=picker.getByRole('button',{name:'生成票根预览'});
        await picker.getByRole('checkbox',{name:/原句 · 1/}).press('Space');
        await expect(build).toBeDisabled();
        await picker.getByRole('checkbox',{name:/原句 · 2/}).press('Space');
        await expect(build).toBeEnabled();
        const [result]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/v1/exports'),build.press('Enter')]);
        expect(result.status(),await result.text()).toBe(201);
        receipt=await result.json();
        key=result.request().headers()['idempotency-key'];
        body=result.request().postDataJSON();
      } else {
        key=randomUUID();
        body=await exportBody(host.cardWorkId,host.useObjectId,ids);
        const result=await write(page.request,'/exports',body,'POST',{},key);
        expect(result.status(),await result.text()).toBe(201);
        receipt=await result.json();
      }
      const url=receipt.data.pages[0].url;
      await ticket(await page.request.get(url),origin+source);
      await denied(await b.request.get(url));
      await denied(await b.request.get(receipt.statusUrl));
      expect((await request.get(source)).status()).toBe(200);
      return {host,source,key,body,url,status:receipt.statusUrl};
    }
    const a=await card(true),other=await card(false);
    expect(other.source).not.toBe(a.source);
    await checkSocial(page,a.source,[root.credit,root.conclusion,'Kitchen B','Steam gathers at noon.']);
    await grant(page.request,root.versionId,a.host.useObjectId,'export',true);
    await gone(page.request,a.url,a.status,a.body,a.key);
    await denied(await write(page.request,'/exports',{...a.body,expectedRevision:await revision(a.host.useObjectId)}));
    await ticket(await page.request.get(other.url),origin+other.source);
    const replay=await write(page.request,'/exports',other.body,'POST',{},other.key);
    expect((await replay.json()).data.id).toBe(other.url.split('/')[4]);
    expect((await request.get(a.source)).status()).toBe(200);
    await query("update public.works set state='moderated',revision=revision+1 where id=$1",[a.host.cardWorkId]);
    for(const path of [a.source,'/api/v1/og/'+a.host.cardWorkId]) await denied(await request.get(path),[404]);
    await grant(page.request,root.versionId,root.useObjectId,'display',true);
    for(const path of ['/api/v1/og/'+root.id,'/en/works/'+root.id,'/api/v1/works/'+root.id]) await denied(await request.get(path),[404]);
    await gone(page.request,other.url,other.status,other.body,other.key);
    const stillVisible=await request.get(other.source);
    expect(stillVisible.status()).toBe(200);
    const html=await stillVisible.text();
    expect(html).toContain('Steam gathers at noon.');
    expect(html).not.toContain(root.conclusion);
    expect((await request.get('/en/works/'+reply.id)).status()).toBe(200);
    await success(write(page.request,'/works/'+root.id+'/withdrawals',{},'POST',{'If-Match':'"'+root.revision+'"'}));
    await denied(await request.get('/zh/works/'+root.id),[404]);
  } finally {await peer.close();}
});

test('An independent shrine recipe exports privately, publishes at its printed URL, then loses download and display separately',async({page,request},info)=>{
  await signIn(page);
  await query(`update public.ai_budget_config set enabled=true,model_id='potato-local',account_daily_limit=15,
    site_token_limit=1000000,site_cost_limit_micros=1000000,max_input_tokens=8192,max_output_tokens=2048,
    input_price_micros_per_million=1000000,output_price_micros_per_million=2000000,revision=revision+1`);
  const secret='窗台上尚未寄出的那封信',byline='写信人甲';
  const shrine=await success(write(page.request,'/use-objects',{kind:'shrine',mode:'recipe',locale:'zh',credit:byline,text:secret,
    conditions:{ingredients:'土豆',equipment:'一口平底锅',minutes:30,servings:2}}));
  const obj=shrine.id;
  const getShrine=async()=>(await (await page.request.get('/api/v1/use-objects/'+obj)).json()).data;
  const question=(await getShrine()).parts[0].versionId;
  await grant(page.request,question,obj,'ai_submit');
  const ai=await write(page.request,'/ai-requests',{mode:'recipe',locale:'zh',useObjectId:obj,sentenceVersionIds:[question]});
  expect(ai.status()).toBe(202);
  const op=(await ai.json()).statusUrl;
  await expect.poll(async()=>(await (await page.request.get(op)).json()).data.state).toBe('succeeded');
  const current=await getShrine();
  const answer=current.parts.find((part:{isAi:boolean})=>part.isAi);
  await grant(page.request,answer.versionId,obj,'display');
  const input=()=>exportBody(shrine.workId,obj,[answer.versionId]);
  await denied(await write(page.request,'/exports',await input()),[409,410]);
  await grant(page.request,answer.versionId,obj,'export');
  const source='/zh/works/'+shrine.workId,og='/api/v1/og/'+shrine.workId;
  await page.goto('/zh/shrine/'+obj);
  const select=page.getByRole('group',{name:'选择完整导出片段'});
  await select.getByRole('checkbox',{name:/AI 生成/}).check();
  const [created]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/v1/exports'),
    select.getByRole('button',{name:'生成票根预览'}).press('Enter')]);
  expect(created.status(),await created.text()).toBe(201);
  const receipt=await created.json(),body=created.request().postDataJSON(),key=created.request().headers()['idempotency-key'];
  for(const p of receipt.data.pages) {
    const png=await ticket(await page.request.get(p.url),origin+source);
    writeFileSync(info.outputPath('shrine-'+p.n+'.png'),png);
  }
  for(const path of [source,og]) await denied(await request.get(path),[404]);
  await success(write(page.request,'/use-objects/'+obj+'/publications',{sentenceVersionIds:[answer.versionId],versionId:current.versionId,
    expectedRevision:await revision(obj)}));
  const ogPublic=await checkSocial(page,source,[secret,byline,answer.recipe.name]);
  expect(ogPublic.bytes.length).toBeGreaterThan(0);
  await expect(page.getByText('AI 条件荐菜（待实做）',{exact:true})).toBeVisible();
  await expect(page.getByText('AI 生成',{exact:true})).toBeVisible();
  await expect(page.locator('main')).not.toContainText(secret);
  // Publishing never revokes the previously valid download.
  await ticket(await page.request.get(receipt.data.pages[0].url),origin+source);
  await grant(page.request,answer.versionId,obj,'export',true);
  await gone(page.request,receipt.data.pages[0].url,receipt.statusUrl,body,key);
  expect((await request.get(source)).status()).toBe(200);
  expect((await request.get(og)).status()).toBe(200);
  await grant(page.request,answer.versionId,obj,'display',true);
  for(const path of [source,og]) await denied(await request.get(path),[404]);
});
