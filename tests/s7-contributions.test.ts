import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {promisify} from 'node:util';
import {mutateCommunity} from '../src/server/community';
import {getReferencedVersion} from '../src/server/community-read';
import {describeStanding,readMyContributions,readPublicProfile,listProfileWork,readReviewQueue,saveProfile,submitCuration} from '../src/server/contribution-reads';
import {appealContribution,decideContribution,registerRankEvidence,reportContribution} from '../src/server/contributions';
import {pool,requireLocalDatabase} from '../src/server/db';
import {setGrant} from '../src/server/grants';
import {readFactLinks} from '../src/server/local-facts';
import {createShrine,getShrine,publishShrine,readShrineInput,storeShrineAnswer} from '../src/server/shrine';
import {getFeaturedWorks,getOperation,getWork,mutateWork} from '../src/server/works';
import {specimens} from '../src/content/specimens';

const editor=randomUUID(),reviewer=randomUUID();
async function newActor(id=randomUUID()) {
  await pool().query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.test']);
  await pool().query('insert into public.accounts(id) values($1)',[id]);
  return id;
}
before(async()=>{
  requireLocalDatabase();
  await newActor(editor);
  await newActor(reviewer);
  await pool().query('insert into public.contribution_editors(account_id) values($1)',[editor]);
  await pool().query('insert into public.editorial_reviewers(account_id) values($1)',[reviewer]);
});
after(()=>pool().end());

const fiction=(line='落雪就像厨房的薯粉')=>({locale:'zh',credit:'本地测试作者',displayConsent:true,
  subject:'雪天的厨房',reason:'两种白色细粉都从高处落下',conclusion:line});
const recipe=(name:string,source?:{workId:string;versionId:string})=>({kind:'personal_recipe',locale:'zh',credit:'试做作者',displayConsent:true,
  recipe:{name,servings:2,minutes:35,ingredients:[{name:'洋芋',amount:'两枚'},{name:'盐',amount:'半勺'}],
    steps:['将洋芋蒸熟。','撒盐并压泥。'],result:'成品颗粒分明。'},
  ...(source?{source:{...source,kind:'reproduction',reason:'用自己的成品复现原版本所说的粉质。'}}:{})});
const fact=(label:string,correction?:{workId:string;versionId:string})=>({kind:'sourced_fact',locale:'zh',credit:'合成样本作者',displayConsent:true,
  fact:{title:'合成风物 · '+label,claim:'此虚构条目只用于测试 '+label,sources:[{title:'虚构公告 '+label,publisher:'虚构地方核验所',
    url:'https://example.invalid/synthetic/'+encodeURIComponent(label),locator:'合成第 000 号，第二条'}]},
  ...(correction?{correction:{...correction,reason:'按合成文件补充具体记载。'}}:{})});

async function publish(author:string,body:Record<string,unknown>=fiction()) {
  const r=await mutateWork(author,randomUUID(),{kind:'publish',body});
  assert.equal(r.status,201,JSON.stringify(r));
  return {...r.data!,id:r.data!.id,versionId:r.data!.versionId!,operationId:r.operationId};
}
async function register(versionId:string,kind='base',key=randomUUID()) {
  return registerRankEvidence(editor,key,{kind,versionId,reason:'按据核对独立贡献。'});
}
async function approve(versionId:string,kind='base',sourcesVerified=false) {
  const proposal=await register(versionId,kind);
  assert.equal(proposal.status,201,JSON.stringify(proposal));
  assert.equal(proposal.data?.state,'pending');
  const approved=await decideContribution(kind==='featured'?reviewer:editor,randomUUID(),proposal.data!.id,
    {verdict:'approved',reason:'已核对版本及具体新增。',sourcesVerified});
  assert.equal(approved.status,200,JSON.stringify(approved));
  return approved;
}
async function totals(author:string) {
  const {standing}=await readMyContributions(author);
  return [standing.points,standing.representatives,standing.level,standing.canApply];
}
async function workEvidence(workId:string) {
  return (await pool().query<{id:string;source_work_id:string;state:string}>(`select id,source_work_id,state from public.contribution_evidence
    where canonical_work_id=$1 order by id`,[workId])).rows;
}
function relation(work:{id:string;versionId:string}) {return {workId:work.id,versionId:work.versionId};}

test('each of the ten levels requires both thresholds and eligibility is recalculated from the attained level',async()=>{
  const points=[1,5,15,40,100,220,450,900,1800,3600],reps=[0,0,0,1,3,8,18,35,65,120];
  const level=async(p:number,w:number)=>(await pool().query<{level:number}>('select public.s7_level($1,$2) as level',[p,w])).rows[0].level;
  assert.equal(await level(0,0),0);
  assert.equal(await level(0,120),0);
  for(let i=0;i<10;i++) {
    assert.equal(await level(points[i],reps[i]),i+1);
    assert.equal(await level(points[i]-1,reps[i]),i);
    if(reps[i]>0) assert.equal(await level(points[i],reps[i]-1),i);
  }
  assert.equal(await level(3600,119),9);
  assert.equal(describeStanding({points:900,representatives:34,level:await level(900,34)}).canApply,false);
  assert.equal(describeStanding({points:900,representatives:35,level:await level(900,35)}).canApply,true);
});

