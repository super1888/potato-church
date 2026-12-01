import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { pool, requireLocalDatabase } from '../src/server/db';
import { getFeaturedWorks, getWork, mutateWork } from '../src/server/works';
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
  await assert.rejects(decide('feature',randomUUID(),note,author),/INDEPENDENT_EDITOR_REQUIRED/);
  const [first,replay]=await Promise.all([decide('feature',key,note),decide('feature',key,note)]);
  assert.equal(first,replay);
  await assert.rejects(decide('feature',key,'Changed reason'),/INTENT_MISMATCH/);
  assert.ok((await getFeaturedWorks('en')).some(item=>item.id===workId));
  assert.equal((await pool().query('select 1 from public.rank_evidence where canonical_work_id=$1',[workId])).rowCount,1);

  const reason='Removed an unsubstantiated medical claim', removeKey=randomUUID();
  const decision=await decide('takedown',removeKey,reason);
  assert.equal(await decide('takedown',removeKey,reason),decision);
  assert.equal(await getWork(workId,'en'),null);
  assert.equal(await getWork(workId,'zh'),null);
  assert.ok(!(await getFeaturedWorks()).some(item=>item.id===workId));
  const record=await pool().query('select editor_id, version_id, reason from public.editorial_decisions where id=$1',[decision]);
  assert.deepEqual(record.rows[0],{editor_id:editor,version_id:version,reason});
  assert.equal((await pool().query('select status from public.rank_evidence where canonical_work_id=$1',[workId])).rows[0].status,'withdrawn');
  assert.deepEqual(await authorNotices(author),[{id:decision,workId,versionId:version,reason}]);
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
