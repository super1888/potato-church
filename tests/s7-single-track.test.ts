import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {after,before,test} from 'node:test';
import pg from 'pg';
import {readMyContributions,submitCuration} from '../src/server/contribution-reads';
import {decideContribution,registerRankEvidence,reportContribution} from '../src/server/contributions';
import {pool,requireLocalDatabase} from '../src/server/db';
import {mutateWork} from '../src/server/works';

const editor=randomUUID(),reviewer=randomUUID(),responder=randomUUID();
const databaseName='s7_tracks_'+randomUUID().replaceAll('-','');
let admin:pg.Client|undefined;
let originalUrl:string;
let isolated=false;
async function account(id=randomUUID()) {
  await pool().query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.test']);
  await pool().query('insert into public.accounts(id) values($1)',[id]);
  return id;
}
before(async()=>{
  originalUrl=requireLocalDatabase();
  admin=new pg.Client({connectionString:originalUrl});
  await admin.connect();
  await admin.query('create database '+databaseName);
  const url=new URL(originalUrl);
  url.pathname='/'+databaseName;
  process.env.DATABASE_URL=url.href;
  isolated=true;
  await pool().query(readFileSync('supabase/local-auth.sql','utf8'));
  for(const migration of readdirSync('supabase/migrations').filter(name=>name.endsWith('.sql')).sort())
    await pool().query(readFileSync('supabase/migrations/'+migration,'utf8'));
  for(const id of [editor,reviewer,responder]) await account(id);
  await pool().query('insert into public.contribution_editors(account_id) values($1)',[editor]);
  await pool().query('insert into public.editorial_reviewers(account_id) values($1)',[reviewer]);
});
after(async()=>{
  if(isolated) {
    await pool().end();
    process.env.DATABASE_URL=originalUrl;
  }
  if(admin) {
    await admin.query('drop database if exists '+databaseName);
    await admin.end();
  }
});

type Direction='fiction'|'kitchen'|'local';
async function prepare(author:string,direction:Direction,count:number,features:number) {
  const db=await pool().connect();
  let ids:string[],last:{workId:string;versionId:string};
  try {
    await db.query('begin');
    await db.query(`create temporary table rank_fixture on commit drop as
      select n,gen_random_uuid() as work_id,gen_random_uuid() as version_id,gen_random_uuid() as object_id
      from generate_series(1,$1::int) n`,[count]);
    await db.query('insert into public.works(id,owner_id) select work_id,$1 from rank_fixture',[author]);
    await db.query("insert into public.use_objects(id,host_work_id,owner_id,kind) select object_id,work_id,$1,'single' from rank_fixture",[author]);
    await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,stamp_code,credit,body)
      select version_id,work_id,1,$1,'zh',
        case $2 when 'fiction' then 'fiction' when 'kitchen' then 'personal_recipe' else 'sourced_fact' end,'合成验收作者',
        case $2 when 'fiction' then jsonb_build_object('subject','合成命题 '||n,'reason','合成观察与解释 '||n,'conclusion','合成歪理 '||n)
        when 'kitchen' then jsonb_build_object('recipe',jsonb_build_object('name','合成实做 '||n,'servings',2,'minutes',n+1,
          'ingredients',jsonb_build_array('洋芋 '||n||' 克'),'ingredientAmounts',jsonb_build_array(jsonb_build_object('name','洋芋','amount',n||' 克')),
          'steps',jsonb_build_array('合成步骤 '||n),'result','合成成品记录 '||n))
        else jsonb_build_object('fact',jsonb_build_object('title','合成风物 '||n,'claim','合成主张 '||n,
          'sources',jsonb_build_array(jsonb_build_object('title','合成公告','publisher','虚构档案馆',
          'url','https://example.invalid/fixture/'||n,'locator','虚构文号 '||n))))
        end from rank_fixture`,[author,direction]);
    await db.query('insert into public.work_parts select version_id,1,version_id from rank_fixture');
    await db.query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
      select $1,version_id,object_id,'display','granted' from rank_fixture`,[author]);
    if(direction==='local') await db.query('insert into public.local_fact_editions(version_id,expected_work_revision) select version_id,0 from rank_fixture');
    else await db.query(`update public.works w set current_version_id=f.version_id,state='published',revision=1,published_at=statement_timestamp()
      from rank_fixture f where w.id=f.work_id`);

    // Generate source records and pending cases only. Each synthetic decision
    // runs through the very same resolver and settlement entry as the API.
    await db.query(`insert into public.contribution_evidence(canonical_work_id,canonical_version_id,source_kind,source_id,
      source_work_id,source_version_id,reason) select work_id,version_id,'featured',gen_random_uuid(),work_id,version_id,'合成精选证据'
      from rank_fixture where n<=$1`,[features]);
    const {rows}=await db.query<{id:string}>(`insert into public.contribution_reviews
      (kind,work_id,version_id,contribution_id,evidence_id,requested_by,reason)
      select 'qualification',f.work_id,f.version_id,case when e.id is null then public.s7_candidate(f.version_id) end,
        e.id,$1,'合成核定输入' from rank_fixture f left join public.contribution_evidence e on e.canonical_work_id=f.work_id
      order by f.n returning id`,[editor]);
    ids=rows.map(row=>row.id);
    last=(await db.query<typeof last>('select work_id as "workId",version_id as "versionId" from rank_fixture where n=$1',[count])).rows[0];
    await db.query('commit');
  } catch(error) {
    await db.query('rollback').catch(()=>{});
    throw error;
  } finally {db.release();}
  for(let offset=0;offset<ids.length;offset+=50) {
    const chunk=ids.slice(offset,offset+50);
    const {rows}=await pool().query<{result:{state:string}}>(`select public.resolve_s2_editorial(
      case when r.evidence_id is null then $1::uuid else $3::uuid end,r.id,'approved','合成验收的独立增量',null,true) as result
      from unnest($2::uuid[]) ids(id) join public.contribution_reviews r using(id)`,[editor,chunk,reviewer]);
    assert.equal(rows.length,chunk.length);
    assert.ok(rows.every(row=>row.result.state==='approved'));
  }
  return last;
}