test('history reconciles twice, accepts a formal S1 feature, and leaves the same three accepted atlas seeds pending in S7',async()=>{
  const copy=specimens.map(item=>item.id);
  const original=await newActor(),unqualified=await newActor();
  const featured=await publish(original,fiction('一条有正式 S1 决定的旧作品'));
  const pending=await publish(unqualified);
  const decision=randomUUID();
  await pool().query(`insert into public.editorial_decisions(id,editor_id,operation,intent_key,work_id,version_id,reason)
    values($1,$2,'feature',$1,$3,$4,'旧版有编辑决定')`,[decision,editor,featured.id,featured.versionId]);
  await pool().query(`insert into public.rank_evidence(canonical_work_id,source_kind,source_id,source_version_id,actor_id,review_id,reason)
    values($1,'featured',$2,$3,$4,$2,'旧版有编辑决定')`,[featured.id,decision,featured.versionId,editor]);
  const before=(await pool().query('select * from public.rank_evidence where canonical_work_id=any($1) order by id',[copy])).rows;
  const selected=async()=>(await getFeaturedWorks('zh')).filter(w=>copy.includes(w.id)).map(w=>[w.id,w.versionId]);
  const atlas=await selected();
  assert.equal(atlas.length,3);
  const cli=promisify(execFile);
  const run=(mode:string)=>cli(process.execPath,['--import','tsx','scripts/contributions.ts',mode],{env:process.env});
  assert.match((await run('audit')).stdout,/legacy_feature_missing_decision/);
  assert.deepEqual((await pool().query('select * from public.rank_evidence where canonical_work_id=any($1) order by id',[copy])).rows,before);
  assert.ok(JSON.parse((await run('backfill')).stdout).candidates>0);
  assert.deepEqual(JSON.parse((await run('backfill')).stdout),{candidates:0,evidence:0});
  assert.deepEqual(await selected(),atlas);
  assert.deepEqual((await pool().query('select * from public.rank_evidence where canonical_work_id=any($1) order by id',[copy])).rows,before);
  assert.equal((await pool().query(`select 1 from public.contributions where canonical_work_id=any($1)
    and state='pending'`,[copy])).rowCount,3);
  assert.equal((await pool().query('select 1 from public.contribution_evidence where canonical_work_id=any($1) and state=\'pending\'',[copy])).rowCount,3);
  assert.equal((await pool().query('select 1 from public.representative_works where canonical_work_id=any($1)',[copy])).rowCount,0);
  assert.deepEqual(await totals(original),[6,1,2,false]);
  assert.deepEqual(await totals(unqualified),[0,0,0,false]);
  assert.equal((await readMyContributions(unqualified)).base.find(item=>item.workId===pending.id)?.state,'pending');
});

test('a feature nomination requires a different independent reviewer before reaching the atlas or the ledgers',async()=>{
  const writer=await newActor(),proposer=await newActor();
  const work=await publish(writer,fiction('独立复核前不能上星图'));
  await pool().query('insert into public.contribution_editors(account_id) values($1)',[proposer]);
  const nomination=await registerRankEvidence(proposer,randomUUID(),{kind:'featured',versionId:work.versionId,reason:'有可核的独立观察。'});
  assert.equal(nomination.status,201);
  const caseId=nomination.data!.id;
  const verdict={verdict:'approved',reason:'核对了原版及可精选的具体新增。'};
  const accepted=()=>pool().query(`select 1 from public.rank_evidence where canonical_work_id=$1
    and source_kind='featured' and status='accepted'`,[work.id]);

  assert.equal((await decideContribution(proposer,randomUUID(),caseId,verdict)).status,403);
  await pool().query('insert into public.editorial_reviewers(account_id) values($1)',[proposer]);
  assert.equal((await decideContribution(proposer,randomUUID(),caseId,verdict)).status,403);
  await pool().query('insert into public.editorial_conflicts(reviewer_id,author_id) values($1,$2)',[writer,reviewer]);
  assert.equal((await decideContribution(reviewer,randomUUID(),caseId,verdict)).status,403);
  assert.equal((await readReviewQueue(proposer)).cases.some(item=>item.id===caseId),false);
  assert.equal((await accepted()).rowCount,0);
  assert.equal((await getFeaturedWorks('zh')).some(item=>item.id===work.id),false);
  assert.deepEqual(await totals(writer),[0,0,0,false]);

  await pool().query('delete from public.editorial_conflicts where reviewer_id=$1 and author_id=$2',[writer,reviewer]);
  assert.equal((await readReviewQueue(reviewer,caseId)).cases[0].id,caseId);
  assert.equal((await decideContribution(reviewer,randomUUID(),caseId,verdict)).status,200);
  const {rows:[record]}=await pool().query(`select c.requester_id,c.reviewer_id,c.state,d.reason from public.rank_evidence e
    join public.editorial_decisions d on d.id=e.source_id join public.editorial_cases c on c.id=e.review_id
    where e.canonical_work_id=$1 and e.status='accepted'`,[work.id]);
  assert.deepEqual(record,{requester_id:proposer,reviewer_id:reviewer,state:'approved',reason:verdict.reason});
  assert.equal((await getFeaturedWorks('zh')).some(item=>item.id===work.id),true);
  assert.deepEqual(await totals(writer),[6,1,2,false]);
});

