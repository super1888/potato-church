import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {setTimeout as pause} from 'node:timers/promises';
import {mutateCommunity} from '../src/server/community';
import {getCommunity,getContactNotices,getReferencedVersion} from '../src/server/community-read';
import {pool,requireLocalDatabase} from '../src/server/db';
import {getOperation,getWork,mutateWork} from '../src/server/works';

const [a,b,c]=[randomUUID(),randomUUID(),randomUUID()];
before(async()=>{
  requireLocalDatabase();
  for (const id of [a,b,c]) await pool().query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.test']);
});
after(async()=>{ await pool().end(); });

const original={subject:'块茎',reason:'都能下锅煮。',conclusion:'各地怎样叫土豆？',credit:'原题人',locale:'zh',displayConsent:true};
const line={text:'我们叫洋芋。',reason:'我们午休才把洋芋煮熟。',credit:'乙',locale:'zh',displayConsent:true};
async function publish() {
  const result=await mutateWork(a,randomUUID(),{kind:'publish',body:original});
  assert.equal(result.status,201);
  return result.data!;
}

test('a locked source receives one reply for one intent, a pending receipt and a changed-body conflict',async()=>{
  const work=await publish();
  const request={...line,sourceVersionId:work.originalVersionId};
  const key=randomUUID();
  const blocker=await pool().connect();
  let first:ReturnType<typeof mutateCommunity>;
  try {
    await blocker.query('begin');
    await blocker.query('select 1 from public.works where id=$1 for update',[work.id]);
    first=mutateCommunity(b,key,'reply',work.id,request);
    void first.catch(()=>{});
    const until=Date.now()+3000;
    let operation:string|undefined;
    do {
      operation=(await pool().query('select id from public.operation_intents where account_id=$1 and intent_key=$2',[b,key])).rows[0]?.id;
      if (!operation) await pause(10);
    } while (!operation && Date.now()<until);
    assert.ok(operation);
    assert.equal((await getOperation(b,operation)).state,'pending');
    assert.equal((await mutateCommunity(b,key,'reply',work.id,request)).status,202);
    await assert.rejects(mutateCommunity(b,key,'reply',work.id,{...request,text:'别的句子'}),{status:409,code:'INTENT_MISMATCH'});
  } finally { await blocker.query('rollback');blocker.release(); }
  const result=await first!;
  assert.equal(result.status,201);
  const replay=await mutateCommunity(b,key,'reply',work.id,request);
  assert.equal(replay.operationId,result.operationId);
  assert.equal(replay.data?.id,result.data?.id);
  const community=await getCommunity(work.id);
  assert.equal(community?.items.length,1);
  const reply=community!.items[0];
  assert.deepEqual([reply.kind,reply.direction,reply.credit,reply.text,reply.detail,reply.localVersionId],
    ['reply','response',line.credit,line.text,line.reason,work.originalVersionId]);
  assert.equal((await getCommunity(reply.workId))?.items[0].id,reply.id);
  const stored=await pool().query('select result_ref from public.operation_intents where id=$1',[result.operationId]);
  assert.ok(!JSON.stringify(stored.rows).includes(line.text));
});

