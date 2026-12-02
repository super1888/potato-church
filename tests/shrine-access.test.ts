import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {before,after,test} from 'node:test';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createShrine,getShrine,getShrineByWork,listMyShrines,publishShrine,readShrineInput,readShrineResult,storeShrineAnswer,
  type ShrineMode,type ShrineAnswerBody} from '../src/server/shrine';
import {getWork,getOperation,mutateWork,listWorks,getFeaturedWorks} from '../src/server/works';
import {getCommunity,getReferencedVersion} from '../src/server/community-read';
import {getGrantResult} from '../src/server/grant-reads';
import {listMyGrants,setGrant} from '../src/server/grants';
import {mutateCommunity} from '../src/server/community';

const owner=randomUUID(),visitor=randomUUID();
before(async()=>{
  requireLocalDatabase();
  for(const id of [owner,visitor]) await pool().query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.test']);
});
after(()=>pool().end());

async function shrine(mode:ShrineMode) {
  const text='我的私人问题 '+randomUUID(),credit='私人署名 '+randomUUID();
  const key=randomUUID(),input={kind:'shrine',mode,locale:'zh',text,credit};
  const created=await createShrine(owner,key,input);
  assert.equal(created.status,201);
  const id=created.data!.id,host=created.data!.workId!;
  assert.equal((await createShrine(owner,key,input)).data!.id,id);
  const get=async()=>(await getShrine(id,owner))!;
  const q=(await get()).parts[0].versionId;
  async function grant(v:string,purpose:'ai_submit'|'display'|'export',revision?:number,state='granted',account=owner) {
    return setGrant(account,randomUUID(),v,id,purpose,{state},new Headers(revision?{'If-Match':String(revision)}:{'If-None-Match':'*'}));
  }
  async function publish(ids:string[],account=owner) {
    const current=await get();
    return publishShrine(account,randomUUID(),id,{sentenceVersionIds:ids,versionId:current.versionId,expectedRevision:current.revision});
  }
  async function generate(body:ShrineAnswerBody) {
    const db=await pool().connect();
    try {
      await db.query('begin');
      const input=await readShrineInput(db,owner,id,q);
      const answer=await storeShrineAnswer(db,id,'en',mode,body,input);
      await db.query('commit');
      return answer;
    } catch(error) {await db.query('rollback');throw error;}
    finally {db.release();}
  }
  return {id,host,q,get,grant,publish,generate,text,credit};
}

test('private question and versions stay isolated; only the selected independent recipe is served, including after regeneration',async()=>{
  const s=await shrine('recipe');
  assert.equal(await getShrineByWork(s.host),null);
  assert.equal(await getShrine(s.id,null),null);
  assert.equal(await getShrine(s.id,visitor),null);
  assert.equal(await getWork(s.host),null);
  assert.equal(await getCommunity(s.host),null);
  assert.equal(await getReferencedVersion(s.host,s.q),null);
  assert.equal((await getFeaturedWorks()).some(w=>w.id===s.host),false);
  assert.equal((await listWorks('zh',50)).items.some(w=>w.id===s.host),false);
  assert.ok((await listMyShrines(owner)).some(row=>row.id===s.id));
  assert.ok(!(await listMyShrines(visitor)).some(row=>row.id===s.id));
  assert.ok((await listMyGrants(owner)).some(row=>row.objectId===s.id&&row.versionId===s.q&&row.kind==='shrine'));
  assert.equal((await s.grant(s.q,'ai_submit',undefined,'granted',visitor)).status,404);
  assert.equal((await mutateCommunity(visitor,randomUUID(),'report',s.host,{reason:'private'})).status,404);
  const recipe={name:'Pan potatoes',minutes:18,servings:2,ingredients:['Potato 300 g'],steps:['Dice, cook through and serve.']};
  const body={text:recipe.name,recipe,independent:true};
  await assert.rejects(s.generate(body),{code:'AI_GRANT_REQUIRED'});
  assert.equal((await s.grant(s.q,'ai_submit')).status,200);
  const answer=await s.generate(body);
  assert.equal(await getShrineByWork(s.host),null);
  assert.equal((await s.publish([s.q,answer])).status,409);
  assert.equal((await s.publish([answer],visitor)).status,404);
  const pub=await s.publish([answer]);
  assert.equal(pub.status,200);
  const publicCard=await getShrineByWork(s.host);
  assert.deepEqual(publicCard?.parts.map(p=>p.versionId),[answer]);
  assert.deepEqual(publicCard.parts[0].recipe,recipe);
  assert.equal(publicCard.parts[0].stampCode,'ai_recipe');
  for(const privateValue of [s.q,s.text,s.credit]) assert.ok(!JSON.stringify(publicCard).includes(privateValue));
  assert.equal((await mutateCommunity(visitor,randomUUID(),'report',s.host,{reason:'please verify the time'})).status,201);
  const newer=await s.generate({...body,text:'Fresh version'});
  assert.deepEqual((await getShrineByWork(s.host))!.parts.map(p=>p.versionId),[answer]);
  assert.deepEqual((await s.get()).parts.map(p=>p.versionId),[s.q,answer,newer]);
  assert.equal((await s.grant(answer,'export')).data?.state,'granted');
  assert.equal((await getShrineByWork(s.host))?.parts[0].exportAllowed,true);
  assert.equal((await s.publish([newer])).status,200);
  assert.deepEqual((await getShrineByWork(s.host))!.parts.map(p=>p.versionId),[newer]);
  await s.grant(newer,'display',1,'withdrawn');
  assert.equal(await getShrineByWork(s.host),null);
  assert.equal((await mutateCommunity(visitor,randomUUID(),'report',s.host,{reason:'hidden selection'})).status,404);
  await assert.rejects(mutateWork(visitor,randomUUID(),{kind:'withdraw',id:s.host,revision:1}),{status:404});
  await s.publish([answer]);
  await s.grant(s.q,'ai_submit',1,'withdrawn');
  await s.grant(s.q,'ai_submit',2);
  assert.equal(await readShrineResult(owner,s.id,answer),null);
  assert.equal(await getShrineByWork(s.host),null);
  assert.equal((await getOperation(owner,pub.operationId)).status,410);
});

