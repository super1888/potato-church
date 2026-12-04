import {randomUUID} from 'node:crypto';
import {expect,type APIRequestContext,type Page} from '@playwright/test';
import {fitsViewport,origin,query,sendCode,test,verifyCode} from './support';

async function signIn(page:Page,provision=false) {
  const email=randomUUID()+'@example.test';
  await page.goto('/zh/login');
  await verifyCode(page,await sendCode(page,email));
  const {rows:[actor]}=await query('select id from auth.users where email=$1',[email]);
  if(provision) await query('insert into public.accounts(id) values($1) on conflict do nothing',[actor.id]);
  return actor.id as string;
}

function write(http:APIRequestContext,path:string,data:object) {
  return http.post('/api/v1'+path,{data,headers:{origin,'Idempotency-Key':randomUUID()}});
}

test('keyboard field-note submission, source qualification, passport privacy and an independent appeal decision',async({page,browser,request,watchContext})=>{
  const editors=await browser.newContext({baseURL:origin,reducedMotion:'reduce',viewport:{width:390,height:800}});
  const reviewers=await browser.newContext({baseURL:origin,reducedMotion:'reduce',viewport:{width:320,height:800}});
  watchContext(editors);watchContext(reviewers);
  try {
    const [editor,reviewer]=await Promise.all([editors.newPage(),reviewers.newPage()]);
    const [authorId,editorId,reviewerId]=await Promise.all([signIn(page),signIn(editor,true),signIn(reviewer,true)]);
    await query('insert into public.contribution_editors(account_id) values($1)',[editorId]);
    await query('insert into public.editorial_reviewers(account_id) values($1)',[reviewerId]);

    await page.getByRole('link',{name:'我的豆籍',exact:true}).press('Enter');
    await expect(page.getByText('待首项 · 0 点 · 0 件代表作')).toBeVisible();
    await page.getByRole('link',{name:'投稿地方风物',exact:true}).press('Enter');
    const claims=page.getByRole('textbox',{name:'有出处支持的主张'});
    await page.getByRole('textbox',{name:'条目标题'}).fill('仓内合成风物记录');
    await page.getByRole('textbox',{name:'署名'}).fill('合成风物作者');
    await claims.fill('虚构地点的记录只用于本地验收。');
    await page.getByRole('textbox',{name:'出处标题'}).fill('合成出处甲');
    await page.getByRole('textbox',{name:'发布机构'}).fill('虚构核验处');
    await page.getByRole('textbox',{name:'HTTPS 出处地址'}).fill('https://example.invalid/synthetic/manual');
    await page.getByRole('textbox',{name:'章节或文号'}).fill('虚构第 03 号');
    await page.getByRole('checkbox',{name:'同意通过出处核验后公开这一版和署名。'}).press('Space');
    for(const width of [320,390,1280]) {await page.setViewportSize({width,height:800});await fitsViewport(page);}
    const [submitted]=await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/v1/works'&&r.request().method()==='POST'),
      page.getByRole('button',{name:'提交核验'}).press('Enter')]);
    expect(submitted.status(),await submitted.text()).toBe(201);
    const {data:fact}=await submitted.json();
    expect(fact.state).toBe('pending_review');
    expect((await request.get('/api/v1/works/'+fact.id)).status()).toBe(404);
    await expect(page.getByRole('status')).toContainText('已提交出处核验');

    await editor.goto('/zh/contribution-reviews');
    const card=editor.getByRole('listitem').filter({hasText:'仓内合成风物记录'});
    await card.getByText('登记贡献证据',{exact:true}).press('Enter');
    await card.getByRole('textbox',{name:'登记理由'}).fill('核对合成出处后进入核定。');
    await card.getByRole('button',{name:'提交证据'}).press('Enter');
    const qualification=editor.getByRole('heading',{name:'仓内合成风物记录'}).locator('..');
    await expect(qualification.getByRole('link',{name:'合成出处甲'})).toHaveAttribute('href','https://example.invalid/synthetic/manual');
    await qualification.getByRole('checkbox',{name:'已核对权威出处支持这项主张。'}).press('Space');
    await qualification.getByRole('textbox',{name:'裁决理由'}).fill('该测试记录及所述主张与合成出处一致。');
    for(const width of [320,390,1280]) {await editor.setViewportSize({width,height:800});await fitsViewport(editor);}
    const [approved]=await Promise.all([editor.waitForResponse(r=>r.url().includes('/decisions')),
      qualification.getByRole('button',{name:'提交裁决'}).press('Enter')]);
    expect(approved.status(),await approved.text()).toBe(200);
    const publicWork=await request.get('/api/v1/works/'+fact.id);
    expect(publicWork.status()).toBe(200);
    expect((await publicWork.json()).data.stampCode).toBe('sourced_fact');
    await page.goto('/zh/works/'+fact.id);
    await expect(page.getByText('地方风物（附权威出处）',{exact:true})).toBeVisible();

    await page.goto('/zh/passport/'+authorId);
    await expect(page.getByText(/Lv\.1 · 3 点 · 0 件代表作/)).toBeVisible();
    await page.getByText('编辑公开豆籍',{exact:true}).press('Enter');
    await page.getByRole('textbox',{name:'昵称'}).fill('风物测试作者');
    await page.getByRole('textbox',{name:'口味'}).fill('微咸');
    await page.getByRole('button',{name:'保存豆籍'}).press('Enter');
    await expect(page.getByRole('heading',{name:'风物测试作者'})).toBeVisible();
    const profilePath='/api/v1/profiles/'+authorId;
    expect((await (await request.get(profilePath)).json()).data.works).toEqual([]);
    await page.getByRole('button',{name:'在豆籍公开'}).press('Enter');
    await expect(page.getByRole('heading',{name:'主动公开的作品'})).toBeVisible();
    const profile=(await (await request.get(profilePath)).json()).data;
    expect(profile).toEqual({nickname:'风物测试作者',taste:'微咸',title:'沾泥路人',
      works:[{id:fact.id,title:'仓内合成风物记录',stampCode:'sourced_fact'}]});
    expect((await request.get('/api/v1/me/contributions')).status()).toBe(401);
    expect((await (await editor.request.get('/api/v1/me/contributions')).json()).data.standing.points).toBe(0);
    await editor.goto('/zh/passport/'+authorId);
    await expect(editor.getByRole('heading',{name:'我的贡献明细'})).toHaveCount(0);
    await expect(editor.getByRole('link',{name:'仓内合成风物记录'})).toBeVisible();

    await page.getByText('申诉此项',{exact:true}).press('Enter');
    await page.getByRole('textbox',{name:'申诉理由'}).fill('请独立核对构成新增的依据。');
    const [appeal]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/appeals')),
      page.getByRole('button',{name:'提交申诉'}).press('Enter')]);
    expect(appeal.status(),await appeal.text()).toBe(201);
    const {data:review}=await appeal.json();
    expect((await write(page.request,'/reviews/'+review.id+'/decisions',{verdict:'revoked',reason:'尝试自行处理'})).status()).toBe(403);
    await reviewer.goto('/zh/contribution-reviews?case='+review.id);
    await reviewer.getByRole('combobox',{name:'裁决结果'}).selectOption('revoked');
    await reviewer.getByRole('textbox',{name:'裁决理由'}).fill('合成样本的新增不成立，撤销基础贡献。');
    const [revoked]=await Promise.all([reviewer.waitForResponse(r=>r.url().endsWith('/decisions')),
      reviewer.getByRole('button',{name:'提交裁决'}).press('Enter')]);
    expect(revoked.status(),await revoked.text()).toBe(200);
    await page.reload();
    await expect(page.getByText('已撤销 · 0 基础点')).toBeVisible();
    await expect(page.getByText('待首项 · 0 点 · 0 件代表作')).toBeVisible();
    expect((await request.get('/api/v1/works/'+fact.id)).status()).toBe(200);
    for(const width of [320,390,1280]) {await page.setViewportSize({width,height:800});await fitsViewport(page);}
  } finally {await Promise.all([editors.close(),reviewers.close()]);}
});