test('features across versions and reposts, parallel remakes and idempotent replay share one representative work',async()=>{
  const writer=await newActor(),cookA=await newActor(),cookB=await newActor();
  const work=await publish(writer);
  const firstKey=randomUUID();
  const [one,two]=await Promise.all([register(work.versionId,'featured',firstKey),register(work.versionId,'featured',firstKey)]);
  const proposal=one.data?one:two;
  assert.equal(proposal.status,201);
  assert.deepEqual(await register(work.versionId,'featured',firstKey),proposal);
  assert.equal((await register(work.versionId,'featured')).data?.id,proposal.data!.id);
  const reviewKey=randomUUID(),decision={verdict:'approved',reason:'有可验证的新解释。'};
  const race=await Promise.all([decideContribution(reviewer,reviewKey,proposal.data!.id,decision),
    decideContribution(reviewer,reviewKey,proposal.data!.id,decision)]);
  assert.ok(race.every(outcome=>[200,202].includes(outcome.status)));
  assert.equal((await getOperation(reviewer,race[0].operationId)).result?.state,'approved');
  const alias=await mutateCommunity(cookA,randomUUID(),'reaction',work.id,{kind:'repost',sourceVersionId:work.versionId,locale:'zh',
    text:'转发这项观察。',credit:'转发人',displayConsent:true});
  assert.equal(alias.status,201);
  assert.equal((await register(alias.data!.versionId!,'featured')).data?.state,'counted');
  assert.deepEqual(await totals(cookA),[0,0,0,false]);

  const revised=await mutateCommunity(writer,randomUUID(),'version',work.id,{...fiction('同一个原作的修订'),expectedRevision:work.revision});
  assert.equal(revised.status,201);
  await approve(revised.data!.versionId!,'featured');
  const [a,b]=await Promise.all([publish(cookA,recipe('甲的试作',relation(work))),publish(cookB,recipe('乙的试作',relation(work)))]);
  await Promise.all([approve(a.versionId,'remake'),approve(b.versionId,'remake')]);
  const own=await publish(writer,recipe('作者自己的试作',relation(work)));
  assert.equal((await register(own.versionId,'remake')).code,'SELF_EVIDENCE');
  assert.deepEqual(await totals(writer),[6,1,2,false]);
  assert.deepEqual(await totals(cookA),[3,0,1,false]);
  assert.deepEqual(await totals(cookB),[3,0,1,false]);
  assert.equal((await workEvidence(work.id)).filter(e=>e.state==='counted').length,4);
});

for(const evidenceFirst of [true,false]) {
  test(`a recipe reaches 8 points and one representative work when ${evidenceFirst?'evidence':'the base'} qualifies first`,async()=>{
    const [writer,cook]=await Promise.all([newActor(),newActor()]);
    const original=await publish(writer,recipe('基础与复做的次序样本'));
    const response=await publish(cook,recipe('可核定的独立复做',relation(original)));
    if(evidenceFirst) {
      await approve(response.versionId,'remake');
      const waiting=await readMyContributions(writer);
      assert.deepEqual([waiting.standing.points,waiting.standing.representatives,waiting.base[0].state],[0,0,'pending']);
      assert.deepEqual([waiting.representatives[0].state,waiting.representatives[0].reason],['pending','AWAITING_BASE_QUALIFICATION']);
      assert.equal(waiting.evidence[0].state,'counted');
      await approve(original.versionId);
    } else {
      await approve(original.versionId);
      assert.deepEqual(await totals(writer),[3,0,1,false]);
      await approve(response.versionId,'remake');
    }
    const settled=await readMyContributions(writer);
    assert.deepEqual([settled.standing.points,settled.standing.representatives,settled.base[0].state],[8,1,'counted']);
    assert.equal(settled.representatives[0].state,'counted');
    assert.equal(settled.evidence.length,1);
    assert.equal(settled.evidence[0].state,'counted');
    assert.deepEqual(await totals(cook),[3,0,1,false]);
  });
}

test('independent disputes freeze new awards, keep the last standing, and revoke only the last effective evidence',async t=>{
  const writer=await newActor(),cook=await newActor(),peer=await newActor(),publicReader=await newActor();
  const work=await publish(writer);
  await approve(work.versionId);
  const [first,second]=await Promise.all([publish(cook,recipe('第一道复做',relation(work))),publish(peer,recipe('第二道复做',relation(work)))]);
  await Promise.all([approve(first.versionId,'remake'),approve(second.versionId,'remake')]);
  const e=await workEvidence(work.id);
  assert.equal(e.length,2);
  const revoke={verdict:'revoked',reason:'已独立核对，撤销此条代表作证明。'};
  const appeal=await appealContribution(writer,randomUUID(),e[0].id,{ledger:'evidence',reason:'请核对复做关系。'});
  assert.equal((await decideContribution(reviewer,randomUUID(),appeal.data!.id,revoke)).status,200);
  assert.deepEqual(await totals(writer),[6,1,2,false]);

  const {rows:staff}=await pool().query<{account_id:string}>('select account_id from public.editorial_reviewers where available');
  await pool().query('update public.editorial_reviewers set available=false');
  t.after(()=>pool().query('update public.editorial_reviewers set available=true where account_id=any($1)',[staff.map(row=>row.account_id)]));
  const report=await reportContribution(publicReader,randomUUID(),{ledger:'evidence',contributionId:e[1].id,reason:'这一条也需要独立核对'});
  assert.equal(report.status,201);
  assert.equal((await decideContribution(reviewer,randomUUID(),report.data!.id,revoke)).status,403);
  const unqualifiedRemake=await publish(peer,recipe('等待复核的另一道复做',relation(work)));
  const blocked=await register(unqualifiedRemake.versionId,'remake');
  assert.equal((await decideContribution(editor,randomUUID(),blocked.data!.id,{verdict:'approved',reason:'期望增加新证明'})).code,'RANK_DISPUTED');
  assert.deepEqual(await totals(writer),[6,1,2,false]);
  assert.equal((await readMyContributions(writer)).representatives[0].disputed,true);

  await pool().query('insert into public.editorial_reviewers(account_id) values($1),($2)',[writer,publicReader]);
  assert.equal((await decideContribution(writer,randomUUID(),report.data!.id,revoke)).status,403);
  assert.equal((await decideContribution(publicReader,randomUUID(),report.data!.id,revoke)).status,403);
  await pool().query('update public.editorial_reviewers set available=true where account_id=$1',[reviewer]);
  await pool().query('insert into public.editorial_conflicts(reviewer_id,author_id) values($1,$2)',[reviewer,writer]);
  assert.equal((await decideContribution(reviewer,randomUUID(),report.data!.id,revoke)).status,403);
  await pool().query('delete from public.editorial_conflicts where reviewer_id=$1 and author_id=$2',[reviewer,writer]);
  const resolution=await decideContribution(reviewer,randomUUID(),report.data!.id,revoke);
  assert.equal(resolution.status,200,JSON.stringify(resolution));
  assert.deepEqual(await totals(writer),[1,0,1,false]);
  assert.deepEqual(await totals(cook),[3,0,1,false]);
  const {rows:[event]}=await pool().query('select standing_changes from public.contribution_review_actions where case_id=$1',[report.data!.id]);
  assert.deepEqual(event.standing_changes,[{accountId:writer,previousPoints:6,points:1,previousRepresentatives:1,representatives:0,previousLevel:2,level:1}]);
});

