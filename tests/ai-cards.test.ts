import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import type {PoolClient} from 'pg';
import {readInscriptionInputs,readInscriptionResult,storeInscription} from '../src/server/ai-card';
import {cloudAccount,exchangeRefresh} from '../src/server/auth';
import {getReferencedVersion} from '../src/server/community-read';
import {mutateCommunity} from '../src/server/community';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createDuo,getDuo,getDuoByWork,publishDuo,setGrant,type GrantPurpose} from '../src/server/grants';
import {officialAiId} from '../src/server/official-ai';
import {getOperation,getWork,mutateWork} from '../src/server/works';

const a=randomUUID(),b=randomUUID(),outsider=randomUUID();
before(async()=>{
  requireLocalDatabase();
  for (const actor of [a,b,outsider]) {
    await pool().query('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
    await pool().query('insert into public.accounts(id) values($1)',[actor]);
  }
});
after(()=>pool().end());

async function transact<T>(run:(db:PoolClient)=>Promise<T>) {
  const db=await pool().connect();
  try {
    await db.query('begin');
    const value=await run(db);
    await db.query('commit');
    return value;
  } catch(e) { await db.query('rollback'); throw e; }
  finally { db.release(); }
}

const body={locale:'en',subject:'Potatoes',reason:'We share a season',conclusion:'Winter arrives underground.',credit:'A',displayConsent:true};
async function card() {
  const first=(await mutateWork(a,randomUUID(),{kind:'publish',body})).data!;
  const second=(await mutateCommunity(b,randomUUID(),'reply',first.id,{sourceVersionId:first.versionId,
    locale:'en',text:'My supper keeps its own calendar.',reason:'We have different harvests.',credit:'B',displayConsent:true})).data!;
  const ids=[first.versionId!,second.versionId!];
  const created=(await createDuo(a,randomUUID(),{kind:'duo',sentenceVersionIds:ids})).data!;
  const object=created.id, host=created.cardWorkId!;
  const grant=(actor:string,id:string,purpose:GrantPurpose,revision?:number,state:'granted'|'withdrawn'='granted')=>
    setGrant(actor,randomUUID(),id,object,purpose,{state},new Headers(revision ? {'if-match':String(revision)} : {'if-none-match':'*'}));
  const generate=(text:string)=>transact(async db=>storeInscription(db,object,'en',text,await readInscriptionInputs(db,a,object,ids)));
  const publish=async(lines:string[])=>{
    const draft=(await getDuo(object,a))!;
    return publishDuo(a,randomUUID(),object,{expectedRevision:draft.revision,versionId:draft.versionId,sentenceVersionIds:lines});
  };
  return {object,host,ids,first,second,grant,generate,publish};
}

test('official identity is non-login and exclusive; signed inputs require both human participants and their exact grants',async()=>{
  const c=await card();
  const read=(who:string,ids:string[])=>transact(db=>readInscriptionInputs(db,who,c.object,ids));
  await assert.rejects(read(outsider,c.ids),{code:'NOT_FOUND'});
  await assert.rejects(read(a,[c.ids[0]]),{code:'TWO_SPEAKERS_REQUIRED'});
  assert.equal((await c.grant(a,c.ids[0],'ai_submit')).status,200);
  await assert.rejects(read(b,c.ids),{code:'AI_GRANT_REQUIRED'});
  assert.equal((await c.grant(b,c.ids[1],'ai_submit')).status,200);
  const inputs=await read(b,[...c.ids].reverse());
  assert.deepEqual(inputs.map(input=>input.versionId),c.ids);
  assert.deepEqual(inputs.map(input=>input.grantRevision),[1,1]);
  const ai=await c.generate('The potato signs in frost.');
  const {rows:[saved]}=await pool().query('select author_kind,author_id,is_ai,stamp_code,content_kind,provenance,credit from public.content_versions where id=$1',[ai]);
  assert.deepEqual(saved,{author_kind:'official_ai',author_id:officialAiId,is_ai:true,stamp_code:'fiction',content_kind:'inscription',
    credit:'土豆神',provenance:{use_object_id:c.object,inputs:inputs.map(i=>({sentence_version_id:i.versionId,ai_submit_revision:1}))}});
  const preview=(await getDuo(c.object,b))!;
  const line=preview.parts.find(p=>p.isAi)!;
  assert.equal(line.visibility,'pending');
  assert.equal(line.sourceLive,true);
  assert.equal(line.text,'The potato signs in frost.');
  assert.deepEqual(new Set(line.inputVersionIds),new Set(c.ids));
  assert.equal(await getDuoByWork(c.host,null),null);
  assert.equal(await readInscriptionResult(outsider,c.object,ai),null);
  await assert.rejects(read(b,[c.ids[1],ai]),{code:'INVALID_SENTENCES'});
  assert.equal((await c.publish([c.ids[0],ai])).code,'TWO_SPEAKERS_REQUIRED');
  assert.equal((await c.publish([...c.ids,ai])).code,'DISPLAY_GRANT_REQUIRED');
  assert.equal((await c.grant(b,ai,'display')).status,403);
  assert.equal((await c.grant(a,ai,'ai_submit')).status,403);
  assert.equal((await mutateWork(a,randomUUID(),{kind:'publish',body:{...body,author_kind:'official_ai',is_ai:true}})).status,422);
  assert.equal((await mutateWork(a,randomUUID(),{kind:'publish',body:{...body,credit:'土豆神'}})).code,'RESERVED_BYLINE');
  assert.equal((await mutateCommunity(b,randomUUID(),'reply',c.first.id,{sourceVersionId:c.ids[0],locale:'en',
    text:'I speak for the oracle',reason:'a claim',credit:'Potato God',displayConsent:true})).code,'RESERVED_BYLINE');
  // Check constraints apply even to the trusted connection. No system version can be authored by a human.
  for (const [author,flag,text] of [[a,true,'forged'],[officialAiId,false,'forged'],[officialAiId,true,'  \n\t']] as const) {
    await assert.rejects(pool().query(`insert into public.content_versions(work_id,seq,author_id,author_kind,is_ai,locale,
      stamp_code,content_kind,credit,body,provenance) values ($1,100,$2,'official_ai',$3,'en','fiction','inscription','土豆神',$4,$5)`,
      [c.host,author,flag,{text},saved.provenance]),{code:'23514'});
  }
  await assert.rejects(pool().query(`insert into public.content_versions(work_id,seq,author_id,author_kind,is_ai,locale,
    stamp_code,content_kind,credit,body,provenance) values ($1,100,$2,'official_ai',true,'en','fiction','inscription','土豆神',$3,$4)`,
    [c.host,officialAiId,{text:'No grant evidence'},{use_object_id:c.object,inputs:[{},{}]}]),{code:'23514'});
  const mailbox=(await pool().query('select email from auth.users where id=$1',[officialAiId])).rows[0];
  assert.doesNotMatch(mailbox.email,/@/);
});

test('a disconnected subset cannot reserve or dispatch an inscription',async()=>{
  const c=await card();
  const third=(await mutateCommunity(b,randomUUID(),'reply',c.second.id,{sourceVersionId:c.ids[1],
    locale:'en',text:'Mine comes later still.',reason:'A later harvest',credit:'B',displayConsent:true})).data!;
  const ids=[...c.ids,third.versionId!];
  const object=(await createDuo(a,randomUUID(),{kind:'duo',sentenceVersionIds:ids})).data!.id;
  for(const [i,id] of ids.entries()) await setGrant(i?b:a,randomUUID(),id,object,'ai_submit',
    {state:'granted'},new Headers({'If-None-Match':'*'}));
  const {requestInscription}=await import('../src/server/ai-jobs');
  let dispatched=false;
  const denied=await requestInscription(a,randomUUID(),{mode:'duo_inscription',locale:'en',useObjectId:object,
    sentenceVersionIds:[ids[0],ids[2]]},{schedule:()=>{dispatched=true;}});
  assert.equal(denied.code,'RELATED_SENTENCES_REQUIRED');
  assert.equal(dispatched,false);
  assert.equal((await pool().query('select 1 from public.ai_reservations where operation_id=$1',[denied.operationId])).rowCount,0);
  const ordered=await transact(db=>readInscriptionInputs(db,a,object,[...ids].reverse()));
  assert.deepEqual(ordered.map(i=>i.versionId),ids);
});

test('an unrepublished AI preview preserves the public version, its report and independent editorial review',async()=>{
  const c=await card();
  for (const [index,actor] of [a,b].entries()) {
    assert.equal((await c.grant(actor,c.ids[index],'display')).status,200);
    assert.equal((await c.grant(actor,c.ids[index],'ai_submit')).status,200);
  }
  const firstPublic=await c.publish(c.ids);
  assert.equal(firstPublic.status,200);
  const original=(await getDuoByWork(c.host,null))!;
  const {rows:[proposal]}=await pool().query("select public.decide_s1_editorial($1,'rewrite',$2,$3,$4,'Clarify bylines') as id",
    [a,randomUUID(),c.host,original.versionId]);
  const firstAi=await c.generate('First inscription');
  const draft=(await getDuo(c.object,a))!;
  const stillPublic=(await getDuoByWork(c.host,null))!;
  assert.notEqual(draft.versionId,original.versionId);
  assert.equal(stillPublic.versionId,original.versionId);
  assert.equal(stillPublic.workRevision,original.workRevision);
  assert.deepEqual(stillPublic.parts.map(p=>p.versionId),c.ids);
  assert.deepEqual(draft.permissions,original.permissions);
  assert.equal((await getOperation(a,firstPublic.operationId)).result?.versionId,original.versionId);
  assert.equal(await getWork(c.host),null);
  assert.equal(await getReferencedVersion(c.host,firstAi),null);
  assert.ok((await pool().query("select public.decide_s1_editorial($1,'feature',$2,$3,$4,'The public pair') as id",
    [a,randomUUID(),c.host,original.versionId])).rows[0].id);
  await assert.rejects(pool().query("select public.decide_s1_editorial($1,'feature',$2,$3,$4,'Unpublished proof')",
    [a,randomUUID(),c.host,draft.versionId]),{message:'VERSION_CHANGED'});
  assert.equal((await mutateCommunity(outsider,randomUUID(),'report',c.host,{reason:'Please check the public byline'})).status,201);
  await pool().query('insert into public.editorial_reviewers(account_id) values($1) on conflict do nothing',[outsider]);
  assert.equal((await pool().query("select public.resolve_s2_editorial($1,$2,'approved') as state",[outsider,proposal.id])).rows[0].state,'approved');
  assert.equal((await c.publish([...c.ids,firstAi])).status,200);
  const secondAi=await c.generate('Second inscription');
  assert.deepEqual((await getDuoByWork(c.host,null))!.parts.map(p=>p.text).slice(-1),['First inscription']);
  assert.deepEqual((await getDuo(c.object,a))!.parts.map(p=>p.text).slice(-1),['Second inscription']);
  assert.equal((await readInscriptionResult(b,c.object,firstAi))?.text,'First inscription');
  assert.equal((await c.publish([...c.ids,secondAi])).status,200);
  assert.deepEqual((await getDuoByWork(c.host,null))!.parts.map(p=>p.versionId),[...c.ids,secondAi]);
  assert.equal((await readInscriptionResult(a,c.object,firstAi))?.text,'First inscription');
});

test('official display/export remain separate, and source grant or host withdrawal redacts dependent output on all reads',async()=>{
  const c=await card();
  for (const [index,actor] of [a,b].entries()) {
    for (const purpose of ['display','ai_submit','export'] as const) assert.equal((await c.grant(actor,c.ids[index],purpose)).status,200);
  }
  const ai=await c.generate('Time rhymes with thyme');
  assert.equal((await c.publish([...c.ids,ai])).status,200);
  const publicCard=async()=>(await getDuoByWork(c.host,null))!;
  assert.equal((await publicCard()).permissions.export,false);
  const receipt=await c.grant(a,ai,'export');
  assert.equal(receipt.status,200);
  const projection=async()=>Reflect.get((await getOperation(a,receipt.operationId)).result!,'projection').permitted;
  assert.equal(await projection(),true);
  assert.equal((await publicCard()).permissions.export,true);
  assert.equal((await c.grant(b,c.ids[1],'export',1,'withdrawn')).status,200);
  assert.equal((await publicCard()).permissions.export,false);
  assert.deepEqual((await publicCard()).parts[2].dependencyPermits,{display:true,export:false});
  assert.equal(await projection(),false);
  assert.equal((await publicCard()).parts[2].text,'Time rhymes with thyme');
  assert.equal((await c.grant(b,c.ids[1],'export',2)).status,200);
  assert.equal((await c.grant(b,c.ids[1],'display',1,'withdrawn')).status,200);
  assert.equal((await publicCard()).parts[0].text,body.conclusion);
  assert.equal((await publicCard()).parts[2].text,null);
  assert.equal((await publicCard()).permissions.export,true);
  assert.equal(await readInscriptionResult(a,c.object,ai),null);
  assert.equal((await c.grant(b,c.ids[1],'display',2)).status,200);
  assert.equal((await c.grant(a,ai,'display',1,'withdrawn')).status,200);
  assert.equal((await publicCard()).parts[2].text,null);
  assert.equal((await c.publish([...c.ids,ai])).status,200);
  assert.equal((await c.grant(b,c.ids[1],'ai_submit',1,'withdrawn')).status,200);
  assert.equal((await c.grant(b,c.ids[1],'ai_submit',2)).status,200);
  assert.equal(await projection(),false);
  assert.equal((await publicCard()).parts[2].text,null,'a fresh AI grant cannot revive a result tied to the withdrawn revision');
  const replacement=await c.generate('A fresh inscription');
  assert.equal((await c.publish([...c.ids,replacement])).status,200);
  assert.equal((await mutateWork(a,randomUUID(),{kind:'withdraw',id:c.first.id,revision:c.first.revision!})).status,200);
  const withdrawn=await publicCard();
  assert.equal(withdrawn.parts[2].text,null);
  assert.equal(withdrawn.parts[2].credit,null);
  assert.equal(withdrawn.parts[1].text,'My supper keeps its own calendar.');
  assert.equal(await readInscriptionResult(b,c.object,replacement),null);
});

test('even a provider response claiming the official account cannot establish a web session',async(t)=>{
  const oldUrl=process.env.SUPABASE_URL,oldKey=process.env.SUPABASE_ANON_KEY;
  process.env.SUPABASE_URL='https://session.example.test';
  process.env.SUPABASE_ANON_KEY='local-test-key';
  const user={id:officialAiId.toUpperCase(),email:'fake@example.test'};
  t.mock.method(globalThis,'fetch',async(url:string)=>Response.json(url.endsWith('/user') ? user :
    {user,access_token:'access',refresh_token:'refresh'}));
  try {
    assert.equal(await cloudAccount('test'),null);
    await assert.rejects(exchangeRefresh('test'),{code:'LOGIN_REQUIRED'});
  } finally {
    if (oldUrl===undefined) delete process.env.SUPABASE_URL; else process.env.SUPABASE_URL=oldUrl;
    if (oldKey===undefined) delete process.env.SUPABASE_ANON_KEY; else process.env.SUPABASE_ANON_KEY=oldKey;
  }
});
