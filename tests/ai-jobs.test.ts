import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {after,beforeEach,test} from 'node:test';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createDuo,setGrant} from '../src/server/grants';
import {requestInscription} from '../src/server/ai-jobs';
import {completeInscription,localAiTransport,prepareCompletion} from '../src/server/ai-provider';
import {createShrine,getShrine} from '../src/server/shrine';
import {getOperation,mutateWork,getWork} from '../src/server/works';

const sql=(query:string,values:unknown[]=[])=>pool().query(query,values);
const key=()=>randomUUID();
beforeEach(async()=>{
  requireLocalDatabase();
  await sql(`update public.ai_budget_config set enabled=true,model_id='potato-local',revision=revision+1,
    account_daily_limit=15, site_token_limit=100000000,site_cost_limit_micros=100000000,max_input_tokens=4096,
    max_output_tokens=256,input_price_micros_per_million=375001,output_price_micros_per_million=1500123`);
});
after(async()=>{await sql('update public.ai_budget_config set enabled=false, revision=revision+1');await pool().end();});

async function fixture() {
  const actors=[key(),key()];
  const sentences:string[]=[];
  for(const [i,actor] of actors.entries()) {
    await sql('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
    const result=await mutateWork(actor,key(),{kind:'publish',body:{locale:'zh',subject:'月亮',reason:'圆圆的',
      conclusion:i?'我在午休才熟':'月亮也长芽',credit:i?'阿乙':'阿甲',displayConsent:true}});
    sentences.push(result.data!.versionId!);
  }
  await sql(`insert into public.reference_edges(from_version_id,to_version_id,kind,detail,author_id)
    values($1,$2,'reply','补一段时间',$3)`,[sentences[1],sentences[0],actors[1]]);
  const object=(await createDuo(actors[0],key(),{kind:'duo',sentenceVersionIds:sentences})).data!.id;
  const consent=(i:number,state:'granted'|'withdrawn',revision?:number)=>setGrant(actors[i],key(),sentences[i],object,'ai_submit',
    {state},new Headers(revision?{'if-match':'"'+revision+'"'}:{'if-none-match':'*'}));
  for (const i of [0,1]) assert.equal((await consent(i,'granted')).status,200);
  const body={mode:'duo_inscription',locale:'zh',useObjectId:object,sentenceVersionIds:sentences};
  const request=(options:Parameters<typeof requestInscription>[3]={},id=key(),actor=actors[0])=>
    requestInscription(actor,id,body,options);
  return {request,body,actors,consent};
}

test('both authors consent, SDK sends only approved quotes and locale; same intent dispatches once and becomes unreadable on revocation',async()=>{
  const f=await fixture(),id=key(),calls:Record<string,unknown>[]=[];
  let release!:()=>void,start!:()=>void;
  const ready=new Promise<void>(resolve=>{start=resolve;});
  const gate=new Promise<void>(resolve=>{release=resolve;});
  const transport:typeof fetch=async(...args)=>{start();await gate;return localAiTransport('normal',body=>calls.push(body))(...args);};
  const first=f.request({transport},id);
  await ready;
  try {
    const duplicate=await f.request({transport},id);
    assert.equal(duplicate.status,202);
    assert.equal(duplicate.data?.state,'pending');
    const inFlight=await getOperation(f.actors[0],duplicate.operationId);
    assert.equal(inFlight.state,'pending');
    assert.equal(inFlight.retryable,false);
    // Simulate a worker that stopped responding after dispatch. Even beyond the deadline
    // retries cannot take over, while a late definitive receipt may still settle this same call.
    await sql("update public.operation_intents set lease_until=now()-interval '1 second' where id=$1",[duplicate.operationId]);
    const overdue=await getOperation(f.actors[0],duplicate.operationId);
    assert.equal(overdue.state,'reconciling');
    assert.equal(overdue.retryable,false);
    assert.equal((await f.request({transport},id)).data?.state,'reconciling');
    await assert.rejects(requestInscription(f.actors[0],id,{...f.body,locale:'en'}),{code:'INTENT_MISMATCH'});
    await assert.rejects(getOperation(f.actors[1],duplicate.operationId),{code:'NOT_FOUND'});
  } finally {release();}
  const success=await first;
  assert.equal(success.status,201);
  assert.equal(success.data?.isAi,true);
  assert.equal((await f.request({},id)).data?.id,success.data?.id);
  assert.equal(calls.length,1);
  const messages=calls[0].messages as {role:string;content:string}[];
  const user=JSON.parse(messages[1].content);
  assert.deepEqual(Object.keys(user).sort(),['language','quotes']);
  assert.deepEqual(user.quotes.sort((a:{credit:string},b:{credit:string})=>a.credit.localeCompare(b.credit)),
    [{text:'月亮也长芽',credit:'阿甲'},{text:'我在午休才熟',credit:'阿乙'}].sort((a,b)=>a.credit.localeCompare(b.credit)));
  for(const secret of [...f.actors,...f.body.sentenceVersionIds,f.body.useObjectId,'example.test']) assert.ok(!JSON.stringify(calls).includes(secret));
  const {rows:[r]}=await sql('select * from public.ai_reservations where operation_id=$1',[success.operationId]);
  assert.equal(r.state,'settled');
  assert.ok(Number(r.actual_cost_micros)<Number(r.reserved_cost_micros));
  assert.equal(BigInt(r.actual_cost_micros),(BigInt(r.actual_input)*375001n+BigInt(r.actual_output)*1500123n+999999n)/1000000n);
  assert.equal((await f.consent(1,'withdrawn',1)).status,200);
  assert.equal((await f.request({},id)).status,410);
  assert.equal((await getOperation(f.actors[0],success.operationId)).result,undefined);
});

test('15 charged calls, 16th 429 has stable next UTC midnight and no additional reservation',async()=>{
  const f=await fixture();
  for(let n=1;n<=15;n++) assert.equal((await f.request()).status,201,'generation '+n);
  const idem=key();
  const limited=await f.request({},idem);
  assert.equal(limited.status,429);
  assert.equal(limited.code,'AI_ACCOUNT_LIMIT');
  assert.match(limited.resetAt!,/T00:00:00\.000Z$/);
  assert.ok(Date.parse(limited.resetAt!)>Date.now());
  assert.equal((await f.request({},idem)).resetAt,limited.resetAt);
  const ledger=await sql('select used,reserved from public.account_ai_day where account_id=$1',[f.actors[0]]);
  assert.deepEqual(ledger.rows,[{used:15,reserved:0}]);
});

test('duo and shrine share the same UTC 15 calls and site ceiling; a site refusal leaves private history and human works readable',async()=>{
  const f=await fixture(),actor=f.actors[0];
  const duo=await f.request();
  assert.equal(duo.status,201);
  const session=await createShrine(actor,key(),{kind:'shrine',mode:'response',locale:'en',text:'A small story, please.',credit:'Archivist'});
  const id=session.data!.id,q=(await getShrine(id,actor))!.parts[0].versionId;
  await setGrant(actor,key(),q,id,'ai_submit',{state:'granted'},new Headers({'if-none-match':'*'}));
  const body={mode:'response',locale:'en',useObjectId:id,sentenceVersionIds:[q]};
  const request=()=>requestInscription(actor,key(),body);
  const first=await request();
  assert.equal(first.status,201);
  for(const col of ['site_token_limit','site_cost_limit_micros'] as const) {
    await sql('update public.ai_budget_config set '+col+'=1,revision=revision+1');
    assert.equal((await request()).code,'AI_SITE_LIMIT');
    assert.equal((await f.request()).code,'AI_SITE_LIMIT');
    assert.equal((await getShrine(id,actor))!.parts[1].live,true);
    const work=(await sql('select work_id from public.content_versions where id=$1',[f.body.sentenceVersionIds[0]])).rows[0];
    assert.ok(await getWork(work.work_id));
    await sql('update public.ai_budget_config set '+col+'=100000000,revision=revision+1');
  }
  for(let n=3;n<=15;n++) assert.equal((await request()).status,201);
  assert.equal((await request()).code,'AI_ACCOUNT_LIMIT');
  assert.equal((await f.request()).status,429);
  assert.deepEqual((await sql('select used,reserved from public.account_ai_day where account_id=$1',[actor])).rows,[{used:15,reserved:0}]);
});

for(const column of ['site_token_limit','site_cost_limit_micros']) {
  test('two accounts compete for the final site reservation against '+column,async()=>{
    const f=await fixture();
    const token=column==='site_token_limit';
    const {rows:[s]}=await sql(`select coalesce((select ${token?'used_tokens+reserved_tokens':'used_cost_micros+reserved_cost_micros'} from public.site_ai_day
      where budget_day=(now() at time zone 'UTC')::date),0) as already`);
    const ceiling=token?4352n:(4096n*375001n+256n*1500123n+999999n)/1000000n;
    await sql('update public.ai_budget_config set '+column+'=$1,revision=revision+1',[BigInt(s.already)+ceiling]);
    let calls=0;
    const options={transport:localAiTransport('normal',()=>calls++)};
    const results=await Promise.all(f.actors.map(actor=>f.request(options,key(),actor)));
    assert.deepEqual(results.map(r=>r.status).sort(),[201,503]);
    assert.equal(results.find(r=>r.status===503)?.code,'AI_SITE_LIMIT');
    assert.equal(calls,1);
  });
}
test('a dispatch checks grants again after reservation, releases once, and a later re-grant cannot revive the old receipt',async()=>{
  const f=await fixture(),id=key();let calls=0;
  const denied=await f.request({beforeDispatch:async()=>{assert.equal((await f.consent(1,'withdrawn',1)).status,200);},
    transport:localAiTransport('normal',()=>calls++)},id);
  assert.equal(denied.code,'AI_GRANT_REQUIRED');
  assert.equal(calls,0);
  assert.deepEqual((await sql(`select r.state,d.reserved,d.used from public.ai_reservations r join public.account_ai_day d using(account_id,budget_day)
    where operation_id=$1`,[denied.operationId])).rows,[{state:'released',reserved:0,used:0}]);
  assert.equal((await f.consent(1,'granted',2)).status,200);
  assert.equal((await f.request({},id)).status,409);
  const during=await f.request({transport:async(...args)=>{
    await f.consent(1,'withdrawn',3);
    return localAiTransport()(...args);
  }});
  assert.equal(during.code,'AI_GRANT_REQUIRED');
  assert.equal(during.data,undefined);
  assert.equal((await sql('select state from public.ai_reservations where operation_id=$1',[during.operationId])).rows[0].state,'settled');
});

test('timeout freezes personal and worst-case site budget, after lease expiry retries never redispatch',async()=>{
  const f=await fixture(),id=key();let calls=0;
  const options={transport:localAiTransport('timeout',()=>calls++)};
  const unknown=await f.request(options,id);
  assert.equal(unknown.status,202);
  assert.equal(unknown.data?.state,'reconciling');
  await sql("update public.operation_intents set lease_until=now()-interval '1 day' where id=$1",[unknown.operationId]);
  for(let i=0;i<2;i++) assert.equal((await f.request(options,id)).data?.state,'reconciling');
  assert.equal(calls,1);
  assert.equal((await getOperation(f.actors[0],unknown.operationId)).retryable,false);
  const {rows:[r]}=await sql(`select r.state,r.reserved_tokens,r.reserved_cost_micros,d.reserved,d.used from public.ai_reservations r
    join public.account_ai_day d using(account_id,budget_day) where operation_id=$1`,[unknown.operationId]);
  assert.equal(r.state,'dispatched');
  assert.deepEqual([r.reserved,r.used,r.reserved_tokens],[1,0,'4352']);
  assert.ok(BigInt(r.reserved_cost_micros)>0n);
});

test('local provider confirms 429/503 preflight refusal and refunds; known paid but rejected output still settles',async()=>{
  const f=await fixture();let calls=0;
  for(const scenario of ['429','503'] as const) {
    const r=await f.request({transport:localAiTransport(scenario,()=>calls++)});
    assert.equal(r.code,'AI_UPSTREAM_UNAVAILABLE');
    assert.equal(r.status,503);
    assert.equal((await sql('select state from public.ai_reservations where operation_id=$1',[r.operationId])).rows[0].state,'released');
  }
  assert.equal(calls,2);
  const rejected=await f.request({transport:async()=>Response.json({id:'completion-1',usage:{
    prompt_tokens:110,completion_tokens:4,total_tokens:114},choices:[{finish_reason:'stop',message:{content:'[DECLINE]'}}]})});
  assert.equal(rejected.code,'AI_OUTPUT_REJECTED');
  assert.deepEqual((await sql('select used,reserved from public.account_ai_day where account_id=$1',[f.actors[0]])).rows,[{used:1,reserved:0}]);
});

test('pre-dispatch config changes release an old reservation; invalid price, model or input envelope cannot reach transport',async()=>{
  const f=await fixture();let calls=0;
  const transport=localAiTransport('normal',()=>calls++);
  const blocked=await f.request({transport,beforeDispatch:async()=>{
    await sql('update public.ai_budget_config set enabled=false,revision=revision+1');
  }});
  assert.equal(blocked.code,'AI_BUDGET_CLOSED');
  assert.equal((await sql('select state from public.ai_reservations where operation_id=$1',[blocked.operationId])).rows[0].state,'released');
  for(const [settings,code] of [
    ['enabled=true,site_token_limit=0','AI_BUDGET_CLOSED'],
    ['site_token_limit=100000000,input_price_micros_per_million=0','AI_BUDGET_CLOSED'],
    ["input_price_micros_per_million=1,model_id='unknown'","AI_BUDGET_CLOSED"],
    ["model_id='potato-local',max_input_tokens=2",'AI_INPUT_LIMIT'],
  ]) {
    await sql('update public.ai_budget_config set '+settings+',revision=revision+1');
    assert.equal((await f.request({transport})).code,code);
  }
  assert.equal(calls,0);
});

test('an expired, never-dispatched lease recovers its one reservation and settles against the original UTC day',async()=>{
  const f=await fixture(),id=key();
  await assert.rejects(f.request({beforeDispatch:async()=>{throw Error('simulated process exit before dispatch');}},id),/simulated/);
  // Advance the test fixture across a UTC boundary. Move this reservation and its exact held amounts
  // together so today's shared counters (including other completed/reconciling jobs) remain intact.
  const db=await pool().connect();
  try {
    await db.query('begin');
    const {rows:[r]}=await db.query(`select r.*,budget_day::text as today,(budget_day-1)::text as yesterday from public.ai_reservations r
      join public.operation_intents i on i.id=r.operation_id where i.account_id=$1 and i.intent_key=$2`,[f.actors[0],id]);
    await db.query('insert into public.account_ai_day(account_id,budget_day,reserved) values($1,$2,1)',[f.actors[0],r.yesterday]);
    await db.query('update public.account_ai_day set reserved=reserved-1 where account_id=$1 and budget_day=$2',[f.actors[0],r.today]);
    await db.query(`insert into public.site_ai_day(budget_day,reserved_tokens,reserved_cost_micros) values($1,$2,$3)
      on conflict(budget_day) do update set reserved_tokens=site_ai_day.reserved_tokens+excluded.reserved_tokens,
      reserved_cost_micros=site_ai_day.reserved_cost_micros+excluded.reserved_cost_micros`,[r.yesterday,r.reserved_tokens,r.reserved_cost_micros]);
    await db.query(`update public.site_ai_day set reserved_tokens=reserved_tokens-$2,reserved_cost_micros=reserved_cost_micros-$3
      where budget_day=$1`,[r.today,r.reserved_tokens,r.reserved_cost_micros]);
    await db.query('update public.ai_reservations set budget_day=$2 where operation_id=$1',[r.operation_id,r.yesterday]);
    await db.query("update public.operation_intents set lease_until=now()-interval '1 second' where id=$1",[r.operation_id]);
    await db.query('commit');
  }catch(error){await db.query('rollback');throw error;}finally{db.release();}
  assert.equal((await f.request({},id)).status,201);
  assert.deepEqual((await sql('select used,reserved from public.account_ai_day where account_id=$1 order by budget_day',[f.actors[0]])).rows,
    [{used:1,reserved:0},{used:0,reserved:0}]);
});

test('official SDK posts the bounded Chat Completions contract over loopback HTTP with no provider credentials',async()=>{
  let calls=0,path='',verb='',payload:Record<string,unknown>={};
  const server=createServer(async(req,res)=>{
    calls++;path=req.url!;verb=req.method!;
    const chunks:Buffer[]=[];
    for await(const chunk of req) chunks.push(chunk as Buffer);
    payload=JSON.parse(Buffer.concat(chunks).toString());
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({id:'local-httpsim',choices:[{finish_reason:'stop',message:{content:'两枚芽眼隔着相纸说晚安。'}}],
      usage:{prompt_tokens:120,completion_tokens:24,total_tokens:144}}));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const address=server.address();
    assert.ok(address && typeof address!=='string');
    const transport:typeof fetch=(url,init)=>fetch(new URL(new URL(String(url)).pathname,'http://127.0.0.1:'+address.port),init);
    const params=prepareCompletion('zh',[{text:'晚安',credit:'阿甲'},{text:'种两颗芽眼',credit:'阿乙'}],'potato-local',4096,256);
    const result=await completeInscription(params,transport);
    assert.deepEqual([calls,verb,path],[1,'POST','/v1/chat/completions']);
    assert.deepEqual(payload,params);
    assert.deepEqual(result,{kind:'completed',text:'两枚芽眼隔着相纸说晚安。',input:120,output:24,reference:'local-httpsim'});
  } finally {await new Promise<void>((resolve,reject)=>server.close(err=>err?reject(err):resolve()));}
});

test('billable usage beyond the promised envelope freezes the call and opens the breaker only on its original configuration',async()=>{
  const f=await fixture();
  const over:typeof fetch=async()=>Response.json({id:'beyond-limit',usage:{prompt_tokens:4100,completion_tokens:1,total_tokens:4101},
    choices:[{finish_reason:'stop',message:{content:'两颗芽眼。'}}]});
  const r=await f.request({transport:over});
  assert.equal(r.data?.state,'reconciling');
  assert.equal((await sql('select enabled from public.ai_budget_config')).rows[0].enabled,false);
  assert.equal((await sql('select state,provider_ref from public.ai_reservations where operation_id=$1',[r.operationId])).rows[0].provider_ref,'beyond-limit');
  assert.equal((await f.request()).code,'AI_BUDGET_CLOSED');
  await sql('update public.ai_budget_config set enabled=true,revision=revision+1');
  const again=await f.request({transport:async(...args)=>{
    await sql('update public.ai_budget_config set max_input_tokens=4200,revision=revision+1');
    return over(...args);
  }});
  assert.equal(again.data?.state,'reconciling');
  assert.equal((await sql('select enabled from public.ai_budget_config')).rows[0].enabled,true);
});

test('personal identifiers, IPv6 and unlabeled location pairs in either authorized input field do not enter the SDK payload',()=>{
  for(const value of ['example@potato.test','192.0.2.1','fe80::1%en0','[2001:db8:123::9]',
    '121.4737，31.2304','-33.865143 151.209900','51.00, -1.00','Latitude: 39.9']) {
    for(const field of ['credit','text']) {
      assert.throws(()=>prepareCompletion('zh',[{text:'午休才熟',credit:'乙',[field]:value}],'potato-local',4096,256),{code:'AI_INPUT_PRIVATE'});
    }
  }
});

test('a new HTTP-style request returns a durable 202 before deferred dispatch, a duplicate schedules no task, and a rejection stays immediate',async()=>{
  const f=await fixture(),id=key(),tasks:(()=>Promise<void>)[]=[];
  const schedule=(task:()=>Promise<void>)=>{tasks.push(task);};
  let calls=0;
  const options={schedule,transport:localAiTransport('normal',()=>calls++)};
  const accepted=await f.request(options,id);
  assert.equal(accepted.status,202);
  assert.equal(accepted.data?.state,'pending');
  assert.equal((await f.request(options,id)).operationId,accepted.operationId);
  assert.deepEqual([tasks.length,calls],[1,0]);
  assert.equal((await sql('select state from public.ai_reservations where operation_id=$1',[accepted.operationId])).rows[0].state,'reserved');
  await tasks[0]();
  const complete=await getOperation(f.actors[0],accepted.operationId);
  assert.deepEqual([complete.status,complete.state,calls],[201,'succeeded',1]);
  await f.consent(1,'withdrawn',1);
  const denied=await f.request(options);
  assert.equal(denied.code,'AI_GRANT_REQUIRED');
  assert.deepEqual([tasks.length,calls],[1,1]);
});
