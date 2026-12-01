import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mutateCommunity} from '../src/server/community';
import {getReferencedVersion} from '../src/server/community-read';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createDuo,getDuo,getDuoByWork,listMyGrants,publishDuo,setGrant,withdrawGrants,type GrantPurpose} from '../src/server/grants';
import {getOperation,getWork,mutateWork} from '../src/server/works';

const alice=randomUUID(), bo=randomUUID(), reader=randomUUID();
before(async()=>{
  requireLocalDatabase();
  for (const id of [alice,bo,reader]) await pool().query('insert into auth.users(id,email) values ($1,$2)',[id,id+'@example.test']);
});
after(async()=>{await pool().end();});
async function work(actor:string,line:string) {
  const draft={locale:'zh',subject:'午饭',reason:'我们都要在午休前等一等',conclusion:line,credit:actor===alice?'阿甲':'阿乙',displayConsent:true};
  const result=await mutateWork(actor,randomUUID(),{kind:'publish',body:draft});
  assert.equal(result.status,201);
  return {id:result.data!.id,versionId:result.data!.versionId!,objectId:result.data!.useObjectId!,line};
}
async function fixture() {
  const a=await work(alice,'洋芋下锅');
  const b=await work(bo,'我到午休才熟');
  const c=await work(bo,'红皮山药蛋煮到下午');
  for (const reply of [b,c]) {
    await pool().query(`insert into public.reference_edges(from_version_id,to_version_id,kind,detail,author_id)
      values($1,$2,'reply','补充家乡叫法与时间',$3)`,[reply.versionId,a.versionId,bo]);
  }
  return {a,b,c,ids:[a.versionId,b.versionId,c.versionId]};
}
const create = (ids:string[], key=randomUUID())=>createDuo(alice,key,{kind:'duo',sentenceVersionIds:ids});
const grant = (actor:string,v:string,o:string,p:GrantPurpose,revision?:number,state:'granted'|'withdrawn'='granted')=>
  setGrant(actor,randomUUID(),v,o,p,{state},new Headers(revision===undefined?{'if-none-match':'*'}:{'if-match':'"'+revision+'"'}));

