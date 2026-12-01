import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pool, requireLocalDatabase } from '../src/server/db';
import { getFeaturedWorks, getWork, mutateWork } from '../src/server/works';
import { createDuo, publishDuo, setGrant } from '../src/server/grants';
import { mutateCommunity } from '../src/server/community';
import { authorNotices } from '../src/server/editorial';
import { hasReceipt, lodgeRequest } from '../src/server/rights';

const author=randomUUID(), editor=randomUUID(), outsider=randomUUID();
before(async()=>{
  requireLocalDatabase();
  for(const id of [author,editor,outsider]) {
    await pool().query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.test']);
    await pool().query('insert into public.accounts(id) values($1)',[id]);
  }
});
after(async()=>{await pool().end();});

test('editorial decisions affect only the current version and route appeal reasons to its author',async()=>{
  const published=await mutateWork(author,randomUUID(),{kind:'publish',body:{locale:'en',subject:'Moon',reason:'Both have craters',conclusion:'A lunar potato',credit:'An observer',displayConsent:true}});
  const workId=published.data!.id;
  const work=await getWork(workId);
  assert.ok(work);
  const version=work.originalVersionId, key=randomUUID(), note='A new, concrete observation';
  const decide=async(action:string,intent:string,reason:string,actor=editor,target=version)=>{
    const {rows}=await pool().query<{id:string}>('select public.decide_s1_editorial($1,$2,$3,$4,$5,$6) as id',[actor,action,intent,workId,target,reason]);
    return rows[0].id;
  };
  await assert.rejects(decide('feature',randomUUID(),note,editor,randomUUID()),/VERSION_CHANGED/);
  const selfCase=await decide('feature',randomUUID(),note,author);
  const resolveCase=async (actor:string,id:string,verdict='approved') =>
    (await pool().query('select public.resolve_s2_editorial($1,$2,$3) as state',[actor,id,verdict])).rows[0].state;
  const pending='pending_independent_review';
  assert.equal(await resolveCase(author,selfCase),pending);
  assert.equal(await resolveCase(outsider,selfCase),pending); // nobody appointed
  assert.equal((await pool().query('select 1 from public.editorial_decisions where id=$1',[selfCase])).rowCount,0);
  await pool().query('insert into public.editorial_reviewers(account_id) values ($1),($2),($3)',[author,editor,outsider]);
  assert.equal(await resolveCase(author,selfCase),pending);
  assert.equal(await resolveCase(outsider,selfCase,'dismissed'),'dismissed');
  const [first,replay]=await Promise.all([decide('feature',key,note),decide('feature',key,note)]);
  assert.equal(first,replay);
  assert.equal(await resolveCase(editor,first),pending); // requester cannot adjudicate
  await pool().query('insert into public.editorial_conflicts values($1,$2)',[outsider,author]);
  assert.equal(await resolveCase(outsider,first),pending);
  assert.ok(!(await getFeaturedWorks('en')).some(item=>item.id===workId));
  await pool().query('delete from public.editorial_conflicts where reviewer_id=$1 and author_id=$2',[outsider,author]);
  assert.equal(await resolveCase(outsider,first),'approved');
  await assert.rejects(decide('feature',key,'Changed reason'),/INTENT_MISMATCH/);
  assert.ok((await getFeaturedWorks('en')).some(item=>item.id===workId));
  assert.equal((await pool().query('select 1 from public.rank_evidence where canonical_work_id=$1',[workId])).rowCount,1);

  const rewriteReason='Explain which observation this sentence addresses';
  const rewrite=await decide('rewrite',randomUUID(),rewriteReason);
  assert.equal(await resolveCase(outsider,rewrite),'approved');
  assert.ok(await getWork(workId));
  const rewriteNotice={id:rewrite,workId,versionId:version,reason:rewriteReason,operation:'rewrite'};
  assert.deepEqual(await authorNotices(author),[rewriteNotice]);
  assert.equal((await lodgeRequest(author,randomUUID(),'editorial_review',rewrite)).status,201);

  const reason='Removed an unsubstantiated medical claim', removeKey=randomUUID();
  const decision=await decide('takedown',removeKey,reason);
  assert.equal(await decide('takedown',removeKey,reason),decision);
  assert.equal(await resolveCase(outsider,decision),'approved');
  assert.equal(await getWork(workId,'en'),null);
  assert.equal(await getWork(workId,'zh'),null);
  assert.ok(!(await getFeaturedWorks()).some(item=>item.id===workId));
  const record=await pool().query('select editor_id, version_id, reason from public.editorial_decisions where id=$1',[decision]);
  assert.deepEqual(record.rows[0],{editor_id:outsider,version_id:version,reason});
  assert.equal((await pool().query('select status from public.rank_evidence where canonical_work_id=$1',[workId])).rows[0].status,'withdrawn');
  assert.deepEqual(await authorNotices(author),[{id:decision,workId,versionId:version,reason,operation:'takedown'},rewriteNotice]);
  assert.deepEqual(await authorNotices(outsider),[]);
  assert.equal((await lodgeRequest(outsider,randomUUID(),'editorial_review',decision)).status,404);
  const appealKey=randomUUID();
  const receipt=await lodgeRequest(author,appealKey,'editorial_review',decision);
  assert.ok(receipt.id);
  assert.equal((await lodgeRequest(author,appealKey,'editorial_review',decision)).id,receipt.id);
  assert.equal(await hasReceipt(outsider,receipt.id),false);
  assert.equal(await hasReceipt(author,'-'.repeat(36)),false);
  assert.equal((await pool().query('select rights_editorial_decision_id from public.operation_intents where id=$1',[receipt.id])).rows[0].rights_editorial_decision_id,decision);
  assert.equal(await getWork(workId),null);
  const revision = (await pool().query('select revision from public.works where id=$1',[workId])).rows[0].revision;
  assert.equal((await mutateWork(author,randomUUID(),{kind:'withdraw',id:workId,revision})).status,200);
  assert.equal((await pool().query("select count(*)::int as n from public.sentence_grants where sentence_version_id=$1 and state='granted'",[version])).rows[0].n,0);
});

