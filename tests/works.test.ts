// Run with npm test (isolated, migrated PostgreSQL). Never point this suite at a hosted database.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { pool, requireLocalDatabase } from '../src/server/db';
import { getWork, getFeaturedWorks, getOperation, listWorks, mutateWork, parseSubmission, WorkError } from '../src/server/works';

const owner = randomUUID(), stranger = randomUUID();
const body = parseSubmission({ locale: 'zh', subject: '饺子', reason: '都能下锅煮', conclusion: '饺子也是土豆', credit: '周一', displayConsent: true });
const publish = () => mutateWork(owner, randomUUID(), { kind: 'publish', body });

before(async () => {
  requireLocalDatabase();
  await pool().query('insert into auth.users(id,email) values ($1,$2),($3,$4)', [owner, owner+'@example.test', stranger, stranger+'@example.test']);
});
after(async () => { await pool().end(); });

test('an ordinary reason can be published; a missing reason, consent, or editorial override cannot', async () => {
  assert.throws(() => parseSubmission({ ...body, reason: '  ' }), { code: 'INVALID_REASON', status: 422 });
  assert.throws(() => parseSubmission({ ...body, displayConsent: false }), { code: 'DISPLAY_CONSENT_REQUIRED' });
  assert.throws(() => parseSubmission({ ...body, featured: true }), { code: 'UNKNOWN_FIELD' });
  assert.throws(() => parseSubmission([]), { status: 400 });
  const result = await publish();
  assert.equal(result.status, 201);
  assert.equal(result.data?.sharePath, '/zh/works/' + result.data!.id);
  const invalidKey = randomUUID();
  assert.equal((await mutateWork(owner, invalidKey, { kind: 'publish', body: { ...body, reason: '' } })).status, 422);
  await assert.rejects(mutateWork(owner, invalidKey, { kind: 'publish', body }), { code: 'INTENT_MISMATCH' });
  const work = await getWork(result.data!.id, 'en');
  assert.equal(work?.reason, '都能下锅煮');
  assert.equal(work?.originalLocale, 'zh');
  assert.equal(work?.locale, 'zh');
  const { rows } = await pool().query(`select v.author_id, v.is_ai, v.stamp_code, u.host_work_id,
    p.position, g.purpose, g.state from public.content_versions v
    join public.work_parts p on p.sentence_version_id=v.id and p.container_version_id=v.id
    join public.sentence_grants g on g.sentence_version_id=v.id
    join public.use_objects u on u.id=g.use_object_id where v.id=$1`, [work!.versionId]);
  assert.deepEqual(rows, [{ author_id: owner, is_ai: false, stamp_code: 'fiction', host_work_id: work!.id, position: 1, purpose: 'display', state: 'granted' }]);
  assert.equal((await pool().query('select 1 from public.rank_evidence where canonical_work_id=$1', [work!.id])).rowCount, 0);
  await assert.rejects(pool().query('update public.content_versions set credit=$1 where id=$2', ['different', work!.versionId]), { code: '23514' });
});

test('an English publication, its replay and its operation receipt share one localized source path', async () => {
  const key = randomUUID();
  const action = {kind:'publish' as const, body:{...body, locale:'en', subject:'Dumpling', reason:'Both can be boiled',
    conclusion:'A dumpling is a potato', credit:'Monday'}};
  const result = await mutateWork(owner, key, action);
  const path = '/en/works/' + result.data!.id;
  assert.equal(result.data?.sharePath, path);
  assert.equal((await mutateWork(owner, key, action)).data?.sharePath, path);
  assert.equal((await getOperation(owner, result.operationId)).result?.sharePath, path);
});

test('separate translation consent, editorial evidence and original provenance are enforced on reads', async () => {
  const original = (await publish()).data!;
  const tr = (await pool().query('select public.create_s1_translation($1,$2,$3,$4,$5,$6,$7) as id',
    [original.id, owner, 'en', 'Dumplings', 'Both can be boiled', 'A dumpling is a potato', 'Monday'])).rows[0].id;
  await pool().query(`insert into public.rank_evidence(canonical_work_id,source_kind,source_id,source_version_id,actor_id,reason)
    values ($1,'featured',$1,$2,$3,'A new observation')`, [original.id, original.versionId, owner]);
  const en = (await getFeaturedWorks('en')).find(w => w.id === original.id);
  assert.equal(en?.versionId, tr);
  assert.equal(en?.originalVersionId, original.versionId);
  assert.equal(en?.originalLocale, 'zh');
  assert.equal(en?.locale, 'en');
  assert.equal(en?.credit, 'Monday');
  assert.equal(en?.originalCredit, '周一');
  await pool().query("update public.sentence_grants set state='withdrawn' where sentence_version_id=$1", [tr]);
  const fallback = await getWork(original.id,'en');
  assert.equal(fallback?.versionId, original.versionId);
  assert.equal(fallback?.credit, '周一');
  await pool().query("update public.sentence_grants set state='withdrawn' where sentence_version_id=$1", [original.versionId]);
  assert.equal(await getWork(original.id), null);
  assert.ok(!(await getFeaturedWorks()).some(w => w.id===original.id));
});

