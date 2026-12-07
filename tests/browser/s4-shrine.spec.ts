import {randomUUID} from 'node:crypto';
import {expect,test as browserTest,type APIRequestContext,type Page} from '@playwright/test';
import {fitsViewport,origin,query,sendCode,test,verifyCode} from './support';

const kitchenSecret='窗台上那封尚未寄出的蓝色信笺';
const byline='松木围裙里的小厨房';

async function configure() {
  await query(`update public.ai_budget_config set enabled=true,model_id='potato-local',account_daily_limit=15,
    site_token_limit=1000000,site_cost_limit_micros=1000000,max_input_tokens=8192,max_output_tokens=2048,
    input_price_micros_per_million=1000000,output_price_micros_per_million=2000000,revision=revision+1`);
}
async function signIn(page:Page) {
  await page.goto('/zh/login');
  await verifyCode(page,await sendCode(page,randomUUID()+'@example.test'));
}
async function save(page:Page) {
  const created=page.waitForResponse(r=>r.url()===origin+'/api/v1/use-objects'&&r.request().method()==='POST');
  await page.getByRole('button',{name:'保存私有提问'}).click();
  const response=await created;
  expect(response.status()).toBe(201);
  await expect(page).toHaveURL(/\/zh\/shrine\/[0-9a-f-]{36}$/);
  const id=new URL(page.url()).pathname.split('/').pop()!;
  const read=await page.request.get('/api/v1/use-objects/'+id);
  expect(read.status()).toBe(200);
  const {data}=await read.json();
  return {workId:String(data.workId),useObjectId:id,questionVersionId:String(data.parts[0].versionId)};
}
async function allow(page:Page,label:string) {
  const box=page.getByRole('checkbox',{name:label,exact:true});
  await Promise.all([page.waitForEvent('load'),box.check()]);
  await expect(box).toBeChecked();
}
async function generate(page:Page) {
  await allow(page,'允许将这条提问提交给 AI');
  await page.getByRole('button',{name:'生成回答'}).click();
  await expect(page.getByText('回答已收入私有档案。')).toBeVisible();
  await expect(page.getByText('AI 生成',{exact:true})).toBeVisible();
}
async function outsidePrivate(client:APIRequestContext,record:{useObjectId:string;workId:string}) {
  for(const path of ['/zh/shrine/'+record.useObjectId,'/zh/works/'+record.workId,
    '/api/v1/use-objects/'+record.useObjectId,'/api/v1/works/'+record.workId]) {
    const result=await client.get(path);
    expect(result.status(),path).toBe(404);
    expect(await result.text()).not.toContain(kitchenSecret);
  }
}
async function publish(page:Page,work:string,includeQuestion=false) {
  await page.getByRole('checkbox',{name:'公开这条回答'}).check();
  const original=page.getByRole('checkbox',{name:'公开我的提问'});
  if(includeQuestion) await expect(original).toBeChecked();
  else await expect(original).not.toBeChecked();
  await page.getByRole('button',{name:'公开选中内容'}).click();
  await expect(page).toHaveURL(origin+'/zh/works/'+work);
  await expect(page.getByRole('heading',{name:'土豆神坛公开档案'})).toBeVisible();
}

