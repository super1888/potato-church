import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,test} from 'node:test';
import {getWork,mutateWork} from '../src/server/works';
import {createDuo,getDuoByWork,publishDuo} from '../src/server/grants';
import {mutateCommunity} from '../src/server/community';
import {pool,requireLocalDatabase} from '../src/server/db';

after(async()=>{ await pool().end(); });
test('taking a whole duo off display preserves both speakers’ grants and their independent works',async()=>{
  requireLocalDatabase();
  const a=randomUUID(),b=randomUUID();
  for (const id of [a,b]) await pool().query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.test']);
  const root=(await mutateWork(a,randomUUID(),{kind:'publish',body:{subject:'午饭',reason:'都要煮熟',conclusion:'午饭是土豆',
    credit:'午餐甲',locale:'zh',displayConsent:true}})).data!;
  const reply=(await mutateCommunity(b,randomUUID(),'reply',root.id,{sourceVersionId:root.versionId,text:'午休才熟',
    reason:'接住煮熟和睡熟',credit:'午休乙',locale:'zh',displayConsent:true})).data!;
  const reader=randomUUID();
  await pool().query('insert into auth.users(id,email) values($1,$2)',[reader,reader+'@example.test']);
  const report=(id:string)=>mutateCommunity(reader,randomUUID(),'report',id,{workId:id,reason:'Review this card'});
  const sentenceVersionIds=[root.versionId,reply.versionId];
  const card=(await createDuo(a,randomUUID(),{kind:'duo',sentenceVersionIds})).data!;
  const {rows:[host]}=await pool().query('select host_work_id from public.use_objects where id=$1',[card.id]);
  const attemptWithdrawal=(actor:string)=>mutateWork(actor,randomUUID(),{kind:'withdraw',id:host.host_work_id,revision:1});
  await assert.rejects(attemptWithdrawal(reader),{status:404,code:'NOT_FOUND'});
  assert.equal((await report(host.host_work_id)).status,404);
  for (const [speaker,version] of [[a,root.versionId],[b,reply.versionId]]) {
    await pool().query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
      values($1,$2,$3,'display','granted')`,[speaker,version,card.id]);
  }
  const published=await publishDuo(a,randomUUID(),card.id,{versionId:card.versionId,expectedRevision:card.revision,sentenceVersionIds});
  assert.equal(published.status,200);
  const cardWork=published.data!.id;
  assert.equal((await getDuoByWork(cardWork,null))?.parts.length,2);
  for(const actor of [b,reader]) {
    await assert.rejects(attemptWithdrawal(actor),{status:403,code:'OWNER_REQUIRED'});
  }
  assert.equal((await report(cardWork)).status,201);
  const readGrants=async()=> (await pool().query('select id,speaker_id,purpose,state,revision from public.sentence_grants where use_object_id=$1 order by id',[card.id])).rows;
  const before=await readGrants();
  assert.equal(before.length,2);
  const revision=(await pool().query('select revision from public.works where id=$1',[cardWork])).rows[0].revision;
  assert.equal((await mutateWork(a,randomUUID(),{kind:'withdraw',id:cardWork,revision})).status,200);
  assert.equal(await getDuoByWork(cardWork,null),null);
  await assert.rejects(attemptWithdrawal(reader),{status:404,code:'NOT_FOUND'});
  assert.equal((await report(cardWork)).status,404);
  assert.deepEqual(await readGrants(),before);
  assert.equal((await getWork(root.id))?.credit,'午餐甲');
  assert.equal((await getWork(reply.id))?.credit,'午休乙');
});
