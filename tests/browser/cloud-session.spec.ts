import {fork} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import type {AddressInfo} from 'node:net';
import {resolve} from 'node:path';
import {expect} from '@playwright/test';
import {requireLocalDatabase} from '../../src/server/db';
import {origin, query, test} from './support';

test('cloud session renews on author pages, operation lookup and withdrawal; receipt failures stay readable', async ({page, context}) => {
  // Exercise the production cookie/SSR boundary against an upstream protocol fixture on a disposable database.
  const database = requireLocalDatabase();
  const author = (await query("select owner_id from public.works where state='published' order by id limit 1")).rows[0].owner_id;
  const work = randomUUID();
  await query('select public.create_s1_work($1,$2,$3,$4,$5,$6,$7)', [work, author, 'en','Moon','Both have craters','The Moon is a potato','Fixture author']);
  const revision = (await query('select revision from public.works where id=$1',[work])).rows[0].revision;
  const receipt = randomUUID();
  await query(`insert into public.operation_intents(id,account_id,operation,intent_key,digest,state,http_status,rights_kind,rights_received_at)
    values ($1,$2,'rights',$3,'fixture','succeeded',201,'access',now())`, [receipt,author,randomUUID()]);

  const portProbe = createServer().listen(0, '127.0.0.1');
  await once(portProbe, 'listening');
  const port = (portProbe.address() as AddressInfo).port;
  await new Promise<void>(done => portProbe.close(() => done()));
  const cloud = 'http://127.0.0.1:' + port;
  const next = fork('node_modules/next/dist/bin/next',['start','-H','127.0.0.1','-p',String(port)], {
    env: {...process.env, POTATO_MODE:'supabase', APP_ORIGIN:cloud, SUPABASE_URL:'https://auth-fixture.invalid',
      OPENAI_MODEL:'potato-fixture',OPENAI_API_KEY:'',OPENAI_BASE_URL:'',SUPABASE_ANON_KEY:'fixture', DATABASE_URL:database, FIXTURE_AUTHOR:author},
    execArgv: ['--require',resolve('tests/browser/fixtures/cloud-auth.cjs')], stdio:'pipe',
  });
  const control = process.env.POTATO_TEST_DB_CONTROL!;
  const clearAndSet = async (cookie: string, stale = false) => {
    await context.clearCookies();
    await context.addCookies([{name:'potato_refresh', value:cookie, url:cloud}, ...(stale ? [{name:'potato_session', value:'stale-access', url:cloud}] : [])]);
  };
  try {
    await expect.poll(async () => {
      try { return (await fetch(cloud+'/api/v1/health')).status; } catch { return 0; }
    }).toBe(200);
    await clearAndSet('valid-refresh');
    await page.goto(cloud+'/en/works/'+work);
    await expect(page.getByRole('button', {name:'Withdraw public display'})).toBeVisible();
    const rotated = await context.cookies(cloud);
    expect(rotated.find(cookie => cookie.name==='potato_session')).toMatchObject({value:'fresh-access',httpOnly:true,secure:true});
    expect(rotated.find(cookie => cookie.name==='potato_refresh')?.value).toBe('rotated-refresh');

    await clearAndSet('valid-refresh',true);
    await page.goto(cloud+'/en/shrine');
    await expect(page.getByRole('button',{name:'Save private question'})).toBeVisible();
    const created=await page.request.post(cloud+'/api/v1/use-objects',{headers:{origin:cloud,'Idempotency-Key':randomUUID()},
      data:{kind:'shrine',mode:'response',locale:'en',credit:'Kitchen guest',text:'A private kitchen story.'}});
    expect(created.status()).toBe(201);
    const shrine=(await created.json()).data;
    await clearAndSet('valid-refresh');
    await page.goto(cloud+'/en/shrine/'+shrine.useObjectId);
    await expect(page.getByText('A private kitchen story.',{exact:true})).toBeVisible();
    expect((await context.cookies(cloud)).find(c=>c.name==='potato_refresh')?.value).toBe('rotated-refresh');
    await query('insert into public.ai_budget_admins(account_id) values ($1) on conflict do nothing',[author]);
    await query(`update public.ai_budget_config set enabled=true,model_id='potato-fixture',site_token_limit=1000000,
      site_cost_limit_micros=1000000,input_price_micros_per_million=100,output_price_micros_per_million=100,
      max_input_tokens=8192,max_output_tokens=2048,revision=revision+1`);
    await page.goto(cloud+'/en/admin/ai-budget');
    await expect(page.getByText('Paid calls paused',{exact:true})).toBeVisible();
    await expect(page.getByText('Configure the provider HTTPS URL and API key on the server.')).toBeVisible();
    await query("update public.ai_budget_config set enabled=false,revision=revision+1");

    await clearAndSet('valid-refresh', true);
    await page.goto(cloud+'/en/rights?receipt='+receipt);
    await expect(page.getByRole('status')).toContainText(receipt);
    // Let the access cookie expire again between the page render and its Server Action.
    await clearAndSet('valid-refresh');
    await page.getByRole('button', {name:'Submit request'}).click();
    await expect(page).not.toHaveURL(cloud+'/en/rights?receipt='+receipt);
    const submitted = new URL(page.url()).searchParams.get('receipt');
    expect(submitted).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page.getByRole('status')).toContainText(submitted!);

    await clearAndSet('provider-unavailable');
    await page.getByRole('button', {name:'Submit request'}).click();
    await expect(page).toHaveURL(cloud+'/en/rights?status=unavailable');
    await expect(page.getByText('Temporarily unavailable. Please try again later.')).toBeVisible();

    const lookup = await fetch(cloud+'/api/v1/operations/'+receipt, {headers:{cookie:'potato_session=stale-access; potato_refresh=valid-refresh'}});
    expect(lookup.status).toBe(200);
    expect((await lookup.json()).data.operationId).toBe(receipt);
    expect(lookup.headers.getSetCookie().join(' ')).toContain('potato_refresh=rotated-refresh');
    const signedOut = await fetch(cloud+'/api/v1/operations/'+receipt, {headers:{cookie:'potato_refresh=invalid'}});
    expect(signedOut.status).toBe(401);

    await clearAndSet('provider-unavailable');
    await page.goto(cloud+'/en/works/'+work);
    await expect(page.getByRole('heading', {name:'The Moon is a potato'})).toBeVisible();
    await expect(page.getByRole('button', {name:'Withdraw public display'})).toHaveCount(0);

    await clearAndSet('valid-refresh');
    await page.goto(cloud+'/en/works/'+work);
    await page.getByRole('button', {name:'Withdraw public display'}).click();
    // The confirmation is already on screen when the one-hour cookie expires.
    await clearAndSet('valid-refresh');
    const [withdrawn] = await Promise.all([
      page.waitForResponse(response => response.url()===cloud+'/api/v1/works/'+work+'/withdrawals'),
      page.getByRole('button', {name:'Confirm withdrawal'}).click(),
    ]);
    expect(withdrawn.status()).toBe(200);
    expect(withdrawn.request().headers()['if-match']).toBe('"'+revision+'"');
    expect(withdrawn.request().headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page).toHaveURL(cloud+'/en?withdrawn=1');
    expect((await context.cookies(cloud)).find(cookie => cookie.name==='potato_session')?.value).toBe('fresh-access');
    expect((await fetch(cloud+'/api/v1/works/'+work)).status).toBe(404);

    try {
      writeFileSync(control,'pause');
      await expect.poll(async () => (await fetch(origin+'/api/v1/health')).status, {timeout:20000}).toBe(503);
      await clearAndSet('valid-refresh');
      const response = await page.goto(cloud+'/en/rights?receipt='+receipt);
      expect(response?.status()).toBe(200);
      await expect(page.getByText('Your receipt is temporarily unavailable. Reload to check again.')).toBeVisible();
      await expect(page.getByText('Receipt number: '+receipt)).toHaveCount(0);
      await page.getByRole('button', {name:'Submit request'}).click();
      await expect(page).toHaveURL(cloud+'/en/rights?status=unavailable');
      await expect(page.getByText('Temporarily unavailable. Please try again later.')).toBeVisible();
    } finally {
      writeFileSync(control,'resume');
      await expect.poll(async () => (await fetch(origin+'/api/v1/health')).status, {timeout:25000}).toBe(200);
    }
    // The callback regression checks how this destination is derived from the signed cookie.
    await page.goto(cloud+'/en/login?error=oauth&returnTo=%2Fzh%2Frights');
    await expect(page.getByRole('status')).toHaveText('Provider sign-in was interrupted. Use an email code to continue.');
  } finally {
    if (next.exitCode===null && next.signalCode===null) {
      const closed = once(next, 'exit');
      next.kill('SIGTERM');
      await closed;
    }
  }
});