test('per-object and per-sentence consent, anonymous publication subset and withdrawal are independent',async()=>{
  const {a,b,c,ids}=await fixture();
  const key=randomUUID();
  const created=await create(ids,key);
  assert.equal(created.status,201);
  assert.equal((await create(ids,key)).data?.id,created.data?.id);
  const object=created.data!.id;
  const other=(await create(ids)).data!.id;
  assert.equal(await getDuo(object,reader),null);
  const initial=(await getDuo(object,bo))!;
  assert.equal(await getDuoByWork(initial.cardWorkId,null),null);
  assert.equal(initial.parts.length,3);
  assert.deepEqual(initial.parts.map(part=>[part.text,part.credit]),[[a.line,'阿甲'],[b.line,'阿乙'],[c.line,'阿乙']]);
  for (const part of initial.parts) {
    assert.equal(part.visibility,'pending');
    for(const permission of Object.values(part.grants))assert.deepEqual(permission,{state:'unset',revision:null});
  }
  assert.equal((await grant(alice,b.versionId,object,'display')).status,403);
  assert.equal((await grant(alice,a.versionId,object,'display')).status,200);
  const displayKey=randomUUID();
  const firstDisplay=()=>setGrant(bo,displayKey,b.versionId,object,'display',{state:'granted'},new Headers({'if-none-match':'*'}));
  assert.equal((await firstDisplay()).data?.state,'granted');
  const current=(await getDuo(object,bo))!;
  assert.equal(current.parts[1].text,b.line);
  assert.equal(current.parts[1].credit,'阿乙');
  assert.equal(current.parts[2].text,c.line);
  assert.equal(current.parts[2].visibility,'pending');
  assert.deepEqual(current.permissions,{display:false,export:false,ai_submit:false});
  const pub={expectedRevision:current.revision,versionId:current.versionId,sentenceVersionIds:ids};
  assert.equal((await publishDuo(alice,randomUUID(),object,pub)).status,409);
  assert.equal((await publishDuo(bo,randomUUID(),object,pub)).status,403);
  const selected={versionId:current.versionId,sentenceVersionIds:ids.slice(0,2)};
  const match=new Headers({'if-match':'"'+current.revision+'"'});
  assert.equal((await publishDuo(alice,randomUUID(),object,{...selected,expectedRevision:current.revision+1},match)).status,400);
  assert.equal((await publishDuo(alice,randomUUID(),object,selected)).status,428);
  const publishKey=randomUUID();
  const success=await publishDuo(alice,publishKey,object,selected,match);
  assert.equal(success.status,200);
  assert.equal((await publishDuo(alice,publishKey,object,selected,match)).operationId,success.operationId);
  assert.equal((await publishDuo(alice,randomUUID(),object,selected,match)).status,412);
  assert.equal(await getDuo(object,reader),null);
  const visible=(await getDuoByWork(initial.cardWorkId,null))!;
  assert.deepEqual(visible.parts.map(p=>[p.position,p.text]),[[1,a.line],[2,b.line]]);
  assert.deepEqual(visible.permissions,{display:true,export:false,ai_submit:false});
  assert.ok(!JSON.stringify(visible).includes(c.versionId));
  assert.equal((await getDuo(object,bo))?.parts[2].text,c.line);
  assert.deepEqual((await getDuo(object,bo))?.permissions,{display:true,export:false,ai_submit:false});
  const own=await listMyGrants(bo);
  assert.ok(own.some(row=>row.versionId===c.versionId&&row.objectId===object&&row.grants.display.state==='unset'));
  assert.ok(!own.some(row=>row.versionId===a.versionId));
  assert.equal((await grant(bo,b.versionId,other,'display')).status,200);
  assert.equal((await grant(bo,b.versionId,object,'display',1,'withdrawn')).status,200);
  assert.equal((await firstDisplay()).data?.state,'withdrawn');
  assert.equal((await firstDisplay()).data?.revision,2);
  const partial=(await getDuoByWork(initial.cardWorkId,reader))!;
  assert.equal(partial.parts[1].visibility,'withdrawn');
  assert.equal(partial.parts[1].text,null);
  const privateAfterWithdrawal=(await getDuo(object,alice))!;
  assert.deepEqual(privateAfterWithdrawal.permissions,partial.permissions);
  assert.equal(privateAfterWithdrawal.permissions.display,false);
  assert.equal(privateAfterWithdrawal.parts[1].text,null);
  assert.equal(privateAfterWithdrawal.parts[1].credit,null);
  assert.equal(partial.parts[1].credit,null);
  assert.equal(partial.parts[0].text,a.line);
  assert.equal((await getDuo(other,bo))!.parts[1].text,b.line);
  assert.equal((await getWork(b.id))?.conclusion,b.line);
  const replay=await getOperation(alice,created.operationId);
  assert.ok(!JSON.stringify(replay).includes(b.line));
  assert.equal(visible.parts[0].sourceRevised,false);
  const revised=await mutateCommunity(alice,randomUUID(),'version',a.id,{
    expectedRevision:(await getWork(a.id))!.revision,locale:'zh',credit:'阿甲',subject:'晚饭',
    reason:'水开了才下锅',conclusion:'洋芋换了出锅时间',displayConsent:true,
  });
  assert.equal(revised.status,201);
  const afterEdit=(await getDuoByWork(initial.cardWorkId,reader))!;
  assert.equal(afterEdit.parts[0].sourceRevised,true);
  assert.equal(afterEdit.parts[0].text,a.line);
  assert.equal(afterEdit.parts[0].versionId,a.versionId);
  assert.ok(!JSON.stringify(afterEdit).includes('洋芋换了出锅时间'));
  const whole=await mutateWork(alice,randomUUID(),{kind:'withdraw',id:a.id,revision:(await getWork(a.id))!.revision});
  assert.equal(whole.status,200);
  const retired=(await getDuoByWork(initial.cardWorkId,reader))!.parts[0];
  assert.equal(retired.visibility,'withdrawn');
  assert.equal(retired.sourceRevised,false);
  assert.equal(retired.text,null);
  assert.equal((await getDuo(object,bo))?.parts[0].text,null);
  assert.equal((await getWork(b.id))?.conclusion,b.line);
});