for(const hasRemake of [false,true]) {
  test(hasRemake?'an editorial takedown withdraws the feature and retains the representative award backed by a remake':
    'an editorial takedown withdraws the sole feature, removes the representative award and keeps the base point',async()=>{
    const [writer,cook]=await Promise.all([newActor(),newActor()]);
    const work=await publish(writer);
    await approve(work.versionId,'featured');
    if(hasRemake) {
      const made=await publish(cook,recipe('仍有效的独立实做',relation(work)));
      await approve(made.versionId,'remake');
    }
    assert.deepEqual(await totals(writer),[6,1,2,false]);
    const edited=await mutateCommunity(writer,randomUUID(),'version',work.id,{...fiction('等候精选复核的新版'),expectedRevision:work.revision});
    const pendingFeature=await register(edited.data!.versionId!,'featured');
    const reason='经复核撤展此版的内容。';
    const {rows:[proposal]}=await pool().query("select public.decide_s1_editorial($1,'takedown',$2,$3,$4,$5) as id",
      [editor,randomUUID(),work.id,edited.data!.versionId,reason]);
    const resolve=async(actor:string)=>(await pool().query("select public.resolve_s2_editorial($1,$2,'approved') as state",
      [actor,proposal.id])).rows[0].state;
    assert.equal(await resolve(editor),'pending_independent_review');
    assert.equal(await resolve(reviewer),'approved');
    assert.equal(await resolve(reviewer),'approved');
    assert.equal(await getWork(work.id),null);
    assert.equal((await decideContribution(reviewer,randomUUID(),pendingFeature.data!.id,
      {verdict:'approved',reason:'尝试通过撤展前提议的精选。'})).code,'WORK_NOT_PUBLIC');
    const {rows:[evidence]}=await pool().query(`select e.id,e.state,r.status from public.contribution_evidence e
      join public.rank_evidence r on r.id=e.rank_evidence_id where e.canonical_work_id=$1 and e.source_kind='featured'`,[work.id]);
    assert.equal(evidence.state,'withdrawn');
    assert.equal(evidence.status,'withdrawn');
    const [points,representatives,level]=hasRemake?[6,1,2]:[1,0,1];
    const privateView=await readMyContributions(writer);
    assert.deepEqual([privateView.standing.points,privateView.standing.representatives,privateView.standing.level],[points,representatives,level]);
    assert.equal(privateView.base[0].state,'counted');
    assert.equal(privateView.evidence.find(item=>item.id===evidence.id)?.reviewReason,reason);
    assert.equal(privateView.representatives[0].reviewReason,reason);
    const {rows:audits}=await pool().query(`select r.reason,a.actor_id,a.verdict,a.standing_changes from public.contribution_reviews r
      join public.contribution_review_actions a on a.case_id=r.id where r.editorial_decision_id=$1`,[proposal.id]);
    assert.deepEqual(audits,[{reason,actor_id:reviewer,verdict:'revoked',standing_changes:[{
      accountId:writer,previousPoints:6,points,previousRepresentatives:1,representatives,previousLevel:2,level,
    }]}]);
    const appeal=await appealContribution(writer,randomUUID(),evidence.id,{ledger:'evidence',reason:'请复核因撤展失效的精选。'});
    assert.equal(appeal.status,201);
    assert.equal((await decideContribution(reviewer,randomUUID(),appeal.data!.id,
      {verdict:'restored',reason:'尝试恢复该依据。'})).code,'FEATURE_WITHDRAWN');
  });
}

