import {randomUUID} from 'node:crypto';
import {expect} from '@playwright/test';
import {fitsViewport,origin,query,sendCode,test,verifyCode} from './support';

test('appointed administrator edits exact live rates and limits and stops paid calls',async({page,request})=>{
  const endpoint='/api/v1/admin/ai-budget',path='/zh/admin/ai-budget';
  expect((await request.get(endpoint)).status()).toBe(401);
  expect((await request.patch(endpoint,{headers:{origin},data:{enabled:true}})).status()).toBe(401);
  const guest=await request.get(path,{maxRedirects:0});
  expect(guest.status()).toBe(307);
  expect(guest.headers().location).toContain('returnTo=%2Fzh%2Fadmin%2Fai-budget');
  await page.goto('/zh/login');
  const email=randomUUID()+'@example.test';
  await verifyCode(page,await sendCode(page,email));
  const ordinary=await page.request.get(path);
  expect(ordinary.status()).toBe(404);
  expect(await ordinary.text()).not.toContain('input_price_micros_per_million');
  expect((await page.request.get(endpoint)).status()).toBe(403);
  expect((await page.request.patch(endpoint,{headers:{origin,'Idempotency-Key':randomUUID()},data:{enabled:true,expectedRevision:1}})).status()).toBe(403);
  const actor=(await query('select id from auth.users where email=$1',[email])).rows[0].id;
  const original=(await query('select * from public.ai_budget_config where singleton')).rows[0];
  await query('insert into public.ai_budget_admins values($1)',[actor]);
  try {
    await page.setViewportSize({width:320,height:720});
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.goto(path);
    await expect(page.getByRole('heading',{name:'AI 预算管理'})).toBeVisible();
    const toggle=page.getByLabel('允许付费模型调用');
    await toggle.focus();
    if(!await toggle.isChecked()) await page.keyboard.press('Space');
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('计价模型')).toBeFocused();
    const fields={model_id:'potato-local',account_daily_limit:'9',site_token_limit:'9007199254740993',
      site_cost_limit_micros:'7333444',input_price_micros_per_million:'200000',output_price_micros_per_million:'700000',
      max_input_tokens:'2500',max_output_tokens:'150'};
    for(const [key,value] of Object.entries(fields)) await page.locator('input[name="'+key+'"]').fill(value);
    await fitsViewport(page);
    await page.getByRole('button',{name:'保存额度与费率'}).focus();
    await Promise.all([page.waitForEvent('load'),page.keyboard.press('Enter')]);
    await expect(page.getByText('付费调用已按限额启用',{exact:true})).toBeVisible();
    const saved=(await (await page.request.get(endpoint)).json()).data;
    for(const [k,v] of Object.entries(fields)) expect(String(saved[k])).toBe(v);
    expect(saved.revision).toBe(original.revision+1);
    await page.setViewportSize({width:390,height:844});
    await fitsViewport(page);
    await page.goto('/en/admin/ai-budget');
    await expect(page.getByRole('heading',{name:'AI budget'})).toBeVisible();
    await page.setViewportSize({width:1280,height:800});
    await fitsViewport(page);
    await Promise.all([page.waitForEvent('load'),page.getByRole('button',{name:'Disable paid calls now'}).click()]);
    await expect(page.getByText('Paid calls paused',{exact:true})).toBeVisible();
    const stopped=(await (await page.request.get(endpoint)).json()).data;
    expect(stopped.enabled).toBe(false);
    expect(stopped.revision).toBe(saved.revision+1);
    await query('delete from public.ai_budget_admins where account_id=$1',[actor]);
    expect((await page.request.get(endpoint)).status()).toBe(403);
    expect((await page.request.get(path)).status()).toBe(404);
  } finally {
    await query('delete from public.ai_budget_admins where account_id=$1',[actor]);
    const entries=Object.entries(original).filter(([key])=>key!=='singleton');
    await query('update public.ai_budget_config set '+entries.map(([key],i)=>key+'=$'+(i+1)).join(',')+
      ' where singleton',entries.map(([,value])=>value));
  }
});