test('grant writes require fresh preconditions and a related object; a stale batch rolls back its earlier grant', async()=>{
  const {a,b,ids}=await fixture();
  const object=(await create(ids)).data!.id;
  const foreign=await work(bo,'独立题目');
  assert.equal((await create([a.versionId,foreign.versionId])).status,422);
  assert.equal((await grant(bo,foreign.versionId,object,'export')).status,404);
  assert.equal((await setGrant(alice,randomUUID(),a.versionId,object,'export',{state:'granted'},new Headers())).status,428);
  assert.equal((await grant(alice,a.versionId,object,'export')).status,200);
  assert.equal((await grant(alice,a.versionId,object,'export')).status,412);
  assert.equal((await grant(alice,a.versionId,object,'export',42,'withdrawn')).status,412);
  assert.equal((await grant(alice,a.versionId,object,'ai_submit')).status,200);
  const entries=[{versionId:a.versionId,objectId:object,purpose:'export',expectedRevision:1},
    {versionId:a.versionId,objectId:object,purpose:'ai_submit',expectedRevision:42}];
  assert.equal((await withdrawGrants(alice,randomUUID(),{entries})).status,412);
  assert.equal((await getDuo(object,alice))!.parts[0].grants.export.revision,1);
  assert.equal((await withdrawGrants(bo,randomUUID(),{entries})).status,403);
  entries[1].expectedRevision=1;
  const key=randomUUID();
  const withdrawn=await withdrawGrants(alice,key,{entries});
  assert.equal(withdrawn.status,200);
  assert.equal((await withdrawGrants(alice,key,{entries})).operationId,withdrawn.operationId);
  const affected=(await listMyGrants(alice)).find(row=>row.objectId===object)!;
  assert.deepEqual(affected.grants.export,{state:'withdrawn',revision:2});
  assert.deepEqual(affected.grants.ai_submit,{state:'withdrawn',revision:2});
  assert.deepEqual(affected.grants.display,{state:'unset',revision:null});
  assert.equal((await getWork(b.id))?.conclusion,b.line);
});


test('a translation receipt and its replay require the original speaker’s grant for the same purpose',async()=>{
  const a=await work(alice,'薯是锅中月');
  await pool().query('insert into public.accounts(id) values($1) on conflict do nothing',[bo]);
  const tr=randomUUID();
  await pool().query(`insert into public.content_versions(id,work_id,seq,author_id,locale,stamp_code,body,credit,source_version_id)
    values($1,$2,2,$3,'en','fiction','{"subject":"A potato","reason":"Both are round","conclusion":"A moon in my pot"}','Bo',$4)`,[tr,a.id,bo,a.versionId]);
  await pool().query('insert into public.work_parts values($1,1,$1)',[tr]);
  const displayKey=randomUUID(), exportKey=randomUUID();
  const decide=(key:string,purpose:GrantPurpose)=>setGrant(bo,key,tr,a.objectId,purpose,{state:'granted'},new Headers({'if-none-match':'*'}));
  const projection=async(key:string,purpose:GrantPurpose)=>{
    const result=await decide(key,purpose);
    assert.equal(result.status,200);
    assert.equal(result.data?.state,'granted');
    return Reflect.get(result.data!,'projection');
  };
  assert.deepEqual(await projection(displayKey,'display'),{purpose:'display',permitted:true,publicDisplay:true});
  assert.equal((await getWork(a.id,'en'))?.versionId,tr);
  await grant(alice,a.versionId,a.objectId,'display',1,'withdrawn');
  assert.equal(await getWork(a.id,'en'),null);
  assert.equal((await getReferencedVersion(a.id,tr))?.state,'withdrawn');
  assert.deepEqual(await projection(displayKey,'display'),{purpose:'display',permitted:false,publicDisplay:false});
  assert.deepEqual(await projection(exportKey,'export'),{purpose:'export',permitted:false,publicDisplay:false});
  await grant(alice,a.versionId,a.objectId,'export');
  assert.deepEqual(await projection(exportKey,'export'),{purpose:'export',permitted:true,publicDisplay:false});
  assert.deepEqual(await projection(displayKey,'display'),{purpose:'display',permitted:false,publicDisplay:false});
  assert.deepEqual(await projection(randomUUID(),'ai_submit'),{purpose:'ai_submit',permitted:false,publicDisplay:false});
  await grant(alice,a.versionId,a.objectId,'display',2);
  assert.equal((await getReferencedVersion(a.id,tr))?.state,'available');
  assert.deepEqual(await projection(displayKey,'display'),{purpose:'display',permitted:true,publicDisplay:true});
});