test('parallel submission reuses one case per work and one per directly reported ledger item',async()=>{
  const [writer,reader]=await Promise.all([newActor(),newActor()]);
  const work=await publish(writer);
  await approve(work.versionId);
  const id=(await readMyContributions(writer)).base[0].id;
  const direct=(why:string)=>reportContribution(reader,randomUUID(),{contributionId:id,ledger:'base',reason:why});
  const ordinary=(why:string)=>mutateCommunity(reader,randomUUID(),'report',work.id,{workId:work.id,reason:why});
  const [a,b,c,d]=await Promise.all([direct('一条直接举报。'),ordinary('从作品页提交。'),
    direct('换一个理由再次提交。'),ordinary('同一作品的另一份举报。')]);
  assert.ok([a,b,c,d].every(outcome=>outcome.status===201));
  assert.equal(c.data?.id,a.data?.id);
  assert.deepEqual(b.data?.disputeIds,d.data?.disputeIds);
  assert.notEqual(b.data?.disputeIds?.[0],a.data?.id);
  const {rows}=await pool().query(`select id,ledger_kind from public.contribution_reviews
    where requested_by=$1 and work_id=$2 and closed_at is null order by ledger_kind`,[reader,work.id]);
  assert.deepEqual(rows,[{id:a.data?.id,ledger_kind:'base'},{id:b.data?.disputeIds?.[0],ledger_kind:'work'}]);
  assert.equal((await pool().query('select id from public.reports where reporter_id=$1 and work_id=$2',[reader,work.id])).rowCount,2);
});

test('all twelve ordinary reports are saved after the account has used ten work disputes',async()=>{
  const reader=await newActor();
  const results=[];
  const workIds=[];
  for(let i=0;i<12;i++) {
    const work=await publish(await newActor(),fiction('单独作者的普通举报样本 '+i));
    workIds.push(work.id);
    results.push(await mutateCommunity(reader,randomUUID(),'report',work.id,{workId:work.id,reason:'请核对作品样本 '+i}));
  }
  assert.ok(results.every(outcome=>outcome.status===201));
  assert.ok(results.slice(0,10).every(outcome=>outcome.data?.disputeIds?.length===1));
  for(const outcome of results.slice(10)) {
    assert.equal(outcome.data?.disputeIds,undefined);
    assert.equal(outcome.data?.disputeSkipped,'quota');
    assert.match(outcome.data?.disputeResetAt??'',/T00:00:00\.000Z$/);
    assert.equal((await getOperation(reader,outcome.operationId)).result?.disputeSkipped,'quota');
  }
  assert.equal((await pool().query('select id from public.reports where reporter_id=$1 and work_id=any($2)',[reader,workIds])).rowCount,12);
  assert.equal((await pool().query("select id from public.contribution_reviews where requested_by=$1 and kind='work_report'",[reader])).rowCount,10);
});

test('eleven approved remakes leave a work report openable and every ledger item separately actionable',async()=>{
  const [writer,reader]=await Promise.all([newActor(),newActor()]);
  const original=await publish(writer,recipe('有十一份实做的原作'));
  await approve(original.versionId);
  for(let i=0;i<11;i++) {
    const response=await publish(await newActor(),recipe('独立复做 '+i,relation(original)));
    await approve(response.versionId,'remake');
  }
  assert.deepEqual(await totals(writer),[8,1,2,false]);
  const options={workId:original.id,reason:'请复核作品和证据。'};
  const reports=await Promise.all([mutateCommunity(reader,randomUUID(),'report',original.id,options),
    mutateCommunity(reader,randomUUID(),'report',original.id,{...options,reason:'重复举报这件作品。'})]);
  assert.ok(reports.every(outcome=>outcome.status===201));
  assert.equal((await pool().query('select id from public.reports where reporter_id=$1 and work_id=$2',[reader,original.id])).rowCount,2);
  assert.equal(reports[0].data?.disputeIds?.length,1);
  assert.deepEqual(reports[0].data?.disputeIds,reports[1].data?.disputeIds);
  const caseId=reports[0].data!.disputeIds![0];
  const caseCount=async()=>(await pool().query('select id from public.contribution_reviews where requested_by=$1 and work_id=$2',[reader,original.id])).rowCount;
  assert.equal(await caseCount(),1);
  const items=(await readReviewQueue(reviewer,caseId)).cases[0].workItems!;
  assert.equal(items.filter(item=>item.ledger==='evidence').length,11);
  const evidence=items.find(item=>item.ledger==='evidence')!;
  const representative=items.find(item=>item.ledger==='representative')!;
  const base=items.find(item=>item.ledger==='base')!;
  const decide=(item:{id:string;ledger:string},reason:string,actor=reviewer)=>decideContribution(actor,randomUUID(),caseId,
    {item:{ledger:item.ledger,id:item.id},verdict:'revoked',reason});
  const {rows:[cook]}=await pool().query('select owner_id from public.works where id=$1',[evidence.workId]);
  await pool().query('insert into public.editorial_conflicts(reviewer_id,author_id) values($1,$2)',[reviewer,cook.owner_id]);
  assert.equal((await decide(evidence,'尝试裁决涉及利益关联的依据。')).status,403);
  assert.equal((await decideContribution(reviewer,randomUUID(),caseId,{verdict:'closed',reason:'尝试从整个案号解除冻结。'})).status,403);
  await pool().query('delete from public.editorial_conflicts where reviewer_id=$1 and author_id=$2',[reviewer,cook.owner_id]);
  assert.equal((await decide(base,'尝试以普通编辑身份裁决。',editor)).status,403);
  assert.equal((await decide({...evidence,id:randomUUID()},'不在这件作品的证据范围。')).status,403);
  assert.equal((await decide(evidence,'仅第一条复做依据失效。')).status,200);
  assert.equal((await workEvidence(original.id)).filter(item=>item.state==='counted').length,10);
  assert.deepEqual(await totals(writer),[8,1,2,false]);
  assert.equal((await readMyContributions(writer)).evidence.find(item=>item.id===evidence.id)?.reviewReason,'仅第一条复做依据失效。');
  assert.equal((await decide(representative,'剩余复做依据经逐项核对后撤销。')).status,200);
  assert.deepEqual(await totals(writer),[3,0,1,false]);
  assert.equal((await decide(base,'原作基础项经独立核对后撤销。')).status,200);
  assert.deepEqual(await totals(writer),[0,0,0,false]);
  assert.equal((await readReviewQueue(reviewer,caseId)).cases[0].id,caseId);
  assert.equal(await caseCount(),1);
  assert.equal((await decideContribution(reviewer,randomUUID(),caseId,{verdict:'closed',reason:'作品争议的各项裁决已记录。'})).status,200);
  const {rows:actions}=await pool().query(`select target_ledger,target_id,verdict,reason from public.contribution_review_actions
    where case_id=$1 order by created_at`,[caseId]);
  assert.deepEqual(actions.map(action=>[action.target_ledger,action.target_id,action.verdict]),
    [['evidence',evidence.id,'revoked'],['representative',representative.id,'revoked'],['base',base.id,'revoked'],[null,null,'closed']]);
  assert.ok(actions.every(action=>action.reason.length>0));
});