test('evidence references the actual source version while keeping the original work as its beneficiary', async () => {
  const original = (await publish()).data!;
  const response = (await mutateWork(stranger, randomUUID(), { kind: 'publish', body })).data!;
  const insert = `insert into public.rank_evidence(canonical_work_id,source_kind,source_id,source_version_id,actor_id,reason)
    values ($1,'sourced_addition',$2,$3,$4,'Fixture for version provenance') returning source_work_id`;
  await assert.rejects(pool().query(insert, [original.id, response.id, original.versionId, stranger]), {code:'23503'});
  const result = await pool().query(insert, [original.id, response.id, response.versionId, stranger]);
  assert.equal(result.rows[0].source_work_id, response.id);
});

test('concurrent duplicate requests observe pending, conflict on a different body, and commit one work', async () => {
  const key = randomUUID();
  const blocker = await pool().connect();
  let first: ReturnType<typeof mutateWork> | undefined;
  try {
    await blocker.query('begin');
    await blocker.query('lock table public.works in share mode');
    first = mutateWork(owner, key, { kind: 'publish', body });
    // Make any async rejection observable even if the setup assertion fails.
    void first.catch(() => {});
    const until = Date.now() + 3000;
    let operation: string | undefined;
    while (!operation && Date.now() < until) {
      operation = (await pool().query('select id from public.operation_intents where account_id=$1 and intent_key=$2', [owner,key])).rows[0]?.id;
      if (!operation) await pause(15);
    }
    assert.ok(operation, 'Claim must be independently committed before the blocked business insert.');
    assert.equal((await getOperation(owner, operation)).state,'pending');
    assert.equal((await mutateWork(owner, key, { kind: 'publish', body })).status, 202);
    await assert.rejects(mutateWork(owner, key, { kind: 'publish', body: { ...body, reason: 'a different intent' } }), {code:'INTENT_MISMATCH'});
  } finally { await blocker.query('rollback'); blocker.release(); }
  const done = await first!;
  const replay = await mutateWork(owner, key, { kind:'publish', body });
  assert.equal(done.data!.id, replay.data!.id);
  assert.equal(done.operationId, replay.operationId);
  assert.equal((await getOperation(owner,done.operationId)).state,'succeeded');
  await assert.rejects(getOperation(stranger,done.operationId), { status:404 });
  assert.equal((await pool().query('select count(*)::int as n from public.content_versions where work_id=$1', [done.data!.id])).rows[0].n,1);
});

test('an abandoned claim is resumed by matching input without storing the text twice', async () => {
  const key = randomUUID();
  const digest = createHmac('sha256', process.env.POTATO_SECRET!).update(JSON.stringify(
    ['publish', 'zh', '饺子', '都能下锅煮', '饺子也是土豆', '周一', true])).digest('hex');
  const { rows } = await pool().query(`insert into public.operation_intents(account_id,operation,intent_key,digest,lease_until)
    values ($1,'publish',$2,$3,now()-interval '1 minute') returning id`, [owner,key,digest]);
  const recovered = await mutateWork(owner,key,{kind:'publish',body});
  assert.equal(recovered.operationId,rows[0].id);
  assert.equal(recovered.status,201);
  assert.equal((await pool().query('select execution_generation from public.operation_intents where id=$1',[rows[0].id])).rows[0].execution_generation,2);
});