test('从首页登录，补齐条件，仅分享荐菜，读者举报与作者撤回',async({page,browser,request,watchContext})=>{
  await configure();
  const peer=await browser.newContext({baseURL:origin,viewport:{width:390,height:844},reducedMotion:'reduce'});
  watchContext(peer);
  try {
    const reader=await peer.newPage();
    await signIn(reader);
    await page.setViewportSize({width:320,height:720});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto('/zh');
    const nav=page.getByRole('contentinfo').getByRole('link',{name:'去神坛坐坐'});
    await nav.focus();await page.keyboard.press('Enter');
    await page.getByRole('link',{name:'登录后私下提问'}).click();
    await page.getByRole('textbox',{name:'6 位验证码'}).fill(await sendCode(page,randomUUID()+'@example.test'));
    await page.getByRole('button',{name:'验证并继续'}).click();
    await expect(page).toHaveURL(origin+'/zh/shrine');
    await page.getByRole('link',{name:/接着做刚才的事/}).click();
    await page.getByRole('radio',{name:'条件卜菜'}).check();
    await page.getByLabel('我的提问').fill(kitchenSecret);
    await page.getByLabel('署名',{exact:true}).fill(byline);
    await page.getByLabel('设备',{exact:true}).fill('一口平底锅');
    await page.getByLabel('人数',{exact:true}).fill('2');
    const reservations=async()=>(await query('select count(*) from public.ai_reservations')).rows[0].count;
    const before=await reservations();
    await page.getByRole('button',{name:'保存私有提问'}).click();
    await expect(page.locator('form').getByRole('alert')).toContainText('食材、可用时间');
    await expect(page.getByLabel('食材',{exact:true})).toBeFocused();
    expect(await reservations()).toBe(before);
    await page.getByLabel('食材',{exact:true}).fill('土豆');
    await page.getByLabel('可用时间（分钟）').fill('30');
    const record=await save(page);
    await expect(page.getByRole('button',{name:'生成回答'})).toBeDisabled();
    await allow(page,'允许将这条提问提交给 AI');
    for(const client of [request,reader.request]) await outsidePrivate(client,record);
    await page.getByRole('button',{name:'生成回答'}).click();
    await expect(page.getByText('回答已收入私有档案。')).toBeVisible();
    await expect(page.getByRole('checkbox',{name:'公开我的提问'})).toBeDisabled();
    for(const client of [request,reader.request]) await outsidePrivate(client,record);
    await fitsViewport(page);
    // Generate a second, English version in the same private session and publish only the first.
    await page.getByLabel('回答语言').selectOption('en');
    await page.getByRole('button',{name:'生成回答'}).click();
    await expect(page.getByRole('checkbox',{name:/公开这条回答/})).toHaveCount(2);
    const own=await (await page.request.get('/api/v1/use-objects/'+record.useObjectId)).json();
    const omitted=own.data.parts.find((part:{isAi:boolean;locale:string})=>part.isAi&&part.locale==='en');
    expect(omitted.recipe.name).toBe('Skillet potato tiles');
    const chosen=page.getByRole('checkbox',{name:'公开这条回答 · 1'});
    await chosen.focus();await page.keyboard.press('Space');
    await page.keyboard.press('Tab');await page.keyboard.press('Tab');
    await expect(page.getByRole('button',{name:'公开选中内容'})).toBeFocused();
    await page.keyboard.press('Enter');
    const publicPath='/zh/works/'+record.workId;
    await expect(page).toHaveURL(origin+publicPath);
    const reads=[await reader.request.get(publicPath),await reader.request.get('/api/v1/works/'+record.workId),
      await reader.request.get(publicPath,{headers:{RSC:'1'}})];
    expect(reads[2].headers()['content-type']).toContain('text/x-component');
    for(const result of reads) {
      expect(result.status()).toBe(200);
      const body=await result.text();
      for(const secret of [kitchenSecret,byline,record.questionVersionId,omitted.versionId,omitted.recipe.name]) expect(body).not.toContain(secret);
    }
    const published=own.data.parts.find((part:{isAi:boolean;locale:string})=>part.isAi&&part.locale==='zh');
    for(const prefix of [publicPath,'/api/v1/works/'+record.workId]) {
      for(const hidden of [record.questionVersionId,omitted.versionId]) {
        expect((await reader.request.get(prefix+'?version='+hidden)).status()).toBe(404);
      }
      const exact=await reader.request.get(prefix+'?version='+published.versionId);
      expect(exact.status()).toBe(200);
      expect(await exact.text()).toContain(published.recipe.name);
    }
    await reader.goto(publicPath);
    await expect(reader.getByText('AI 条件荐菜（待实做）',{exact:true})).toBeVisible();
    await expect(reader.getByText('AI 生成',{exact:true})).toBeVisible();
    await expect(reader.getByText('土豆神',{exact:true})).toHaveAttribute('lang','zh');
    await expect(reader.getByText(/份量 · 2.*预计耗时/)).toBeVisible();
    expect(await reader.locator('main ol li').count()).toBeGreaterThanOrEqual(2);
    await expect(reader.locator('main ul')).toContainText(/克/);
    await fitsViewport(reader);
    await reader.screenshot({path:test.info().outputPath('shrine-recipe-390.png'),fullPage:true});
    await reader.getByText('举报此作品',{exact:true}).click();
    await reader.getByLabel('举报原因').fill('请编辑核对这条荐菜的说明。');
    await reader.getByRole('button',{name:'提交举报'}).click();
    await expect(reader.getByText(/举报已受理/)).toBeVisible();
    await page.goto('/zh/rights');
    const manage=page.locator('a[href="/zh/shrine/'+record.useObjectId+'"]').first();
    await manage.click();
    // A new private container version preserves the older published selection.
    await page.getByRole('button',{name:'生成回答'}).click();
    await expect(page.getByRole('checkbox',{name:'允许站内展示这条回答'})).toHaveCount(3);
    const publicLink=page.getByRole('link',{name:'打开公开来源页'});
    await expect(publicLink).toHaveAttribute('href',publicPath);
    const display=page.getByRole('checkbox',{name:'允许站内展示这条回答'}).first();
    await expect(display).toBeChecked();
    await Promise.all([page.waitForEvent('load'),display.uncheck()]);
    await expect(publicLink).toHaveCount(0);
    await expect(page.getByText('当前选中的公开片段均已停止展示。')).toBeVisible();
    await expect(page.getByRole('button',{name:'撤回公开展示'})).toBeEnabled();
    for(const path of [publicPath,'/api/v1/works/'+record.workId]) expect((await reader.request.get(path)).status()).toBe(404);
  } finally {await peer.close();}
});