async function finalAward(direction:Direction,original:{workId:string;versionId:string}) {
  let versionId=original.versionId;
  let kind='featured';
  if(direction==='kitchen') {
    const result=await mutateWork(responder,randomUUID(),{kind:'publish',body:{kind:'personal_recipe',locale:'zh',credit:'复做验收账号',displayConsent:true,
      recipe:{name:'同法复做成品',ingredients:[{name:'土豆',amount:'300 克'}],steps:['蒸软后捣碎。'],servings:2,minutes:25,result:'保留颗粒。'},
      source:{...original,kind:'reproduction',reason:'按原方复做并记录蒸软质地。'}}});
    assert.equal(result.status,201,JSON.stringify(result));versionId=result.data!.versionId!;kind='remake';
  }
  if(direction==='local') {
    const result=await mutateWork(responder,randomUUID(),{kind:'publish',body:{kind:'sourced_fact',locale:'zh',credit:'增补验收账号',displayConsent:true,
      fact:{title:'合成地方记录的新信息',claim:'虚构标准补充了一个测试边界。',
        sources:[{title:'合成更正公告',publisher:'虚构档案馆',url:'https://example.invalid/fixture/last-addition',locator:'虚构第 01 号'}]},
      correction:{...original,reason:'补入一项原版未载的合成信息。'}}});
    assert.equal(result.status,201,JSON.stringify(result));versionId=result.data!.versionId!;kind='sourced_addition';
  }
  const proposed=await registerRankEvidence(editor,randomUUID(),{kind,versionId,reason:'末件代表作的验收证据'});
  assert.equal(proposed.status,201,JSON.stringify(proposed));
  assert.equal((await decideContribution(kind==='featured'?reviewer:editor,randomUUID(),proposed.data!.id,
    {verdict:'approved',reason:'核对末件真实入口',sourcesVerified:true})).status,200);
}

for(const direction of ['fiction','kitchen','local'] as const) {
  test(`single-track ${direction} reaches Lv.10 on the first new representative award after 3595 points and 119 works`,{timeout:150_000},async()=>{
    const writer=await account();
    const target=await prepare(writer,direction,direction==='fiction'?3000:1000,119);
    const before=await readMyContributions(writer);
    assert.deepEqual([before.standing.points,before.standing.representatives,before.standing.level],[3595,119,9]);
    assert.equal(new Set(before.base.map(row=>row.direction)).size,1);
    await finalAward(direction,target);
    const result=await readMyContributions(writer);
    assert.deepEqual([result.standing.points,result.standing.representatives,result.standing.level],[3600,120,10]);
    assert.equal(result.standing.next,null);
  });
}

test('the unique disputed support preserves Lv.8 and curation until an independent decision removes it',{timeout:120_000},async t=>{
  const author=await account(),reader=await account();
  await prepare(author,'fiction',725,35);
  const enrolled=await readMyContributions(author);
  assert.deepEqual([enrolled.standing.points,enrolled.standing.representatives,enrolled.standing.level,enrolled.standing.canApply],[900,35,8,true]);
  const evidence=enrolled.evidence.find(item=>item.state==='counted')!;
  const {rows:active}=await pool().query<{account_id:string}>('select account_id from public.editorial_reviewers where available');
  await pool().query('update public.editorial_reviewers set available=false');
  t.after(()=>pool().query('update public.editorial_reviewers set available=true where account_id=any($1)',[active.map(row=>row.account_id)]));
  const disputed=await reportContribution(reader,randomUUID(),{contributionId:evidence.id,ledger:'evidence',reason:'请复核唯一依据'});
  assert.equal(disputed.status,201);
  const decide={verdict:'revoked',reason:'独立核定后撤销末条依据'};
  assert.equal((await decideContribution(reviewer,randomUUID(),disputed.data!.id,decide)).status,403);
  assert.equal((await readMyContributions(author)).evidence.find(row=>row.id===evidence.id)?.disputed,true);
  assert.equal((await readMyContributions(author)).standing.canApply,true);
  const prior=randomUUID();
  await submitCuration(author,prior,'仍有申请资格');
  await pool().query('update public.editorial_reviewers set available=true where account_id=$1',[reviewer]);
  assert.equal((await decideContribution(reviewer,randomUUID(),disputed.data!.id,decide)).status,200);
  const demoted=(await readMyContributions(author)).standing;
  assert.deepEqual([demoted.points,demoted.representatives,demoted.level,demoted.canApply],[895,34,7,false]);
  await assert.rejects(submitCuration(author,randomUUID(),'降阶后提交新申请'),{status:403,code:'CURATION_LEVEL_REQUIRED'});
  await submitCuration(author,prior,'仍有申请资格');
});