test('only new disputes use the UTC cap and direct reports and appeals keep their 429 receipts',async()=>{
  const [writer,reader]=await Promise.all([newActor(),newActor()]);
  const first=await publish(reader);
  await approve(first.versionId);
  const own=(await readMyContributions(reader)).base[0].id;
  const reportFromWork=(workId:string)=>mutateCommunity(reader,randomUUID(),'report',workId,{workId,reason:'请核对这项贡献。'});
  assert.equal((await appealContribution(reader,randomUUID(),own,{ledger:'base',reason:'请核对我的贡献。'})).status,201);
  for(let i=0;i<8;i++) assert.equal((await reportFromWork((await publish(writer)).id)).status,201);

  const works=await Promise.all([publish(writer),publish(writer)]);
  await Promise.all(works.map(work=>approve(work.versionId)));
  const {base}=await readMyContributions(writer);
  const requests=works.map(work=>({contributionId:base.find(item=>item.workId===work.id)!.id,ledger:'base',reason:'第十案的并发争用。'}));
  const keys=requests.map(()=>randomUUID());
  const race=await Promise.all(requests.map((request,i)=>reportContribution(reader,keys[i],request)));
  assert.deepEqual(race.map(outcome=>outcome.status).sort(),[201,429]);
  const refused=race.findIndex(outcome=>outcome.status===429);
  const limited=race[refused];
  assert.equal(limited.code,'CONTRIBUTION_DISPUTE_LIMIT');
  assert.match(limited.resetAt??'',/T00:00:00\.000Z$/);
  assert.ok(Date.parse(limited.resetAt!)>Date.now());
  assert.equal((await getOperation(reader,limited.operationId)).resetAt,limited.resetAt);
  assert.deepEqual(await reportContribution(reader,keys[refused],requests[refused]),limited);
  const accepted=1-refused;
  assert.equal((await reportContribution(reader,randomUUID(),{...requests[accepted],reason:'有未结案时仍可复用。'})).data?.id,race[accepted].data?.id);
  const anotherOwn=await publish(reader);
  await approve(anotherOwn.versionId);
  const extraBase=(await readMyContributions(reader)).base.find(item=>item.workId===anotherOwn.id)!.id;
  const appeal=await appealContribution(reader,randomUUID(),extraBase,{ledger:'base',reason:'没有额度可新开申诉。'});
  assert.equal(appeal.status,429);
  assert.equal(appeal.resetAt,limited.resetAt);
  const {rows:[count]}=await pool().query(`select count(*)::int as uses from public.contribution_reviews
    where requested_by=$1 and kind in ('report','appeal','work_report')`,[reader]);
  assert.equal(count.uses,10);
});

test('an independent decision can close eligible reports on one item and stores a reason on each case',async()=>{
  const [writer,readerA,readerB,otherReviewer]=await Promise.all([newActor(),newActor(),newActor(),newActor()]);
  await pool().query('insert into public.editorial_reviewers(account_id) values($1)',[otherReviewer]);
  const work=await publish(writer);
  await approve(work.versionId);
  const item=(await readMyContributions(writer)).base[0].id;
  const report=(actor:string,why:string)=>reportContribution(actor,randomUUID(),{ledger:'base',contributionId:item,reason:why});
  const [a,b,conflicted]=await Promise.all([report(readerA,'甲的理由。'),report(readerB,'乙的理由。'),report(reviewer,'复核人提交的举报。')]);
  const own=await appealContribution(writer,randomUUID(),item,{ledger:'base',reason:'作者申诉。'});
  const verdict={verdict:'dismissed',reason:'核对各举报涉及的同一个账本项后驳回。',closeRelatedReports:true};
  const id=a.data!.id;
  const key=randomUUID();
  const resolved=await decideContribution(reviewer,key,id,verdict);
  assert.equal(resolved.data?.relatedClosed,1);
  assert.deepEqual(await decideContribution(reviewer,key,id,verdict),resolved);
  const {rows:closed}=await pool().query(`select r.id,r.reason,a.reason as decision from public.contribution_reviews r
    join public.contribution_review_actions a on a.case_id=r.id where r.id=any($1) and r.closed_at is not null order by r.reason`,
    [[id,b.data!.id,conflicted.data!.id,own.data!.id]]);
  assert.equal(closed.length,2);
  assert.deepEqual(new Set(closed.map(row=>row.reason)),new Set(['甲的理由。','乙的理由。']));
  assert.ok(closed.every(row=>row.decision===verdict.reason));
  assert.equal((await readMyContributions(writer)).base[0].disputed,true);
  assert.equal((await decideContribution(reviewer,randomUUID(),conflicted.data!.id,verdict)).status,403);
  assert.equal((await decideContribution(otherReviewer,randomUUID(),conflicted.data!.id,verdict)).data?.relatedClosed,0);
  assert.equal((await decideContribution(otherReviewer,randomUUID(),own.data!.id,{verdict:'dismissed',reason:'申诉独立处理。'})).status,200);
  assert.equal((await readMyContributions(writer)).base[0].disputed,false);
});