test('maintenance CLI persists a stale-version rejection and can retrieve a pending proposal', async()=>{
  const {execFile}=await import('node:child_process');
  const {promisify}=await import('node:util');
  const run=promisify(execFile);
  await pool().query('insert into public.editorial_reviewers(account_id) values($1) on conflict do nothing',[outsider]);
  const created=await mutateWork(author,randomUUID(),{kind:'publish',body:{locale:'en',subject:'A pan',reason:'Both get hot',conclusion:'A pan is a potato',credit:'Archive writer',displayConsent:true}});
  const work=created.data!;
  const key=randomUUID();
  const cli=(args:string[],actor=editor)=>run(process.execPath,['--import','tsx','scripts/editorial.ts',...args],{env:{...process.env,POTATO_EDITOR_ID:actor}});
  const invalid=['rewrite',work.id,randomUUID(),key,'Please clarify'];
  for (let i=0;i<2;i++) await assert.rejects(cli(invalid),error=>/412 VERSION_CHANGED/.test((error as {stdout:string}).stdout));
  const intent=await pool().query('select state,http_status from public.operation_intents where account_id=$1 and intent_key=$2',[editor,key]);
  assert.deepEqual(intent.rows,[{state:'failed',http_status:412}]);
  const proposed=await cli(['rewrite',work.id,work.originalVersionId!,randomUUID(),'Add the relationship to the source']);
  assert.match(proposed.stdout,/pending_independent_review/);
  const id=proposed.stdout.match(/[0-9a-f-]{36}/)![0];
  assert.match((await cli(['queue'])).stdout,new RegExp(id));
  assert.match((await cli(['resolve',id,'approved',randomUUID()])).stdout,/pending_independent_review/);
  assert.match((await cli(['resolve',id,'approved',randomUUID()],outsider)).stdout,/approved/);
  assert.equal((await authorNotices(author)).some(n=>n.id===id&&n.operation==='rewrite'),true);
});