test('independent authors keep their local words, language and version-pinned provenance across edits and withdrawals',async()=>{
  const w=await publish();
  const aliceV=w.originalVersionId!;
  const first=await mutateCommunity(b,randomUUID(),'reply',w.id,{...line,sourceVersionId:aliceV});
  const other=await mutateCommunity(c,randomUUID(),'reply',w.id,{...line,text:'Where I live it is called a spud.',credit:'Cee',locale:'en',sourceVersionId:aliceV});
  assert.equal(first.status,201);assert.equal(other.status,201);
  const collection=await getCommunity(w.id);
  assert.deepEqual(collection?.items.map(i=>[i.text,i.credit,i.locale]),[
    ['Where I live it is called a spud.','Cee','en'],['我们叫洋芋。','乙','zh']]);
  const page=await getCommunity(w.id,{limit:1,locale:'en'});
  assert.ok(page?.nextCursor);
  assert.equal((await getCommunity(w.id,{cursor:page.nextCursor,limit:1,locale:'en'}))?.items[0].workId,first.data!.id);
  await assert.rejects(getCommunity(w.id,{cursor:page.nextCursor,locale:'zh'}),{status:400,code:'INVALID_CURSOR'});

  const revise=(owner:string, patch:Record<string,unknown>)=>mutateCommunity(owner,randomUUID(),'version',w.id,{...original,...patch});
  assert.equal((await revise(b,{expectedRevision:1})).status,403);
  assert.equal((await revise(a,{})).status,428);
  assert.equal((await revise(a,{expectedRevision:2})).status,412);
  assert.equal((await revise(a,{expectedRevision:1,displayConsent:false})).status,422);
  await pool().query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
    values($1,$2,$3,'export','granted')`,[a,aliceV,w.useObjectId]);
  const changed=await revise(a,{expectedRevision:1,conclusion:'地方薯名还可怎样记？'});
  assert.equal(changed.status,201);
  assert.notEqual(changed.data?.versionId,aliceV);
  const grants=await pool().query('select purpose from public.sentence_grants where sentence_version_id=$1',[changed.data!.versionId]);
  assert.deepEqual(grants.rows,[{purpose:'display'}]);
  assert.equal((await getWork(w.id))?.conclusion,'地方薯名还可怎样记？');
  const archived=await getReferencedVersion(w.id,aliceV);
  assert.deepEqual([archived?.text,archived?.subject,archived?.reason],[original.conclusion,original.subject,original.reason]);
  const pinned=(await getCommunity(first.data!.id))!.items[0];
  assert.deepEqual([pinned.text,pinned.versionId,pinned.workId,pinned.sourceRevised],[original.conclusion,aliceV,w.id,true]);
  assert.equal((await getCommunity(w.id))?.items.every(item=>item.sourceRevised),true);
  assert.equal((await mutateCommunity(c,randomUUID(),'reply',w.id,{...line,sourceVersionId:aliceV})).status,412);

  await pool().query(`update public.sentence_grants set state='withdrawn',revision=revision+1
    where sentence_version_id=$1 and use_object_id=$2 and purpose='display'`,[aliceV,w.useObjectId]);
  const fromReply=(await getCommunity(first.data!.id))!.items[0];
  assert.deepEqual([fromReply.state,fromReply.text,fromReply.credit,fromReply.locale,fromReply.detail],['withdrawn',null,null,null,null]);
  const fromOriginal=(await getCommunity(w.id))!.items.find(i=>i.workId===first.data!.id)!;
  assert.deepEqual([fromOriginal.localState,fromOriginal.text,fromOriginal.detail],['withdrawn',line.text,null]);
  const hidden=await getReferencedVersion(w.id,aliceV);
  assert.deepEqual([hidden?.credit,hidden?.subject,hidden?.reason],[null,null,null]);
  assert.equal((await getWork(first.data!.id))?.conclusion,line.text);
  const withheld=await mutateWork(a,randomUUID(),{kind:'withdraw',id:w.id,revision:2});
  assert.equal(withheld.status,200);
  assert.equal((await getCommunity(w.id))?.sourceState,'withdrawn');
  assert.equal((await getCommunity(w.id))?.items.filter(i=>i.state==='available').length,2);
});

test('settings serialize closure with replies, silence author contact and preserve reporting and independent works',async()=>{
  const w=await publish();
  const sourceVersionId=w.originalVersionId!;
  const react=(actor:string,kind:string,extra:Record<string,unknown>={})=>
    mutateCommunity(actor,randomUUID(),'reaction',w.id,{kind,sourceVersionId,...extra});
  assert.equal((await react(b,'agree')).status,200);
  assert.equal((await react(b,'agree')).status,200);
  assert.equal((await getCommunity(w.id))?.agreeCount,1);
  assert.equal((await react(c,'challenge',{...line,reason:''})).status,422);
  assert.equal((await react(c,'comment',{...line,displayConsent:false})).status,422);
  const kept=await react(b,'repost',line);
  assert.equal(kept.status,201);
  assert.equal((await getContactNotices(a)).filter(n=>n.workId===w.id).length,1);
  const set=(actor:string,patch:Record<string,unknown>)=>mutateCommunity(actor,randomUUID(),'settings',w.id,patch);
  assert.equal((await set(b,{expectedRevision:1,chainClosed:true})).status,403);
  assert.equal((await set(a,{muteContact:true})).status,428);
  assert.equal((await set(a,{expectedRevision:1,muteContact:true})).status,200);
  assert.equal((await set(a,{expectedRevision:1,chainClosed:true})).status,412);
  for (const kind of ['comment','challenge','repost']) assert.equal((await react(c,kind,line)).status,201);
  assert.equal((await mutateCommunity(c,randomUUID(),'reply',w.id,{...line,sourceVersionId})).status,201);
  assert.equal((await set(a,{expectedRevision:2,chainClosed:true})).status,200);
  assert.equal((await mutateCommunity(c,randomUUID(),'reply',w.id,{...line,sourceVersionId})).status,409);
  assert.equal((await react(c,'repost',line)).status,409);
  assert.equal((await react(c,'challenge',line)).status,201);
  assert.equal((await getContactNotices(a)).filter(n=>n.workId===w.id).length,1);
  assert.equal((await getWork(kept.data!.id))?.credit,line.credit);
  assert.equal((await mutateCommunity(b,randomUUID(),'report',w.id,{workId:w.id,reason:'请求复查集中触达'})).status,201);
  assert.equal((await pool().query('select 1 from public.reports where work_id=$1 and reporter_id=$2',[w.id,b])).rowCount,1);
});

test('the database rejects malformed original payloads and challenge sentences without a reason',async()=>{
  const w=await publish();
  for (const [kind,payload] of [
    ['original',{subject:'A',reason:'B',conclusion:null}],['original',{subject:1,reason:'B',conclusion:'C'}],
    ['challenge',{text:'Refutation'}],['reply',{text:'Earth',reason:''}],['duo',{text:'No copied sentences'}]
  ] as const) {
    await assert.rejects(pool().query(`insert into public.content_versions(work_id,seq,author_id,locale,stamp_code,credit,content_kind,body)
      values($1,42,$2,'en','fiction','Reader',$3,$4)`,[w.id,a,kind,payload]),{code:'23514'});
  }
});

test('authorized versions without a reference edge remain exact, with separate translation credit and private boundaries',async()=>{
  const w=await publish();
  const first=w.versionId!;
  assert.equal((await getReferencedVersion(w.id,first))?.text,original.conclusion);
  const {rows:[translation]}=await pool().query(`select public.create_s1_translation($1,$2,'en','Tuber','Both boil','Local names for potatoes?','Translator Bee') as id`,[w.id,a]);
  const tr=await getReferencedVersion(w.id,translation.id);
  assert.deepEqual([tr?.text,tr?.credit,tr?.originalCredit,tr?.originalLocale,tr?.sourceVersionId],
    ['Local names for potatoes?','Translator Bee',original.credit,'zh',first]);
  const changed=await mutateCommunity(a,randomUUID(),'version',w.id,{...original,conclusion:'新版问题',expectedRevision:2});
  assert.equal(changed.status,201);
  assert.equal((await getReferencedVersion(w.id,first))?.text,original.conclusion);
  assert.equal((await getReferencedVersion(w.id,translation.id))?.text,tr?.text);
  const removeSource=await pool().query(`update public.sentence_grants set state='withdrawn',revision=revision+1
    where use_object_id=$1 and sentence_version_id=$2 and purpose='display'`,[w.useObjectId,first]);
  assert.equal(removeSource.rowCount,1);
  for (const version of [first,translation.id]) {
    const hidden=await getReferencedVersion(w.id,version);
    assert.deepEqual([hidden?.state,hidden?.text,hidden?.credit,hidden?.subject,hidden?.reason,hidden?.sourceVersionId,hidden?.originalCredit],
      ['withdrawn',null,null,null,null,null,null]);
  }
  // A version with no known past display, or a never-public host, must be indistinguishable from a missing version.
  const hiddenVersion=await pool().query(`insert into public.content_versions(work_id,seq,author_id,locale,stamp_code,credit,body)
    values($1,99,$2,'en','fiction','Private writer','{"subject":"x","reason":"r","conclusion":"unreleased"}') returning id`,[w.id,a]);
  assert.equal(await getReferencedVersion(w.id,hiddenVersion.rows[0].id),null);
  await pool().query("update public.works set state='private',published_at=null where id=$1",[w.id]);
  assert.equal(await getReferencedVersion(w.id,changed.data!.versionId!),null);
});
