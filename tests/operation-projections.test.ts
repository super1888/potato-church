import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after, before, test} from 'node:test';
import {mutateCommunity} from '../src/server/community';
import {pool, requireLocalDatabase} from '../src/server/db';
import {createDuo, getDuo, publishDuo, setGrant} from '../src/server/grants';
import {getOperation, mutateWork, type WorkOutcome} from '../src/server/works';

const author = randomUUID(), responder = randomUUID();
before(async () => {
  requireLocalDatabase();
  for (const id of [author,responder]) {
    await pool().query('insert into auth.users(id,email) values($1,$2)', [id,id+'@example.test']);
  }
});
after(async () => { await pool().end(); });

async function original() {
  const result = await mutateWork(author,randomUUID(),{kind:'publish',body:{
    locale:'zh',subject:'薯名',reason:'都在土里长大',conclusion:'我们叫洋芋',credit:'甲',displayConsent:true,
  }});
  assert.equal(result.status,201);
  return result.data!;
}

async function checkReplay(actor:string, first:WorkOutcome, retry:()=>Promise<WorkOutcome>) {
  const replay = await retry();
  assert.equal(replay.operationId,first.operationId);
  const receipt = await getOperation(actor,first.operationId);
  assert.equal(receipt.state,'succeeded');
  assert.equal(receipt.status,replay.status);
  assert.equal(receipt.code,replay.code);
  assert.deepEqual(receipt.result,replay.data);
  return replay;
}

test('reply, authored reaction and version receipts resolve the current work, then report withdrawal without its words', async () => {
  const source = await original();
  const line = {locale:'zh',credit:'乙',text:'我到午休才熟',reason:'把炖熟比作睡熟',displayConsent:true};
  const agreementKey = randomUUID();
  const assent = () => mutateCommunity(responder,agreementKey,'reaction',source.id,{kind:'agree',sourceVersionId:source.versionId});
  const agreement = await assent();
  assert.equal(agreement.status,200);
  for (const operation of ['reply','reaction'] as const) {
    const key = randomUUID(), editKey = randomUUID();
    const body = {sourceVersionId:source.versionId,...line,...(operation==='reaction'?{kind:'challenge'}:{})};
    const post = () => mutateCommunity(responder,key,operation,source.id,body);
    const first = await post();
    assert.equal(first.status,201);
    const id = first.data!.id;
    const edit = () => mutateCommunity(responder,editKey,'version',id,{
      ...line,text:'傍晚才熟',expectedRevision:first.data!.revision,
    });
    const second = await edit();
    assert.equal(second.status,201);
    const latest = await mutateCommunity(responder,randomUUID(),'version',id,{
      ...line,text:'I ripen at night.',locale:'en',expectedRevision:second.data!.revision,
    });
    assert.equal(latest.status,201);
    for (const replay of [await checkReplay(responder,first,post),await checkReplay(responder,second,edit)]) {
      assert.equal(replay.data?.revision,latest.data!.revision);
      assert.equal(replay.data?.versionId,latest.data!.versionId);
      assert.equal(replay.data?.sharePath,'/en/works/'+id);
      assert.ok(!JSON.stringify(replay).includes(line.text));
    }
    await assert.rejects(getOperation(author,first.operationId),{status:404});
    if (operation==='reply') {
      assert.equal((await mutateWork(responder,randomUUID(),{kind:'withdraw',id,revision:latest.data!.revision!})).status,200);
    } else {
      await pool().query("update public.works set state='moderated',revision=revision+1 where id=$1",[id]);
    }
    for (const gone of [await checkReplay(responder,first,post),await checkReplay(responder,second,edit)]) {
      assert.equal(gone.status,410);
      assert.equal(gone.code,'WORK_WITHDRAWN');
      assert.equal(gone.data,undefined);
    }
  }
  // Assent committed a vote; it did not create a work.
  assert.equal((await mutateWork(author,randomUUID(),{kind:'withdraw',id:source.id,revision:source.revision!})).status,200);
  assert.deepEqual((await checkReplay(responder,agreement,assent)).data,agreement.data);
});

test('grant and duo publication receipts follow live permissions, selection revisions and host retirement', async () => {
  const source = await original();
  const answer = await mutateCommunity(responder,randomUUID(),'reply',source.id,{sourceVersionId:source.versionId,
    locale:'zh',credit:'乙',text:'灶台等着它',reason:'洋芋入锅',displayConsent:true});
  assert.equal(answer.status,201);
  const ids = [source.versionId!,answer.data!.versionId!];
  const created = await createDuo(author,randomUUID(),{kind:'duo',sentenceVersionIds:ids});
  assert.equal(created.status,201);
  const object = created.data!.id;
  const initial = new Headers({'If-None-Match':'*'});
  const grantKey = randomUUID();
  const allow = () => setGrant(responder,grantKey,ids[1],object,'display',{state:'granted'},initial);
  const consent = await allow();
  assert.equal(consent.status,200);
  assert.equal((await setGrant(author,randomUUID(),ids[0],object,'display',{state:'granted'},initial)).status,200);
  const card = (await getDuo(object,author))!;
  const publishKey = randomUUID();
  const publish = () => publishDuo(author,publishKey,object,{versionId:card.versionId,expectedRevision:card.revision,sentenceVersionIds:ids});
  const publication = await publish();
  assert.equal(publication.status,200);
  const approved = await checkReplay(responder,consent,allow);
  assert.deepEqual(Reflect.get(approved.data!,'projection'),{purpose:'display',permitted:true,publicDisplay:true});
  await assert.rejects(getOperation(author,consent.operationId),{status:404});
  assert.equal((await setGrant(responder,randomUUID(),ids[1],object,'display',
    {state:'withdrawn',expectedRevision:consent.data!.revision},new Headers())).status,200);
  const revoked = await checkReplay(responder,consent,allow);
  assert.equal(revoked.data!.revision,2);
  assert.equal(revoked.data!.state,'withdrawn');
  assert.deepEqual(Reflect.get(revoked.data!,'projection'),{purpose:'display',permitted:false,publicDisplay:false});
  const partial = await checkReplay(author,publication,publish);
  const latest = (await getDuo(object,author))!;
  assert.equal(partial.status,200);
  assert.equal(partial.data!.revision,latest.revision);
  assert.equal(Reflect.get(partial.data!,'workRevision'),latest.workRevision);
  assert.ok(!JSON.stringify(partial).includes('灶台等着它'));
  assert.equal((await mutateWork(author,randomUUID(),{kind:'withdraw',id:card.cardWorkId,revision:latest.workRevision})).status,200);
  const gone = await checkReplay(author,publication,publish);
  assert.equal(gone.status,410);
  assert.equal(gone.code,'WORK_WITHDRAWN');
  assert.equal(gone.data,undefined);
});