test('a provisional qualification can only be suspended through an independent dispute',async()=>{
  const writer=await newActor();
  const work=await publish(writer);
  const proposal=await register(work.versionId);
  const hold={verdict:'suspended',reason:'需要独立核对原作归属。'};
  assert.equal((await decideContribution(reviewer,randomUUID(),proposal.data!.id,hold)).code,'INVALID_DECISION');
  const {base}=await readMyContributions(writer);
  const dispute=await appealContribution(writer,randomUUID(),base[0].id,{ledger:'base',reason:'请核对这项贡献的归属。'});
  assert.equal((await decideContribution(editor,randomUUID(),dispute.data!.id,hold)).status,403);
  assert.equal((await decideContribution(reviewer,randomUUID(),dispute.data!.id,hold)).data?.state,'suspended');
  assert.equal((await decideContribution(editor,randomUUID(),proposal.data!.id,{verdict:'approved',reason:'尝试在争议中核定。'})).code,'RANK_DISPUTED');
  assert.deepEqual(await totals(writer),[0,0,0,false]);
});

test('independent merge leaves the original owner credited and retains review reasons',async()=>{
  const author=await newActor(),other=await newActor();
  const original=await publish(author),duplicate=await publish(other);
  await approve(original.versionId,'featured');
  await approve(duplicate.versionId,'featured');
  const {base}=await readMyContributions(other);
  const disputed=await appealContribution(other,randomUUID(),base[0].id,{ledger:'base',reason:'两份投稿的新增内容实际相同。'});
  const suspended=await decideContribution(reviewer,randomUUID(),disputed.data!.id,{verdict:'suspended',reason:'等待归属说明。'});
  assert.equal(suspended.data?.state,'suspended');
  assert.deepEqual(await totals(other),[6,1,2,false]);
  const merge=await decideContribution(reviewer,randomUUID(),disputed.data!.id,
    {verdict:'merged',mergeTargetId:original.versionId,reason:'已确定首项的原作者，合并重复记录。'});
  assert.equal(merge.status,200,JSON.stringify(merge));
  assert.deepEqual(await totals(author),[6,1,2,false]);
  assert.deepEqual(await totals(other),[0,0,0,false]);
  assert.equal((await readMyContributions(other)).base[0].mergedWorkId,original.id);
  assert.equal((await pool().query('select 1 from public.contribution_review_actions where case_id=$1',[disputed.data!.id])).rowCount,2);
});

test('field notes stay private until authority is verified and independent sourced additions preserve both exact versions',async()=>{
  const author=await newActor(),another=await newActor();
  const noSource=fact('缺出处');
  noSource.fact.sources=[];
  assert.equal((await mutateWork(author,randomUUID(),{kind:'publish',body:noSource})).code,'FACT_SOURCE_REQUIRED');
  const body=fact('初版'),original=await publish(author,body);
  assert.equal(original.state,'pending_review');
  assert.equal(await getWork(original.id),null);
  const registration=await register(original.versionId);
  assert.equal((await decideContribution(editor,randomUUID(),registration.data!.id,{verdict:'approved',reason:'未填写核对标记。'})).code,
    'FACT_SOURCES_UNVERIFIED');
  assert.equal(await getWork(original.id),null);
  await approve(original.versionId,'base',true);
  assert.equal((await getWork(original.id))?.fact?.title,body.fact.title);
  assert.equal((await getOperation(author,original.operationId)).result?.state,'approved');
  const own=await publish(author,fact('作者自己的增补',relation(original)));
  assert.equal((await register(own.versionId,'sourced_addition')).code,'SELF_EVIDENCE');
  assert.equal((await readReviewQueue(editor)).candidates.find(item=>item.id===own.versionId)?.kind,'base');
  await approve(own.versionId,'base',true);
  assert.deepEqual(await totals(author),[6,0,2,false]);

  const addition=await publish(another,fact('别人的有源增补',relation(original)));
  await approve(addition.versionId,'sourced_addition',true);
  assert.deepEqual(await totals(author),[11,1,2,false]);
  assert.deepEqual(await totals(another),[3,0,1,false]);
  assert.equal((await readFactLinks(addition.id))[0].versionId,original.versionId);
  assert.ok((await readFactLinks(original.id)).some(link=>link.versionId===addition.versionId));

  const additionRevision=await mutateCommunity(another,randomUUID(),'version',addition.id,
    {...fact('增补的修订版'),expectedRevision:(await getWork(addition.id))!.revision});
  const revisedAdditionId=additionRevision.data!.versionId!;
  assert.equal((await readReviewQueue(editor)).candidates.find(item=>item.id===revisedAdditionId)?.kind,'base');
  assert.equal((await getWork(addition.id))?.versionId,addition.versionId);
  await approve(revisedAdditionId,'base',true);
  assert.equal((await getWork(addition.id))?.versionId,revisedAdditionId);
  assert.equal((await readFactLinks(addition.id))[0].versionId,original.versionId);
  assert.deepEqual(await totals(author),[11,1,2,false]);
  assert.deepEqual(await totals(another),[3,0,1,false]);

  const current=await getWork(original.id);
  const newer=await mutateCommunity(author,randomUUID(),'version',original.id,{...fact('修订版'),expectedRevision:current!.revision});
  assert.equal(newer.data?.state,'pending_review');
  assert.equal((await getWork(original.id))?.versionId,original.versionId);
  assert.equal(await getReferencedVersion(original.id,newer.data!.versionId!),null);
  await approve(newer.data!.versionId!,'base',true);
  assert.equal((await getWork(original.id))?.versionId,newer.data!.versionId);
  assert.equal((await readFactLinks(addition.id))[0].versionId,original.versionId);
  assert.equal((await getReferencedVersion(original.id,original.versionId))?.fact?.title,body.fact.title);
  const saved=await getWork(original.id);
  assert.equal((await mutateWork(author,randomUUID(),{kind:'withdraw',id:original.id,revision:saved!.revision})).status,200);
  const [origin]=await readFactLinks(addition.id);
  assert.equal(origin.workId,null);
  assert.equal(origin.title,null);
  assert.equal(origin.reason,null);
  assert.equal((await getWork(addition.id))?.fact?.title,'合成风物 · 增补的修订版');
  assert.deepEqual(await totals(author),[11,1,2,false]);
});