test('a dependent translation requires the question grant for each use; withdrawal hides it immediately',async()=>{
  const s=await shrine('translation');
  await s.grant(s.q,'ai_submit');
  const answer=await s.generate({text:'This pot is still half-baked.'});
  assert.equal((await s.publish([answer])).status,409);
  await s.grant(s.q,'display');
  assert.equal((await s.publish([answer])).code,'ORIGINAL_QUESTION_REQUIRED');
  assert.equal(await getShrineByWork(s.host),null);
  assert.equal((await s.publish([s.q,answer])).status,200);
  assert.deepEqual((await getShrineByWork(s.host))!.parts.map(p=>p.locale),['zh','en']);
  // An existing S4 selection can predate the pair check. Its granted question
  // must not be added to the public view without a new owner publication.
  await pool().query('delete from public.publication_parts where use_object_id=$1 and position=1',[s.id]);
  assert.equal(await getShrineByWork(s.host),null);
  assert.equal((await s.publish([s.q,answer])).status,200);
  const translated=(await pool().query('select source_version_id from public.content_versions where id=$1',[answer])).rows[0];
  assert.equal(translated.source_version_id,s.q);
  const result=await s.grant(answer,'export');
  assert.equal((await getGrantResult(owner,result.data!.id))?.projection.permitted,false);
  await s.grant(s.q,'export');
  assert.equal((await getGrantResult(owner,result.data!.id))?.projection.permitted,true);
  await s.grant(s.q,'display',1,'withdrawn');
  assert.equal(await getShrineByWork(s.host),null);
  await s.grant(s.q,'display',2);
  const {workRevision}=await s.get();
  assert.equal((await mutateWork(owner,randomUUID(),{kind:'withdraw',id:s.host,revision:workRevision})).status,200);
  assert.equal(await getShrineByWork(s.host),null);
  assert.equal((await s.get()).state,'withdrawn');
  assert.equal((await s.publish([answer])).status,409);
});

test('PostgreSQL rejects malformed shrine recipe payloads, roles, stamps and provenance without appending a version',async()=>{
  const s=await shrine('recipe');
  await s.grant(s.q,'ai_submit');
  const recipe={name:'Potatoes',minutes:20,servings:2,ingredients:['360 g potatoes'],steps:['Wash and slice.','Simmer until tender.']};
  await assert.rejects(s.generate({text:recipe.name,recipe:{...recipe,ingredients:['  ']}}),{code:'23514',constraint:'content_version_payload'});
  await assert.rejects(s.generate({text:recipe.name,recipe:{...recipe,steps:['Wash.','\t']}}),{code:'23514',constraint:'content_version_payload'});
  const answer=await s.generate({text:recipe.name,recipe,independent:true});
  const duplicate=(stamp:string,actorKind:string,provenancePatch:object)=>pool().query(`insert into public.content_versions
    (work_id,seq,author_id,locale,credit,stamp_code,author_kind,is_ai,content_kind,source_version_id,provenance,body)
    select work_id,100,author_id,locale,credit,$2,$3,is_ai,content_kind,source_version_id,provenance || $4,body
      from public.content_versions where id=$1`,[answer,stamp,actorKind,provenancePatch]);
  await assert.rejects(duplicate('fiction','official_ai',{}),{code:'23514',constraint:'shrine_provenance'});
  await assert.rejects(duplicate('ai_recipe','human',{}),{code:'23514',constraint:'official_ai_identity'});
  await assert.rejects(duplicate('ai_recipe','official_ai',{inputs:[{sentence_version_id:s.q,ai_submit_revision:0}]}),
    {code:'23514',constraint:'shrine_provenance'});
  assert.deepEqual((await s.get()).parts.map(p=>p.versionId),[s.q,answer]);
});

test('retirement or correction of an authoritative claim hides the derived version from all reads',async()=>{
  const s=await shrine('fact');
  await s.grant(s.q,'ai_submit');
  const sourceId=randomUUID(),text='Potatoes grow tubers.';
  await pool().query(`insert into public.authoritative_sources(id,topic,locale,title,url,claim_en,claim_zh)
    values($1,'test','en','Fixture','https://example.test/test',$2,'受控测试主张')`,[sourceId,text]);
  const a=await s.generate({text,claims:[{text,sourceId}],independent:true});
  assert.equal((await s.publish([a])).status,200);
  assert.equal((await getShrineByWork(s.host))?.parts[0].claims?.[0].sourceId,sourceId);
  await pool().query('update public.authoritative_sources set active=false where id=$1',[sourceId]);
  assert.equal(await getShrineByWork(s.host),null);
  assert.equal(await readShrineResult(owner,s.id,a),null);
  assert.equal((await mutateCommunity(visitor,randomUUID(),'report',s.host,{reason:'retired source'})).status,404);
  assert.ok(!(await listMyGrants(owner)).some(row=>row.versionId===a || row.text===text));
  await pool().query("update public.authoritative_sources set active=true,claim_en='Corrected claim' where id=$1",[sourceId]);
  assert.equal(await getShrineByWork(s.host),null);
});