test('黑话原译对照、虚构判词与双植物权威依据，经各自许可对外可读',async({page,request})=>{
  await configure();
  await signIn(page);
  for(const [mode,question,dependent] of [
    ['黑话翻译','这锅还夹生',true],['日常回应','求一句土豆判词',true],['有源科普','番茄与马铃薯同属茄属吗？',false],
  ] as const) {
    await page.goto('/zh/shrine');
    await page.getByRole('radio',{name:mode}).check();
    await page.getByLabel('我的提问').fill(question);
    const record=await save(page);
    await generate(page);
    if(dependent) {
      await expect(page.getByRole('checkbox',{name:'公开这条回答'})).toBeDisabled();
      await allow(page,'允许站内展示提问');
      await allow(page,'允许导出这条回答');
      const picker=page.getByRole('group',{name:'选择完整导出片段'});
      const answer=picker.getByRole('checkbox',{name:/^AI 生成/});
      await expect(answer).toBeDisabled();
      await allow(page,'允许导出提问');
      await answer.check();
      await expect(picker.getByRole('checkbox',{name:'提问原文'})).toBeChecked();
      const [exported]=await Promise.all([
        page.waitForResponse(res=>new URL(res.url()).pathname==='/api/v1/exports'),
        picker.getByRole('button',{name:'生成票根预览'}).press('Enter'),
      ]);
      expect(exported.status()).toBe(201);
      const {data}=await exported.json();
      expect(data.pages.map((p:{range:string})=>p.range).join(' ')).toMatch(/原问.*回答/);
      expect(data.pages[0].versionIds).toContain(record.questionVersionId);
    }
    await publish(page,record.workId,dependent);
    await expect(page.getByText('AI 生成',{exact:true})).toBeVisible();
    if(mode==='黑话翻译') {
      await expect(page.getByText(question,{exact:true})).toHaveAttribute('lang','zh');
      await expect(page.getByText('This batch is still undercooked.',{exact:true})).toHaveAttribute('lang','en');
      await expect(page.getByRole('link',{name:'查看原语'})).toHaveAttribute('href','#line-'+record.questionVersionId);
      const publicRecord=(await (await request.get('/api/v1/works/'+record.workId)).json()).data;
      const answerId=publicRecord.parts.find((part:{isAi:boolean})=>part.isAi).versionId;
      await page.goto('/zh/works/'+record.workId+'?version='+answerId);
      await expect(page.getByText(question,{exact:true})).toBeVisible();
      await expect(page.getByText('This batch is still undercooked.',{exact:true})).toBeVisible();
    } else if(mode==='日常回应') {
      await expect(page.getByText('角色虚构 / 趣味判词',{exact:true})).toBeVisible();
      await expect(page.locator('blockquote').last()).toContainText('判词');
    } else {
      const links=page.locator('main li a');
      await expect(links).toHaveCount(2);
      expect(await links.evaluateAll(nodes=>nodes.map(a=>(a as HTMLAnchorElement).href).sort())).toEqual([
        'https://plants.ces.ncsu.edu/plants/solanum-lycopersicum/','https://plants.ces.ncsu.edu/plants/solanum-tuberosum/',
      ]);
      const html=await (await request.get('/en/works/'+record.workId)).text();
      expect(html).toContain('AI-generated');expect(html).not.toContain(question);
    }
    await fitsViewport(page);
  }
});