test('public passport lists only explicit author choices and private totals stay behind the owner projection',async()=>{
  const author=await newActor(),other=await newActor();
  const shown=await publish(author,fiction('主动列出的标题')),hidden=await publish(author,fiction('未列出的标题'));
  await saveProfile(author,'测试昵称','测试口味');
  await approve(hidden.versionId);
  await assert.rejects(listProfileWork(other,shown.id,true),{status:404});
  await listProfileWork(author,shown.id,true);
  assert.deepEqual(await readPublicProfile(author,'zh'),{nickname:'测试昵称',taste:'测试口味',title:'沾泥路人',
    works:[{id:shown.id,title:'主动列出的标题',stampCode:'fiction'}]});
  assert.equal((await readMyContributions(author)).standing.points,1);
  await assert.rejects(submitCuration(author,randomUUID(),'门槛未达时不能提交'),{status:403,code:'CURATION_LEVEL_REQUIRED'});
  await listProfileWork(author,shown.id,false);
  assert.deepEqual((await readPublicProfile(author,'zh'))?.works,[]);
});

test('a version-pinned S2 explanation only earns its base point after the editor qualifies it',async()=>{
  const original=await newActor(),speaker=await newActor();
  const source=await publish(original);
  const reply=await mutateCommunity(speaker,randomUUID(),'reply',source.id,{locale:'zh',displayConsent:true,credit:'接话作者',
    text:'踩过薄雪才会扬粉。',reason:'脚步带起粉末的细节解释了相似处。',sourceVersionId:source.versionId});
  assert.equal(reply.status,201);
  assert.deepEqual(await totals(speaker),[0,0,0,false]);
  const {rows:[edge]}=await pool().query('select to_version_id,author_id from public.reference_edges where from_version_id=$1',
    [reply.data!.versionId]);
  assert.deepEqual(edge,{to_version_id:source.versionId,author_id:speaker});
  await approve(reply.data!.versionId!);
  assert.deepEqual(await totals(speaker),[1,0,1,false]);
  assert.deepEqual(await totals(original),[0,0,0,false]);
});

test('an AI suggestion and its container feature stay out of the ledgers while the human cook can earn base points',async()=>{
  const host=await newActor(),cook=await newActor();
  const shrine=await createShrine(host,randomUUID(),{kind:'shrine',mode:'recipe',locale:'zh',text:'问一份做法',credit:'提问人'});
  const object=shrine.data!.id,workId=shrine.data!.workId!;
  const question=(await getShrine(object,host))!.parts[0].versionId;
  assert.equal((await setGrant(host,randomUUID(),question,object,'ai_submit',{state:'granted'},new Headers({'If-None-Match':'*'}))).status,200);
  const db=await pool().connect();
  let answer:string;
  try {
    await db.query('begin');
    const input=await readShrineInput(db,host,object,question);
    answer=await storeShrineAnswer(db,object,'zh','recipe',{text:'AI 条件荐菜',independent:true,
      recipe:{name:'条件荐菜',minutes:20,servings:2,ingredients:['洋芋 两枚'],steps:['蒸软。']}},input);
    await db.query('commit');
  } catch(error) {
    await db.query('rollback');
    throw error;
  } finally {db.release();}
  const preview=(await getShrine(object,host))!;
  const published=await publishShrine(host,randomUUID(),object,{sentenceVersionIds:[answer],versionId:preview.versionId,expectedRevision:preview.revision});
  assert.equal(published.status,200);
  const {rows:[feature]}=await pool().query("select public.decide_s1_editorial($1,'feature',$2,$3,$4,'容器精选') as id",
    [editor,randomUUID(),workId,preview.versionId]);
  assert.equal((await pool().query("select public.resolve_s2_editorial($1,$2,'approved') as state",[reviewer,feature.id])).rows[0].state,'approved');
  assert.equal((await workEvidence(workId))[0].state,'pending');
  const made=await publish(cook,recipe('真人接回的实做',{workId,versionId:answer}));
  assert.equal((await register(made.versionId,'remake')).code,'INVALID_EVIDENCE_VERSION');
  await approve(made.versionId);
  assert.deepEqual(await totals(host),[0,0,0,false]);
  assert.deepEqual(await totals(cook),[3,0,1,false]);
});
