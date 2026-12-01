import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pool,requireLocalDatabase} from '../src/server/db';
import {readBudgetForAdmin,updateBudgetForAdmin,type BudgetConfig} from '../src/server/ai-budget-admin';
import {authReturnPath} from '../src/server/auth';
import {WorkError} from '../src/server/works';

const admin=randomUUID(),regular=randomUUID();
const run=promisify(execFile);
let initial:BudgetConfig;
before(async()=>{
  requireLocalDatabase();
  for(const actor of [admin,regular]) {
    await pool().query('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
  }
  await pool().query('insert into public.ai_budget_admins(account_id) values($1)',[admin]);
  initial=await readBudgetForAdmin(admin);
});
after(async()=>{
  try {
    if(initial) {
      const entries=Object.entries(initial);
      await pool().query('update public.ai_budget_config set '+entries.map(([key],i)=>key+'=$'+(i+1)).join(',')+
        ' where singleton',entries.map(([,value])=>value));
    }
  } finally { await pool().end(); }
});
const denies=(status:number)=>(e:unknown)=>e instanceof WorkError&&e.status===status;

test('admin roster, revision preconditions and replay protect live prices and limits',async()=>{
  assert.equal(initial.account_daily_limit,15);
  assert.equal(initial.enabled,false);
  assert.equal(initial.site_cost_limit_micros,'0');
  await assert.rejects(readBudgetForAdmin(regular),denies(403));
  await assert.rejects(updateBudgetForAdmin(regular,randomUUID(),{enabled:true}),denies(403));
  assert.equal(authReturnPath('zh','/en/admin/ai-budget'),'/en/admin/ai-budget');
  assert.equal(authReturnPath('zh','/en/admin/ai-budget/extra'),'/zh/compose');
  const key=randomUUID(),body={expectedRevision:initial.revision,enabled:true,model_id:'potato-local',
    account_daily_limit:6,site_token_limit:'9007199254740993',site_cost_limit_micros:'9223372036854775807',
    max_input_tokens:2048,max_output_tokens:180,input_price_micros_per_million:375000,output_price_micros_per_million:1250000};
  await assert.rejects(updateBudgetForAdmin(admin,randomUUID(),{enabled:false}),denies(428));
  await assert.rejects(updateBudgetForAdmin(admin,randomUUID(),body,new Headers({'if-match':'"99999"'})),denies(400));
  for(const bad of [{site_cost_limit_micros:-1},{account_daily_limit:1.3},{site_token_limit:'9223372036854775808'},
    {max_input_tokens:'2147483648'},{site_token_limit:9007199254740992},{roster:regular},{model_id:'model\ntext'}]) {
    await assert.rejects(updateBudgetForAdmin(admin,randomUUID(),{expectedRevision:initial.revision,...bad}),denies(422));
  }
  const first=await updateBudgetForAdmin(admin,key,body);
  assert.equal(first.status,200);
  const replay=await updateBudgetForAdmin(admin,key,{...body,input_price_micros_per_million:'375000'});
  assert.equal(replay.operationId,first.operationId);
  await assert.rejects(updateBudgetForAdmin(admin,key,{...body,enabled:false}),denies(409));
  let current=await readBudgetForAdmin(admin);
  assert.deepEqual(current,{revision:initial.revision+1,enabled:true,model_id:'potato-local',
    account_daily_limit:6,site_token_limit:'9007199254740993',site_cost_limit_micros:'9223372036854775807',
    input_price_micros_per_million:'375000',output_price_micros_per_million:'1250000',
    max_input_tokens:2048,max_output_tokens:180});
  const updates=await Promise.all([3,4].map(count=>updateBudgetForAdmin(admin,randomUUID(),{account_daily_limit:count},
    new Headers({'if-match':'"'+current.revision+'"'}))));
  assert.deepEqual(updates.map(r=>r.status).sort(),[200,412]);
  current=await readBudgetForAdmin(admin);
  assert.equal(current.revision,initial.revision+2);
  await pool().query('delete from public.ai_budget_admins where account_id=$1',[admin]);
  try { await assert.rejects(updateBudgetForAdmin(admin,key,body),denies(403)); }
  finally { await pool().query('insert into public.ai_budget_admins values ($1)',[admin]); }
});

test('maintenance CLI uses the same roster, exact integer parsing, revision and emergency disable',async()=>{
  const cli=(actor:string,...args:string[])=>run(process.execPath,['--import','tsx','scripts/ai-budget.ts',...args],{
    env:{...process.env,POTATO_ADMIN_ID:actor},
  });
  await assert.rejects(cli(regular,'show'),(error:unknown)=>String(error).includes('BUDGET_ADMIN_REQUIRED'));
  const before=JSON.parse((await cli(admin,'show')).stdout) as BudgetConfig;
  const dir=await mkdtemp(join(tmpdir(),'potato-budget-cli-'));
  try {
    const input=join(dir,'rates.json');
    await writeFile(input,JSON.stringify({enabled:true,account_daily_limit:7,site_cost_limit_micros:'9999999999999999'}));
    assert.equal(JSON.parse((await cli(admin,'set',String(before.revision),randomUUID(),input)).stdout).status,200);
    const set=await readBudgetForAdmin(admin);
    assert.equal(set.account_daily_limit,7);
    assert.equal(set.site_cost_limit_micros,'9999999999999999');
    assert.equal(set.enabled,true);
    assert.equal(JSON.parse((await cli(admin,'disable',String(set.revision),randomUUID())).stdout).status,200);
    assert.equal((await readBudgetForAdmin(admin)).enabled,false);
  } finally { await rm(dir,{recursive:true,force:true}); }
});

test('budget config and administrator roster have zero policies and no browser-role data privileges',async()=>{
  const client=await pool().connect();
  try {
    await client.query('begin');
    for(const role of ['anon','authenticated']) {
      if(!(await client.query('select 1 from pg_roles where rolname=$1',[role])).rowCount) await client.query('create role '+role);
    }
    for(const table of ['ai_budget_admins','ai_budget_config']) {
      assert.equal((await client.query('select relrowsecurity from pg_class where oid=$1::regclass',['public.'+table])).rows[0].relrowsecurity,true);
      assert.equal((await client.query("select 1 from pg_policies where schemaname='public' and tablename=$1",[table])).rowCount,0);
      for(const role of ['public','anon','authenticated']) {
        assert.equal((await client.query("select has_table_privilege($1,$2,'select,insert,update,delete,truncate') as allowed",
          [role,'public.'+table])).rows[0].allowed,false);
      }
    }
    await assert.rejects(client.query("insert into public.ai_budget_admins values ('71d03000-0000-4000-9000-000000000001')"),{code:'23514'});
  } finally { await client.query('rollback'); client.release(); }
});