browserTest('无设备和无出处时得到可读原因，生成前后预算相同',async({page})=>{
  const unexpected:string[]=[];
  page.on('pageerror',error=>unexpected.push(error.message));
  page.on('console',event=>{
    if(event.type()==='error' && !(event.location().url===origin+'/api/v1/ai-requests' && /\b422\b/.test(event.text()))) unexpected.push(event.text());
  });
  await configure();await signIn(page);
  for(const [mode,question,code] of [['条件卜菜','今天怎么准备土豆','AI_RECIPE_NO_HEAT'],
    ['有源科普','土豆能预测下周天气吗','AI_SOURCE_UNAVAILABLE']] as const) {
    await page.goto('/zh/shrine');await page.getByRole('radio',{name:mode}).check();
    if(mode==='条件卜菜') {
      await page.getByLabel('提问语言').selectOption('en');
      await page.getByLabel('食材',{exact:true}).fill('只有生土豆');
      await page.getByLabel('设备',{exact:true}).fill('无任何可用加热或加工设备');
      await page.getByLabel('人数',{exact:true}).fill('2');
      await page.getByLabel('可用时间（分钟）').fill('20');
    } else await page.getByLabel('我的提问').fill(question);
    await save(page);
    if(mode==='条件卜菜') await expect(page.locator('blockquote').first()).toHaveText('What potato dish could I make for this meal?');
    if(mode==='条件卜菜') await expect(page.locator('blockquote').first()).toHaveAttribute('lang','en');
    await allow(page,'允许将这条提问提交给 AI');
    const before=(await query('select count(*) from public.ai_reservations')).rows;
    const pending=page.waitForResponse(r=>r.url()===origin+'/api/v1/ai-requests');
    await page.getByRole('button',{name:'生成回答'}).click();
    const response=await pending;expect(response.status()).toBe(422);
    expect((await response.json()).error.code).toBe(code);
    await expect(page.getByText(mode==='条件卜菜'?/现有设备无法加热，生土豆不能煮熟/:/暂无可核实的权威出处/)).toBeVisible();
    await expect(page.getByText('AI 生成',{exact:true})).toHaveCount(0);
    expect((await query('select count(*) from public.ai_reservations')).rows).toEqual(before);
  }
  expect(unexpected).toEqual([]);
});