test('ordinary report receipts survive the cap and work cases allow keyboard item decisions and grouped closure',async({page,browser,watchContext})=>{
  const readers=await browser.newContext({baseURL:origin});
  const reviewers=await browser.newContext({baseURL:origin,reducedMotion:'reduce',viewport:{width:320,height:800}});
  watchContext(readers);watchContext(reviewers);
  try {
    const [reader,reviewer]=await Promise.all([readers.newPage(),reviewers.newPage()]);
    const [, , reviewerId]=await Promise.all([signIn(page),signIn(reader),signIn(reviewer,true)]);
    await query('insert into public.editorial_reviewers(account_id) values($1)',[reviewerId]);
    async function publish(index:number) {
      const response=await write(page.request,'/works',{locale:'zh',displayConsent:true,subject:'合成举报样本 '+index,
        credit:'合成作者',reason:'两种东西同样沾有粉末。',conclusion:'合成的作品 '+index});
      expect(response.status(),await response.text()).toBe(201);
      return (await response.json()).data.id as string;
    }
    const workId=await publish(0);
    const own=await write(page.request,'/reports',{workId,reason:'作者的作品举报理由。'});
    const first=await write(reader.request,'/reports',{workId,reason:'读者的作品举报理由。'});
    expect(own.status()).toBe(201);
    expect(first.status()).toBe(201);
    const [lead,other]=await Promise.all([own.json(),first.json()]);
    for(let i=1;i<10;i++) {
      const result=await write(reader.request,'/reports',{workId:await publish(i),reason:'计入今日新增案件。'});
      expect(result.status(),await result.text()).toBe(201);
    }
    const retry=await write(reader.request,'/reports',{workId,reason:'换了理由，复用原案件。'});
    expect(retry.status()).toBe(201);
    expect((await retry.json()).data.disputeIds).toEqual(other.data.disputeIds);
    const lastWork=await publish(10);
    await reader.goto('/zh/works/'+lastWork);
    await reader.getByText('举报此作品',{exact:true}).press('Enter');
    await reader.getByRole('textbox',{name:'举报原因'}).fill('今日的第十一件。');
    const [limited]=await Promise.all([reader.waitForResponse(r=>r.url().endsWith('/api/v1/reports')),
      reader.getByRole('button',{name:'提交举报'}).press('Enter')]);
    expect(limited.status()).toBe(201);
    const receipt=await limited.json();
    expect(receipt.data).toMatchObject({disputeSkipped:'quota',disputeResetAt:expect.stringMatching(/T00:00:00\.000Z$/)});
    await expect(reader.getByRole('status').filter({hasText:'本次未开启账本复核'})).toBeVisible();
    expect((await query('select 1 from public.reports where id=$1 and work_id=$2',[receipt.data.id,lastWork])).rowCount).toBe(1);

    await reviewer.goto('/zh/contribution-reviews');
    const panel=reviewer.getByRole('article').filter({has:reviewer.getByText('提请理由 · 作者的作品举报理由。',{exact:true})}).last();
    const decisionPath='/'+lead.data.disputeIds[0]+'/decisions';
    const scope=panel.getByRole('combobox',{name:'裁决范围'});
    await scope.selectOption({label:'基础项 · 合成的作品 0'});
    await panel.getByRole('textbox',{name:'裁决理由'}).fill('这项基础贡献的原始记录完整。');
    const [itemDecision]=await Promise.all([reviewer.waitForResponse(response=>response.url().endsWith(decisionPath)),
      panel.getByRole('button',{name:'提交裁决'}).press('Enter')]);
    expect(itemDecision.status(),await itemDecision.text()).toBe(200);
    await expect(panel.getByRole('status')).toHaveText('本项裁决已记录，作品争议仍待结案。');
    await scope.selectOption('');
    await panel.getByRole('checkbox',{name:'一并结清我有权裁决的该项其他举报。'}).press('Space');
    await panel.getByRole('textbox',{name:'裁决理由'}).fill('两条举报所指的同一账本项已经复核。');
    await fitsViewport(reviewer);
    const [decision]=await Promise.all([reviewer.waitForResponse(response=>response.url().endsWith(decisionPath)),
      panel.getByRole('button',{name:'提交裁决'}).press('Enter')]);
    expect(decision.status(),await decision.text()).toBe(200);
    expect((await decision.json()).data.relatedClosed).toBe(1);
    await expect(reviewer.getByText('提请理由 · 读者的作品举报理由。',{exact:true})).toHaveCount(0);
  } finally {await Promise.all([readers.close(),reviewers.close()]);}
});