test('publication requires both speakers and a live path through only the selected lines',async()=>{
  const {a,b,c,ids}=await fixture();
  // The candidate chain is A -> B1 -> B2. The endpoints alone have no evidence edge.
  await pool().query('update public.reference_edges set to_version_id=$1 where from_version_id=$2',[b.versionId,c.versionId]);
  const object=(await create(ids)).data!.id;
  for (const [actor,line] of [[alice,a],[bo,b],[bo,c]] as const) {
    assert.equal((await grant(actor,line.versionId,object,'display')).status,200);
  }
  const preview=(await getDuo(object,alice))!;
  const publish=(sentenceVersionIds:string[])=>publishDuo(alice,randomUUID(),object,{
    versionId:preview.versionId,expectedRevision:preview.revision,sentenceVersionIds,
  });
  for (const selection of [[a.versionId],[b.versionId,c.versionId]]) {
    const rejected=await publish(selection);
    assert.deepEqual([rejected.status,rejected.code],[422,'TWO_SPEAKERS_REQUIRED']);
  }
  const separate=await publish([a.versionId,c.versionId]);
  assert.deepEqual([separate.status,separate.code],[422,'RELATED_SENTENCES_REQUIRED']);
  await pool().query("update public.reference_edges set state='withdrawn' where from_version_id=$1",[b.versionId]);
  const retiredEdge=await publish([a.versionId,b.versionId]);
  assert.deepEqual([retiredEdge.status,retiredEdge.code],[422,'RELATED_SENTENCES_REQUIRED']);
  assert.equal(await getDuoByWork(preview.cardWorkId,null),null);
});

test('all three published-card permissions use the selected pair on both views',async()=>{
  const {a,b,ids}=await fixture();
  const object=(await create(ids)).data!.id;
  for (const [actor,line] of [[alice,a],[bo,b]] as const) {
    for (const purpose of ['display','export','ai_submit'] as const) {
      assert.equal((await grant(actor,line.versionId,object,purpose)).status,200);
    }
  }
  const preview=(await getDuo(object,alice))!;
  assert.deepEqual(preview.permissions,{display:false,export:false,ai_submit:false});
  const result=await publishDuo(alice,randomUUID(),object,{
    versionId:preview.versionId,expectedRevision:preview.revision,sentenceVersionIds:[a.versionId,b.versionId],
  });
  assert.equal(result.status,200);
  const permissions=async()=>Promise.all([getDuo(object,alice),getDuoByWork(preview.cardWorkId,null)])
    .then(cards=>cards.map(card=>card?.permissions));
  const all={display:true,export:true,ai_submit:true};
  assert.deepEqual(await permissions(),[all,all]);
  assert.equal((await grant(bo,b.versionId,object,'export',1,'withdrawn')).status,200);
  const withoutExport={display:true,export:false,ai_submit:true};
  assert.deepEqual(await permissions(),[withoutExport,withoutExport]);
});

for (const state of ['withdrawn','moderated'] as const) {
  test('a '+state+' card keeps a private grant record for each speaker',async()=>{
    const {a,b,ids}=await fixture();
    const object=(await create(ids)).data!.id;
    for (const [actor,line] of [[alice,a],[bo,b]] as const) await grant(actor,line.versionId,object,'display');
    const preview=(await getDuo(object,alice))!;
    const publication={versionId:preview.versionId,expectedRevision:preview.revision,sentenceVersionIds:[a.versionId,b.versionId]};
    assert.equal((await publishDuo(alice,randomUUID(),object,publication)).status,200);
    if (state==='withdrawn') {
      const before=(await getDuoByWork(preview.cardWorkId,null))!;
      assert.equal((await mutateWork(alice,randomUUID(),{kind:'withdraw',id:preview.cardWorkId,revision:before.workRevision})).status,200);
    } else await pool().query("update public.works set state='moderated',revision=revision+1 where id=$1",[preview.cardWorkId]);

    assert.equal(await getDuoByWork(preview.cardWorkId,alice),null);
    for (const stranger of [reader,null]) assert.equal(await getDuo(object,stranger),null);
    for (const [actor,line] of [[alice,a],[bo,b]] as const) {
      const archive=await getDuo(object,actor);
      assert.ok(archive);
      assert.equal(archive.state,state);
      assert.equal(archive.published,false);
      assert.deepEqual(archive.permissions,{display:false,export:false,ai_submit:false});
      assert.ok(archive.parts.every(part=>part.mine && part.text===null && part.credit===null));
      assert.equal(archive.parts.find(part=>part.versionId===line.versionId)?.grants.display.state,'granted');
      const latest=await listMyGrants(actor);
      assert.equal(latest.find(entry=>entry.objectId===object)?.hostState,state);
      assert.equal((await grant(actor,line.versionId,object,'ai_submit')).status,409);
      assert.equal((await grant(actor,line.versionId,object,'display',1,'withdrawn')).status,200);
      const after=await getDuo(object,actor);
      assert.equal(after?.parts.find(part=>part.versionId===line.versionId)?.grants.display.state,'withdrawn');
    }
    const archived=(await getDuo(object,alice))!;
    assert.equal((await publishDuo(alice,randomUUID(),object,{...publication,expectedRevision:archived.revision})).status,409);
  });
}
