import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,beforeEach,test} from 'node:test';
import {requestInscription} from '../src/server/ai-jobs';
import {localAiTransport,privateDetail,providerReady} from '../src/server/ai-provider';
import {pool,requireLocalDatabase} from '../src/server/db';
import {setGrant} from '../src/server/grants';
import {createShrine,getShrine,getShrineByWork,publishShrine,type ShrineMode,type ShrineConditions} from '../src/server/shrine';
import {getOperation,type Locale} from '../src/server/works';

const sql=(query:string,values:unknown[]=[])=>pool().query(query,values);
beforeEach(async()=>{
  requireLocalDatabase();
  await sql(`update public.ai_budget_config set enabled=true,model_id='potato-local',revision=revision+1,
    account_daily_limit=15,site_token_limit=100000000,site_cost_limit_micros=100000000,max_input_tokens=8192,
    max_output_tokens=2048,input_price_micros_per_million=375001,output_price_micros_per_million=1500123`);
});
after(async()=>{await sql('update public.ai_budget_config set enabled=false,revision=revision+1');await pool().end();});

async function fixture(mode:ShrineMode,text:string,locale:Locale='zh',conditions?:ShrineConditions) {
  const actor=randomUUID(),credit='私下的记录人';
  await sql('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
  const created=await createShrine(actor,randomUUID(),{kind:'shrine',mode,text,credit,locale,...(conditions?{conditions}:{})});
  assert.equal(created.status,201);
  const id=created.data!.id, q=(await getShrine(id,actor))!.parts[0].versionId;
  async function grant() {
    assert.equal((await setGrant(actor,randomUUID(),q,id,'ai_submit',{state:'granted'},new Headers({'if-none-match':'*'}))).status,200);
  }
  function request(target=locale,options:Parameters<typeof requestInscription>[3]={},key=randomUUID()) {
    return requestInscription(actor,key,{mode,locale:target,useObjectId:id,sentenceVersionIds:[q]},options);
  }
  return {actor,credit,id,q,grant,request};
}

test('standalone story and both translation directions use the question only after opt-in, with immutable provenance',async()=>{
  for(const [mode,source,target,text,answer] of [
    ['response','zh','zh','用 1, 2 个土豆讲一个小故事','小土豆'],
    ['response','zh','zh','请给我一则判词','判词'],
    ['translation','zh','en','这锅还夹生','undercooked'],
    ['translation','en','zh','This pot is still half-baked.','夹生'],
  ] as const) {
    const f=await fixture(mode,text,source);
    const requests:Record<string,unknown>[]=[];
    const options={transport:localAiTransport('normal',body=>requests.push(body))};
    assert.equal((await f.request(target,options)).code,'AI_GRANT_REQUIRED');
    assert.equal(requests.length,0);
    await f.grant();
    if(mode==='translation') assert.equal((await f.request(source,options)).code,'AI_TRANSLATION_LANGUAGE');
    const ok=await f.request(target,options);
    assert.equal(ok.status,201);
    assert.equal(requests.length,1);
    const prompt=JSON.parse((requests[0].messages as {content:string}[])[1].content);
    assert.deepEqual(prompt,{mode,language:target,sourceLanguage:source,question:text});
    const current=(await getShrine(f.id,f.actor))!;
    assert.equal(current.state,'private');
    const [question,ai]=current.parts;
    assert.deepEqual([question.locale,question.credit,ai.locale,ai.stampCode,ai.isAi,ai.credit],[source,f.credit,target,'fiction',true,'土豆神']);
    assert.match(ai.text,new RegExp(answer));
    assert.equal((await sql('select source_version_id from public.content_versions where id=$1',[ai.versionId])).rows[0].source_version_id,f.q);
  }
});

test('missing conditions, impossible equipment, and unsupported claims return a stable receipt with no model or ledger charge',async()=>{
  const runs=[
    {mode:'recipe',text:'请卜菜',conditions:{equipment:'一口平底锅',servings:2},code:'AI_RECIPE_MISSING_FIELDS'},
    {mode:'recipe',text:'只有生土豆',conditions:{ingredients:'生土豆',equipment:'只有刀，没有可用加热设备',minutes:20,servings:2},code:'AI_RECIPE_NO_HEAT'},
    {mode:'recipe',text:'What could I make?',conditions:{ingredients:'2 raw potatoes',equipment:'no heating equipment',minutes:20,servings:2},code:'AI_RECIPE_NO_HEAT'},
    {mode:'recipe',text:'How can I reheat leftovers?',conditions:{ingredients:'cooked potatoes',equipment:'no heating equipment',minutes:20,servings:2},code:'AI_RECIPE_UNAVAILABLE'},
    {mode:'fact',text:'马铃薯可以治愈糖尿病吗？',code:'AI_SOURCE_UNAVAILABLE'},
    {mode:'fact',text:'火星上的绿洲有多少株马铃薯？',code:'AI_SOURCE_UNAVAILABLE'},
  ] as const;
  for(const run of runs) {
    const f=await fixture(run.mode,run.text,'zh','conditions' in run?run.conditions:undefined);
    await f.grant();
    const key=randomUUID();let calls=0;
    const options={transport:localAiTransport('normal',()=>calls++)};
    const result=await f.request('zh',options,key);
    const receipt=await getOperation(f.actor,result.operationId);
    assert.equal(result.status,422);
    assert.equal(result.code,run.code);
    assert.equal(receipt.code,run.code);
    assert.equal((await f.request('zh',options,key)).code,run.code);
    if(run.code==='AI_RECIPE_MISSING_FIELDS') {
      assert.deepEqual(result.missingFields,['ingredients','minutes']);
      assert.deepEqual(receipt.missingFields,result.missingFields);
    }
    assert.equal(calls,0);
    assert.equal((await sql('select * from public.ai_reservations where operation_id=$1',[result.operationId])).rowCount,0);
    assert.equal((await sql('select * from public.account_ai_day where account_id=$1',[f.actor])).rowCount,0);
  }
});

test('structured two-serving recipe and bilingual botanical facts can be published without any free text in their model request or result',async()=>{
  const marker='我的秘密茶柜第三层';
  for(const locale of ['en','zh'] as const) {
    for(const mode of ['recipe','fact'] as const) {
      const f=await fixture(mode,marker+(mode==='fact'?'：番茄和马铃薯是同属茄属吗？':''),'zh',
        mode==='recipe'?{ingredients:'土豆、盐、油',equipment:'没有烤箱，只有一口平底锅',servings:2,minutes:25}:undefined);
      await f.grant();
      const requests:Record<string,unknown>[]=[];
      const r=await f.request(locale,{transport:localAiTransport('normal',b=>requests.push(b))});
      assert.equal(r.status,201,r.code);
      const ai=(await getShrine(f.id,f.actor))!.parts[1];
      assert.equal(ai.independent,true);
      assert.equal(ai.isAi,true);
      assert.equal(ai.locale,locale);
      assert.ok([marker,f.credit,f.id,f.actor,f.q].every(s=>!JSON.stringify(requests).includes(s)));
      assert.ok(!JSON.stringify(ai).includes(marker));
      if(mode==='recipe') {
        assert.equal(ai.stampCode,'ai_recipe');
        assert.equal(ai.recipe!.servings,2);
        assert.match(ai.recipe!.name,/平底锅|Skillet/);
        assert.ok(ai.recipe!.minutes<=25 && ai.recipe!.minutes>0);
        assert.ok(ai.recipe!.steps.length>=2 && ai.recipe!.ingredients.some(i=>/\d/.test(i)));
      } else {
        assert.equal(ai.stampCode,'sourced_fact');
        assert.equal(ai.claims!.length,2);
        for(const claim of ai.claims!) {
          assert.equal(claim.locale,'en'); // Both genus claims cite the English NC State taxonomy pages.
          assert.match(claim.text,/Solanum/);
          assert.match(claim.url,/^https:\/\/(plants.ces.ncsu.edu|www.iplant.cn)\//);
          assert.ok(claim.title&&claim.sourceId);
        }
      }
    }
  }
});

test('reviewed and free-form recipes respect exact potato stock, equipment and time, including independent validation of provider output',async()=>{
  for(const [ingredients,equipment,locale,expected,independent] of [
    ['只有 50 克土豆','没有烤箱，只有一口平底锅','zh','50 克',true],
    ['2 raw potatoes, salt','no oven, only a pan','en','2 fresh potatoes',true],
    ['50 g potatoes, parsley','pan','en','50 g fresh potatoes',true],
    ['土豆和鸡蛋','平底锅','zh','360 克',true],
  ] as const) {
    const f=await fixture('recipe','Private note',locale,{ingredients,equipment,minutes:20,servings:2});
    await f.grant();
    assert.equal((await f.request(locale)).status,201);
    const [_,ai]=(await getShrine(f.id,f.actor))!.parts;
    assert.equal(ai.independent,independent);
    assert.ok(ai.recipe!.ingredients.some(i=>i.includes(expected)));
    assert.match(ai.recipe!.name,/Skillet|平底锅/);
    assert.ok(ai.recipe!.minutes<=20);
    const record=(await getShrine(f.id,f.actor))!;
    assert.equal((await publishShrine(f.actor,randomUUID(),f.id,{sentenceVersionIds:[ai.versionId],
      expectedRevision:record.revision,versionId:record.versionId})).status,200);
    const publicView=await getShrineByWork(record.workId);
    assert.deepEqual(publicView!.parts.map(p=>p.versionId),[ai.versionId]);
    assert.ok(!JSON.stringify(publicView).includes('Private note'));
  }
  const custom=await fixture('recipe','Private note','en',{ingredients:'50 g potatoes, kumara',equipment:'pan',minutes:20,servings:2});
  await custom.grant();
  for(const amount of [50,360]) {
    const recipe={name:'Warm potato bites',minutes:18,servings:2,ingredients:[amount+' g fresh potatoes','200 ml water'],
      steps:['Wash and peel the potatoes, slice thinly.','Simmer covered in the pan until tender, then drain.']};
    const result=await custom.request('en',{transport:async()=>Response.json({id:'paid-test',usage:{prompt_tokens:75,completion_tokens:20,total_tokens:95},
      choices:[{finish_reason:'stop',message:{content:JSON.stringify(recipe)}}]})});
    if(amount===50) {
      assert.equal(result.status,201);
      assert.equal((await getShrine(custom.id,custom.actor))!.parts[1].independent,false);
    } else assert.equal(result.code,'AI_RECIPE_UNAVAILABLE');
  }
  const f=await fixture('recipe','Too short','en',{ingredients:'potatoes',equipment:'oven',minutes:5,servings:2});
  await f.grant();
  let calls=0;
  assert.equal((await f.request('en',{transport:localAiTransport('normal',()=>calls++)})).code,'AI_RECIPE_UNAVAILABLE');
  assert.equal(calls,0);
});

test('a matching word inside negated or ambiguous food and equipment text never becomes an independent recipe',async()=>{
  for(const [ingredients,text,equipment] of [
    ['没有土豆，只有鸡蛋','请做菜','平底锅'],
    ['土豆和鸡蛋','我不吃土豆','平底锅'],
    ['土豆和鸡蛋','我对土豆过敏','平底锅'],
    ['no potatoes, only eggs','Please make lunch','pan'],
    ['土豆和鸡蛋','请做菜','平底锅坏了，只剩刀'],
    ['我昨天看过土豆','请做菜','平底锅'],
  ]) {
    const f=await fixture('recipe',text,'zh',{ingredients,equipment,minutes:25,servings:2});
    await f.grant();
    const result=await f.request('zh');
    assert.equal(result.code,'AI_RECIPE_UNAVAILABLE');
    assert.equal((await getShrine(f.id,f.actor))!.parts.length,1);
  }
});

test('Chinese scientific-name claims retain verified iPlant links and original source language',async()=>{
  const f=await fixture('fact','番茄和土豆的学名是什么？');
  await f.grant();
  assert.equal((await f.request()).status,201);
  const citations=(await getShrine(f.id,f.actor))!.parts[1].claims!;
  assert.deepEqual(citations.map(c=>c.sourceId).sort(),['cas-potato','cas-tomato']);
  assert.ok(citations.every(c=>c.locale==='zh'&&c.url.startsWith('https://www.iplant.cn/info/')&&c.text.includes('学名')));
});

test('invented facts, fabricated URLs and partial coverage cannot become factual versions even if provider charges',async()=>{
  const f=await fixture('fact','土豆和番茄属同属茄属吗？');
  await f.grant();
  for(const output of ['{"claims":[0,1],"extra":"groundless"}','{"claims":[0]}','https://example.test/fabricated']) {
    const r=await f.request('zh',{transport:async()=>Response.json({id:'completion-test',usage:{
      prompt_tokens:100,completion_tokens:10,total_tokens:110},choices:[{finish_reason:'stop',message:{content:output}}]})});
    assert.equal(r.status,422);
    assert.equal((await getShrine(f.id,f.actor))!.parts.length,1);
    assert.equal((await sql('select state from public.ai_reservations where operation_id=$1',[r.operationId])).rows[0].state,'settled');
  }
});

test('integer kitchen quantities reach the model and its output; labelled and precise coordinates stay private',async()=>{
  for(const s of ['1, 2 个土豆','15，20 分钟']) assert.equal(privateDetail(s),false);
  for(const s of ['经度：30','coordinates: 51, -1','51.00, -1.00']) assert.equal(privateDetail(s),true);
  const f=await fixture('response','1, 2 个土豆需要 15，20 分钟');
  await f.grant();
  const r=await f.request('zh',{transport:async()=>Response.json({id:'completion-test',usage:{
    prompt_tokens:100,completion_tokens:10,total_tokens:110},choices:[{finish_reason:'stop',message:{content:'1, 2 个土豆在锅中等了 15，20 分钟。'}}]})});
  assert.equal(r.status,201);
});

test('cloud readiness requires a credential and a legal HTTPS endpoint; local dispatch needs neither',()=>{
  const keys=['POTATO_MODE','OPENAI_API_KEY','OPENAI_BASE_URL'] as const;
  const previous=keys.map(k=>process.env[k]);
  try {
    process.env.POTATO_MODE='supabase';
    process.env.OPENAI_API_KEY='server-only-test';
    for(const bad of ['','https://','http://example.test/v1','https://user:pass@example.test/v1','https://example.test/?key=123']) {
      process.env.OPENAI_BASE_URL=bad;assert.equal(providerReady(),false);
    }
    process.env.OPENAI_BASE_URL='https://example.test/v1';
    delete process.env.OPENAI_API_KEY;
    assert.equal(providerReady(),false);
    process.env.OPENAI_API_KEY='server-only-test';
    assert.equal(providerReady(),true);
    process.env.POTATO_MODE='local';delete process.env.OPENAI_BASE_URL;delete process.env.OPENAI_API_KEY;
    assert.equal(providerReady(),true);
  } finally {
    keys.forEach((k,i)=>{if(previous[i]===undefined) delete process.env[k]; else process.env[k]=previous[i];});
  }
});