test('withdrawal uses actor, revision and intent ordering; replay cannot disclose removed text', async () => {
  const key = randomUUID();
  const original = (await mutateWork(owner,key,{kind:'publish',body})).data!;
  const action = {kind:'withdraw' as const, id:original.id, revision:original.revision!};
  await assert.rejects(mutateWork(stranger,randomUUID(),action), {status:403,code:'OWNER_REQUIRED'});
  assert.equal((await mutateWork(owner,randomUUID(),{...action,revision:null})).status,428);
  assert.equal((await mutateWork(owner,randomUUID(),{...action,revision:0})).status,412);
  assert.equal((await getWork(original.id))?.id,original.id);
  const withdrawKey=randomUUID();
  const withdrawal = await mutateWork(owner,withdrawKey,action);
  assert.equal(withdrawal.status,200);
  assert.equal(withdrawal.data?.state,'withdrawn');
  assert.equal(withdrawal.data?.revision, original.revision! + 1);
  const replay = await mutateWork(owner,withdrawKey,action);
  assert.deepEqual(replay, withdrawal);
  assert.equal((await getOperation(owner, withdrawal.operationId)).result?.revision, original.revision! + 1);
  const hidden = await mutateWork(owner,key,{kind:'publish',body});
  assert.equal(hidden.status,410);
  assert.equal(hidden.data,undefined);
  assert.equal((await getOperation(owner,hidden.operationId)).result,undefined);
  assert.equal(await getWork(original.id),null);
  await assert.rejects(mutateWork(stranger,randomUUID(),action), {status:404});
  assert.equal((await listWorks('en',50)).items.some(w => w.id===original.id),false);
});

test('failed SQL publication rolls back the host and the fully associated object; forged speaker is refused', async () => {
  const id=randomUUID();
  await assert.rejects(pool().query('select public.create_s1_work($1,$2,$3,$4,$5,$6,$7)', [id,owner,'zh','饺子','','所以','署名']), {code:'23514'});
  assert.equal((await pool().query('select 1 from public.works where id=$1',[id])).rowCount,0);
  assert.equal((await pool().query('select 1 from public.use_objects where host_work_id=$1',[id])).rowCount,0);
  const work=(await publish()).data!;
  await assert.rejects(pool().query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
    values($1,$2,$3,'export','granted')`, [stranger,work.versionId,work.useObjectId]), {code:'23503'});
  await assert.rejects(listWorks('en',51), WorkError);
});

test('private data tables keep row-level protection independently of the HTTP handler', async () => {
  const sample = (await publish()).data!;
  const db = await pool().connect();
  // A test-only reader with SELECT granted still has no RLS policy that could expose raw content.
  const reader = 's1_reader_' + randomUUID().replaceAll('-', '');
  try {
    await db.query('begin');
    await db.query('create role ' + reader);
    await db.query('grant usage on schema public to ' + reader);
    await db.query('grant select on public.works,public.sentence_grants,public.operation_intents,public.content_versions to ' + reader);
    await db.query('set local role ' + reader);
    assert.equal((await db.query('select * from public.works where id=$1', [sample.id])).rowCount, 0);
    assert.equal((await db.query('select * from public.sentence_grants where sentence_version_id=$1', [sample.versionId])).rowCount, 0);
    assert.equal((await db.query('select * from public.operation_intents where account_id=$1', [owner])).rowCount, 0);
    assert.equal((await db.query('select * from public.content_versions where id=$1', [sample.versionId])).rowCount, 0);
    // Check the documented ordinary server role option: both its SELECT grant and
    // a policy for this table are needed. The policy disappears with the transaction.
    await db.query('reset role');
    await db.query("create policy rehearsal_work_read on public.works for select to " + reader + " using (state='published')");
    await db.query('set local role ' + reader);
    assert.equal((await db.query('select id from public.works where id=$1', [sample.id])).rowCount, 1);
    assert.equal((await db.query('select id from public.content_versions where id=$1', [sample.versionId])).rowCount, 0);
  } finally { await db.query('rollback'); db.release(); }
});

test('pagination resumes after the last work with signed filters and preserves an older boundary', async () => {
  const previous = (await publish()).data!.id;
  const latest = (await publish()).data!.id;
  const first = await listWorks('en', 1);
  assert.equal(first.items[0].id, latest);
  assert.ok(first.nextCursor);
  await publish();
  const second = await listWorks('en', 1, first.nextCursor!);
  assert.equal(second.items[0].id, previous);
  await assert.rejects(listWorks('zh', 1, first.nextCursor!), {code:'INVALID_CURSOR'});
  await assert.rejects(listWorks('en', 1, first.nextCursor! + 'a'), {code:'INVALID_CURSOR'});
});