test('a duo decision reaches the speakers whose lines were published at the time of the decision', async () => {
  const collaborator = randomUUID();
  await pool().query('insert into auth.users(id,email) values($1,$2)', [collaborator,collaborator+'@example.test']);
  await pool().query('insert into public.editorial_reviewers(account_id) values($1) on conflict do nothing', [outsider]);
  const original = (await mutateWork(author,randomUUID(),{kind:'publish',body:{
    subject:'Lunch',reason:'Both take time',conclusion:'Ready at noon',credit:'First author',locale:'en',displayConsent:true,
  }})).data!;
  const reply = (await mutateCommunity(collaborator,randomUUID(),'reply',original.id,{
    sourceVersionId:original.versionId,text:'Mine is ready later',reason:'Cooking times vary',
    locale:'en',credit:'Second author',displayConsent:true,
  })).data!;
  const laterReply = (await mutateCommunity(collaborator,randomUUID(),'reply',original.id,{
    sourceVersionId:original.versionId,text:'The larger potatoes take an hour',reason:'Size changes the cooking time',
    locale:'en',credit:'Second author',displayConsent:true,
  })).data!;
  // A third speaker replied to the same source, independently of the two people on this card.
  const neighbor = randomUUID();
  await pool().query('insert into auth.users(id,email) values($1,$2)',[neighbor,neighbor+'@example.test']);
  const neighborReply = await mutateCommunity(neighbor,randomUUID(),'reply',original.id,{
    sourceVersionId:original.versionId,text:'I start at dawn',reason:'I cook for a larger table',
    locale:'en',credit:'Third author',displayConsent:true,
  });
  assert.equal(neighborReply.status,201);
  const versions = [original.versionId!,reply.versionId!,laterReply.versionId!];
  const duo = (await createDuo(author,randomUUID(),{kind:'duo',sentenceVersionIds:versions})).data!;
  for (const [speaker,line] of [[author,versions[0]],[collaborator,versions[1]],[collaborator,versions[2]]]) {
    const grant = await setGrant(speaker,randomUUID(),line,duo.id,'display',{state:'granted'},new Headers({'If-None-Match':'*'}));
    assert.equal(grant.status,200);
  }
  const publish = async (selected:string[]) => {
    const {rows:[object]} = await pool().query('select revision from public.use_objects where id=$1',[duo.id]);
    const result = await publishDuo(author,randomUUID(),duo.id,{
      versionId:duo.versionId,expectedRevision:object.revision,sentenceVersionIds:selected,
    });
    assert.equal(result.status,200);
    return result.data!.id;
  };
  const card = await publish(versions.slice(0,2));
  const propose = async (action:string,reason:string) => {
    const {rows:[proposed]} = await pool().query('select public.decide_s1_editorial($1,$2,$3,$4,$5,$6) as id',
      [editor,action,randomUUID(),card,duo.versionId,reason]);
    return proposed.id as string;
  };
  const approve = async (id:string) => {
    const {rows:[decision]} = await pool().query("select public.resolve_s2_editorial($1,$2,'approved') as state",[outsider,id]);
    assert.equal(decision.state,'approved');
  };
  const rewrite = await propose('rewrite','Please clarify the published line.');
  await approve(rewrite);
  const stale = await propose('takedown','Check the first selection.');
  await publish(versions);
  await assert.rejects(approve(stale), /VERSION_CHANGED/);
  const removal = await propose('takedown','Explain the source before republishing this card.');
  await approve(removal);
  for (const speaker of [author,collaborator]) {
    const notices = (await authorNotices(speaker)).filter(notice=>notice.workId===card);
    assert.deepEqual(notices.map(notice=>notice.id),[removal,rewrite]);
    assert.equal((await lodgeRequest(speaker,randomUUID(),'editorial_review',removal)).status,201);
  }
  assert.deepEqual(await authorNotices(neighbor),[]);
  for (const decision of [rewrite,removal]) {
    assert.equal((await lodgeRequest(neighbor,randomUUID(),'editorial_review',decision)).status,404);
  }
});
