import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {after,before,test} from 'node:test';
import {GET as scheduledCleanup} from '../app/api/v1/maintenance/exports/route';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createExport,ExportQuotaError,readExport,readExportPage} from '../src/server/exports';
import {getSingleExportOptions} from '../src/server/export-inputs';
import {createDuo,setGrant} from '../src/server/grants';
import {readInscriptionInputs,storeInscription} from '../src/server/ai-card';
import {mutateCommunity} from '../src/server/community';
import {createShrine,readShrineInput,storeShrineAnswer} from '../src/server/shrine';
import {getOperation,mutateWork} from '../src/server/works';
import {ExportEnvelopeError,renderTickets} from '../src/server/ticket-render';

const owner=randomUUID(),partner=randomUUID(),outsider=randomUUID();
before(async()=>{
  requireLocalDatabase();
  for(const id of [owner,partner,outsider]) await pool().query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.test']);
});
after(()=>pool().end());
async function original(actor=owner) {
  const a=(await mutateWork(actor,randomUUID(),{kind:'publish',body:{
    locale:'zh',subject:'午餐',reason:'都能煮熟',conclusion:'午餐是洋芋',credit:'山野甲',displayConsent:true,
  }})).data!;
  return {workId:a.id,useObjectId:a.useObjectId!,version:a.versionId!};
}

async function newExporter() {
  const actor=randomUUID();
  await pool().query('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
  const host=await original(actor);
  await grant(actor,host.version,host.useObjectId,'export');
  return {actor,req:await selection(host,[host.version])};
}
async function grant(actor:string,id:string,object:string,purpose:string,state='granted',revision?:number) {
  const pre:Record<string,string>=revision?{'if-match':String(revision)}:{'if-none-match':'*'};
  const result=await setGrant(actor,randomUUID(),id,object,purpose,{state},new Headers(pre));
  assert.equal(result.status,200);
}
type Target={workId:string;useObjectId:string};
async function selection(target:Target,ids:string[],opts:Record<string,unknown>={}) {
  const {rows:[row]}=await pool().query('select revision from public.use_objects where id=$1',[target.useObjectId]);
  return {workId:target.workId,useObjectId:target.useObjectId,template:'museum-ticket',locale:'zh',expectedRevision:row.revision,
    sentenceVersionIds:ids,excerpt:false,...opts};
}
async function recipe(count:number,ingredients=12) {
  const target=await original(),id=randomUUID();
  const structure={name:'洋芋萝卜炖菜 / Family potato recipe',minutes:40,servings:4,
    ingredients:Array.from({length:ingredients},(_,i)=>'洋芋 '+(100+i)+' g'),
    steps:Array.from({length:count},()=> '清洗洋芋，加入 10 ml 清水。')};
  const db=await pool().connect();
  try {
    await db.query('begin');
    await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,credit,stamp_code,body)
      values ($1,$2,2,$3,'zh',$4,'personal_recipe',$5)`,[id,target.workId,owner,'南方家庭记录员'.padEnd(40,'A'),{recipe:structure}]);
    await db.query('insert into public.work_parts values($1,1,$1)',[id]);
    await db.query('update public.works set current_version_id=$1,revision=revision+1 where id=$2',[id,target.workId]);
    await db.query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
      values($1,$2,$3,'display','granted')`,[owner,id,target.useObjectId]);
    await db.query('commit');
  } catch(e){await db.query('rollback');throw e;} finally{db.release();}
  await grant(owner,id,target.useObjectId,'export');
  return {...target,version:id};
}

test('single export binds host, locale, complete translation, base rights, actor and immutable grant revisions',async()=>{
  const s=await original(),other=await original();
  const en=(await pool().query('select public.create_s1_translation($1,$2,$3,$4,$5,$6,$7) as id',
    [s.workId,owner,'en','Lunch','Both are cooked','Lunch is a potato','Translator'])).rows[0].id;
  await grant(owner,en,s.useObjectId,'export');
  const translated=()=>selection(s,[en],{locale:'en'});
  assert.equal((await createExport(owner,randomUUID(),await translated())).code,'EXPORT_GRANT_REQUIRED');
  await grant(owner,s.version,s.useObjectId,'export');
  const request=await translated(),key=randomUUID();
  await assert.rejects(createExport(owner,randomUUID(),{...request,workId:other.workId}),{status:404});
  await assert.rejects(createExport(outsider,randomUUID(),request),{status:404});
  assert.equal((await createExport(owner,randomUUID(),{...request,expectedRevision:undefined})).status,428);
  assert.equal((await createExport(owner,randomUUID(),{...request,expectedRevision:1})).status,412);
  await assert.rejects(createExport(owner,randomUUID(),{...request,extra:2}),{status:422});
  const ticket=await createExport(owner,key,request);
  assert.equal(ticket.status,201);
  const id=ticket.data!.id;
  assert.deepEqual((await readExport(owner,id))?.pages.map(p=>p.versionIds),[[en]]);
  assert.equal((await readExport(owner,id))?.sourceUrl,process.env.APP_ORIGIN+'/en/works/'+s.workId);
  const capitalized=await createExport(owner,randomUUID(),{...request,workId:s.workId.toUpperCase(),useObjectId:s.useObjectId.toUpperCase()});
  assert.equal(capitalized.status,201);
  assert.equal((await readExport(owner,capitalized.data!.id))?.sourceUrl,process.env.APP_ORIGIN+'/en/works/'+s.workId);
  assert.equal((await createExport(owner,key,request)).data!.id,id);
  await assert.rejects(createExport(owner,key,{...request,locale:'zh'}),{status:409});
  assert.equal(await readExportPage(outsider,id,1),null);
  await assert.rejects(getOperation(outsider,ticket.operationId),{status:404});
  assert.equal((await readExportPage(owner,id,1))?.png?.readUInt32BE(16),1200);
  assert.equal((await readExportPage(owner,id,1))?.png?.readUInt32BE(20),1600);
  assert.equal((await readExportPage(owner,id,1,true))?.png,undefined);
  await grant(owner,s.version,s.useObjectId,'display','withdrawn',1);
  assert.equal(await readExportPage(owner,id,1),null);
  assert.equal((await pool().query('select png from public.ticket_export_pages where export_id=$1',[id])).rows[0].png,null);
  await grant(owner,s.version,s.useObjectId,'display','granted',2);
  assert.equal(await readExportPage(owner,id,1),null);
  assert.equal((await createExport(owner,key,request)).status,410);
  assert.equal((await getOperation(owner,ticket.operationId)).status,410);
  assert.equal((await createExport(owner,randomUUID(),await translated())).status,201);
});

test('only one of two concurrent claims can use the twentieth export, and replay stays free',async()=>{
  const {actor,req}=await newExporter();
  let pixels:Awaited<ReturnType<typeof renderTickets>>|undefined;
  let renders=0;
  const render:typeof renderTickets=async input=>{renders++;return pixels??=await renderTickets(input);};
  for(let i=0;i<19;i++) assert.equal((await createExport(actor,randomUUID(),req,new Headers(),render)).status,201);

  const keys=[randomUUID(),randomUUID()];
  const attempts=await Promise.allSettled(keys.map(key=>createExport(actor,key,req,new Headers(),render)));
  const succeeded=attempts.findIndex(result=>result.status==='fulfilled');
  assert.notEqual(succeeded,-1);
  const winner=attempts[succeeded],loser=attempts[1-succeeded];
  assert.ok(winner.status==='fulfilled'&&winner.value.status===201);
  assert.ok(loser.status==='rejected'&&loser.reason instanceof ExportQuotaError);
  const tomorrow=new Date();
  tomorrow.setUTCHours(24,0,0,0);
  assert.equal(loser.reason.resetAt.toISOString(),tomorrow.toISOString());
  await assert.rejects(createExport(actor,randomUUID(),req,new Headers(),render),{status:429,code:'EXPORT_DAILY_LIMIT'});
  assert.equal((await createExport(actor,keys[succeeded],req,new Headers(),render)).operationId,winner.value.operationId);
  await assert.rejects(createExport(actor,keys[succeeded],{...req,excerpt:true},new Headers(),render),{status:409});
  assert.equal(renders,20);
  const {rows}=await pool().query(`select state,count(*)::integer as count from public.operation_intents
    where operation='export' and account_id=$1 group by state`,[actor]);
  assert.deepEqual(rows,[{state:'succeeded',count:20}]);
});

test('failed editions count against the 60-attempt limit and the final slot is atomic',async()=>{
  const {actor,req}=await newExporter();
  let renders=0;
  const tooLong:typeof renderTickets=async()=>{
    renders++;
    throw new ExportEnvelopeError({reason:'PAGE_LIMIT',block:1,label:'接话',maxPages:4});
  };
  for(let i=0;i<59;i++) assert.equal((await createExport(actor,randomUUID(),req,new Headers(),tooLong)).status,422);
  const keys=[randomUUID(),randomUUID()];
  const results=await Promise.allSettled(keys.map(key=>createExport(actor,key,req,new Headers(),tooLong)));
  const accepted=results.findIndex(result=>result.status==='fulfilled');
  assert.notEqual(accepted,-1);
  const rejected=results[1-accepted];
  assert.ok(rejected.status==='rejected'&&rejected.reason instanceof ExportQuotaError);
  assert.match(rejected.reason.resetAt.toISOString(),/T00:00:00\.000Z$/);
  assert.equal((await createExport(actor,keys[accepted],req,new Headers(),tooLong)).code,'EXPORT_ENVELOPE');
  assert.equal(renders,60);
  const {rows}=await pool().query("select state,count(*)::integer as count from public.operation_intents where account_id=$1 and operation='export' group by state",[actor]);
  assert.deepEqual(rows,[{state:'failed',count:60}]);
});

test('a configurable quota counts a live lease, then bars its expired holder from committing against a reused slot',async t=>{
  const previous=process.env.POTATO_EXPORT_DAILY_LIMIT;
  process.env.POTATO_EXPORT_DAILY_LIMIT='1';
  t.after(()=>{if(previous===undefined) delete process.env.POTATO_EXPORT_DAILY_LIMIT; else process.env.POTATO_EXPORT_DAILY_LIMIT=previous;});
  const {actor,req}=await newExporter(),key=randomUUID();
  const started=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
  const first=createExport(actor,key,req,new Headers(),async input=>{
    started.resolve();
    await resume.promise;
    return renderTickets(input);
  });
  await Promise.race([started.promise,first.then(()=>{throw new Error('Did not enter renderer');})]);
  try {
    const pending=await createExport(actor,key,req);
    assert.equal(pending.status,202);
    const {rows:[row]}=await pool().query(`select extract(epoch from lease_until-clock_timestamp())::int as remaining
      from public.operation_intents where id=$1`,[pending.operationId]);
    assert.ok(row.remaining>25&&row.remaining<=30);
    await assert.rejects(createExport(actor,randomUUID(),req),{status:429});
    await pool().query("update public.operation_intents set lease_until=clock_timestamp()-interval '1 second' where id=$1",[pending.operationId]);
    assert.equal((await createExport(actor,randomUUID(),req)).status,201);
  } finally {resume.resolve();}
  assert.equal((await first).status,202);
  assert.equal((await pool().query('select 1 from public.ticket_exports where account_id=$1',[actor])).rowCount,1);
});

test('expiry removes PNGs on a page read, receipt replay and maintenance run while preserving the manifests',async t=>{
  const {actor,req}=await newExporter();
  const previous=process.env.POTATO_EXPORT_RETENTION_DAYS;
  process.env.POTATO_EXPORT_RETENTION_DAYS='2';
  t.after(()=>{if(previous===undefined) delete process.env.POTATO_EXPORT_RETENTION_DAYS; else process.env.POTATO_EXPORT_RETENTION_DAYS=previous;});
  const storedPages=(id:string)=>pool().query(`select content_range,version_ids,png is not null as available
    from public.ticket_export_pages where export_id=$1`,[id]).then(result=>result.rows);
  for(const path of ['page','receipt','maintenance'] as const) {
    const key=randomUUID(),receipt=await createExport(actor,key,req);
    assert.equal(receipt.status,201);
    const id=receipt.operationId;
    const {rows:[row]}=await pool().query(`select extract(epoch from pixels_expires_at-clock_timestamp())::int as remaining
      from public.ticket_exports where id=$1`,[id]);
    assert.ok(row.remaining>172790&&row.remaining<=172800);
    const old=await storedPages(id);
    assert.ok(old.length===1&&old[0].available);
    await pool().query("update public.ticket_exports set pixels_expires_at=clock_timestamp()-interval '1 second' where id=$1",[id]);
    if(path==='page') await assert.rejects(readExportPage(actor,id,1),{status:410,code:'EXPORT_EXPIRED'});
    if(path==='receipt') assert.equal((await createExport(actor,key,req)).code,'EXPORT_EXPIRED');
    if(path==='maintenance') {
      const cleaned=execFileSync(process.execPath,['--import','tsx','scripts/exports-cleanup.ts'],{encoding:'utf8'});
      assert.match(cleaned,/Purged PNGs: 1/);
    }
    assert.deepEqual(await storedPages(id),old.map(p=>({...p,available:false})));
    await assert.rejects(readExportPage(actor,id,1,true),{status:410,code:'EXPORT_EXPIRED'});
    assert.match((await getOperation(actor,id)).code??'',/^EXPORT_EXPIRED$/);
    assert.equal((await createExport(actor,key,req)).status,410);
    assert.equal(await readExportPage(outsider,id,1),null);
  }
});

test('only the Vercel cron secret can invoke scheduled pixel removal',async t=>{
  const previous=process.env.CRON_SECRET,secret=randomUUID();
  process.env.CRON_SECRET=secret;
  t.after(()=>{if(previous===undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET=previous;});
  const {actor,req}=await newExporter();
  const result=await createExport(actor,randomUUID(),req);
  await pool().query("update public.ticket_exports set pixels_expires_at=clock_timestamp()-interval '1 second' where id=$1",[result.operationId]);
  const call=(token?:string)=>scheduledCleanup(new Request('http://127.0.0.1/api/v1/maintenance/exports',{
    headers:token?{authorization:'Bearer '+token}:{},
  }));
  assert.equal((await call()).status,404);
  assert.equal((await call(randomUUID())).status,404);
  assert.equal((await pool().query('select png is not null as has_png from public.ticket_export_pages where export_id=$1',[result.operationId])).rows[0].has_png,true);
  const cleaned=await call(secret);
  assert.equal(cleaned.status,200);
  assert.equal(cleaned.headers.get('cache-control'),'private, no-store');
  assert.deepEqual(await cleaned.json(),{data:{purgedPages:1}});
  assert.deepEqual(await (await call(secret)).json(),{data:{purgedPages:0}});
});

test('revocation while pixels are private discards all rendered pages and leaves a durable failed intent',async()=>{
  const s=await original();
  await grant(owner,s.version,s.useObjectId,'export');
  const req=await selection(s,[s.version]),key=randomUUID();
  const rendered=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
  const creating=createExport(owner,key,req,new Headers(),async input=>{
    const pages=await renderTickets(input);
    rendered.resolve();
    await resume.promise;
    return pages;
  });
  await Promise.race([rendered.promise,creating.then(()=>{throw new Error('Did not enter renderer');})]);
  try {
    const repeat=await createExport(owner,key,req);
    assert.equal(repeat.status,202);
    assert.equal((await getOperation(owner,repeat.operationId)).state,'pending');
    await grant(owner,s.version,s.useObjectId,'export','withdrawn',1);
    assert.equal((await getOperation(owner,repeat.operationId)).status,410);
    assert.equal((await createExport(owner,key,req)).status,410);
  } finally {resume.resolve();}
  const failure=await creating;
  assert.equal(failure.status,410);
  assert.equal((await pool().query('select 1 from public.ticket_exports where id=$1',[failure.operationId])).rowCount,0);
  assert.equal((await createExport(owner,key,req)).status,410);
  assert.equal((await getOperation(owner,failure.operationId)).state,'failed');
});

test('a matching request can take over an expired renderer, which cannot commit a second edition',async()=>{
  const s=await original();
  await grant(owner,s.version,s.useObjectId,'export');
  const req=await selection(s,[s.version]),key=randomUUID();
  const started=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
  const abandoned=createExport(owner,key,req,new Headers(),async input=>{
    started.resolve();
    await resume.promise;
    return renderTickets(input);
  });
  await Promise.race([started.promise,abandoned.then(()=>{throw new Error('Did not enter renderer');})]);
  let id:string;
  try {
    const pending=await createExport(owner,key,req);
    assert.equal(pending.status,202);
    id=pending.operationId;
    await pool().query("update public.operation_intents set lease_until=clock_timestamp()-interval '1 second' where id=$1",[id]);
    assert.equal((await getOperation(owner,id)).retryable,true);
    const recovered=await createExport(owner,key,req);
    assert.equal(recovered.status,201);
    assert.equal(recovered.data!.id,id);
  } finally {resume.resolve();}
  assert.equal((await abandoned).data!.id,id);
  assert.equal((await pool().query('select id from public.ticket_exports where use_object_id=$1',[s.useObjectId])).rowCount,1);
});

test('AI duo inscription requires its own export and the precise ai_submit and export grants of both selected inputs',async()=>{
  const s=await original();
  const reply=(await mutateCommunity(partner,randomUUID(),'reply',s.workId,{sourceVersionId:s.version,locale:'en',text:'Hot lunch',
    reason:'Fresh from the pot',credit:'B',displayConsent:true})).data!;
  const humans=[s.version,reply.versionId!];
  const card=(await createDuo(owner,randomUUID(),{kind:'duo',sentenceVersionIds:humans})).data!;
  const t={useObjectId:card.id,workId:card.workId!};
  for(const [i,id] of humans.entries()) for(const purpose of ['ai_submit','export']) await grant([owner,partner][i],id,card.id,purpose);
  const db=await pool().connect();
  let ai:string;
  try{
    await db.query('begin');
    ai=await storeInscription(db,card.id,'en','The patient potato.',await readInscriptionInputs(db,owner,card.id,humans));
    await db.query('commit');
  }catch(e){await db.query('rollback');throw e;}finally{db.release();}
  const ids=[...humans,ai],req=()=>selection(t,ids);
  assert.equal((await createExport(owner,randomUUID(),await req())).code,'EXPORT_GRANT_REQUIRED');
  await grant(owner,ai,card.id,'export');
  assert.equal((await createExport(owner,randomUUID(),await selection(t,[ai,s.version]))).code,'TWO_SPEAKERS_REQUIRED');
  const ticket=await createExport(partner,randomUUID(),await req());
  assert.equal(ticket.status,201);
  assert.equal((await readExport(partner,ticket.data!.id))?.pages.length,1);
  assert.equal(await readExport(owner,ticket.data!.id),null);
  await grant(partner,reply.versionId!,card.id,'ai_submit','withdrawn',1);
  assert.equal(await readExportPage(partner,ticket.data!.id,1),null);
  await grant(partner,reply.versionId!,card.id,'ai_submit','granted',2);
  assert.equal((await createExport(owner,randomUUID(),await req())).status,410);
  assert.equal((await createExport(owner,randomUUID(),await selection(t,humans))).status,201);
});

test('dependent private shrine translations must print the consenting question together; authorized fact claims keep source dependency',async()=>{
  for(const mode of ['translation','fact'] as const) {
    const s=(await createShrine(owner,randomUUID(),{kind:'shrine',mode,locale:'zh',text:'土豆原语？',credit:'私人作者'})).data!;
    const q=(await pool().query("select id from public.content_versions where work_id=$1 and content_kind='shrine_question'",[s.workId])).rows[0].id;
    await grant(owner,q,s.id,'ai_submit');
    const target={useObjectId:s.id,workId:s.workId!};
    const sourceId='ticket-fact-'+randomUUID(),claim='Potatoes grow.';
    if(mode==='fact') await pool().query(`insert into public.authoritative_sources(id,topic,locale,title,url,claim_zh,claim_en)
      values($1,'test','en','Field notes','https://example.test/source','土豆会生长。',$2)`,[sourceId,claim]);
    const db=await pool().connect();
    let answer:string;
    try{
      await db.query('begin');
      answer=await storeShrineAnswer(db,s.id,'en',mode,mode==='translation'?{text:'What did the potato say?'}:
        {text:claim,claims:[{sourceId,text:claim}],independent:true},await readShrineInput(db,owner,s.id,q));
      await db.query('commit');
    }catch(e){await db.query('rollback');throw e;}finally{db.release();}
    await grant(owner,answer,s.id,'export');
    let ids=[answer];
    if(mode==='translation') {
      assert.equal((await createExport(owner,randomUUID(),await selection(target,[q,answer]))).code,'EXPORT_GRANT_REQUIRED');
      await grant(owner,q,s.id,'export');
      assert.equal((await createExport(owner,randomUUID(),await selection(target,[answer]))).code,'QUESTION_SELECTION_REQUIRED');
      ids=[q,answer];
    }
    const ticket=await createExport(owner,randomUUID(),await selection(target,ids));
    assert.equal(ticket.status,201);
    assert.equal((await pool().query('select state from public.works where id=$1',[s.workId])).rows[0].state,'private');
    if(mode==='fact') {
      const role='ticket_web_'+randomUUID().replaceAll('-','');
      await pool().query('create role '+role+' nologin bypassrls');
      try {
        await pool().query('grant usage on schema public to '+role);
        await pool().query('grant select on public.works,public.use_objects,public.content_versions,public.work_parts,public.sentence_grants,public.publications,public.publication_parts,public.authoritative_sources to '+role);
        await pool().query('grant update(revision) on public.works to '+role);
        await pool().query('grant select,insert,update on public.operation_intents to '+role);
        await pool().query('grant select,insert,update on public.ticket_export_attempt_days to '+role);
        await pool().query('grant select,insert on public.ticket_exports,public.ticket_export_pages to '+role);
        await pool().query('grant update(png) on public.ticket_export_pages to '+role);
        await pool().query('grant execute on function public.lock_ticket_fact_sources(uuid,uuid[]) to '+role);
        const program=`(async()=>{
          const assert=require('node:assert/strict'),{pool}=require('./src/server/db.ts');
          const {createExport,readExportPage}=require('./src/server/exports.ts');
          const db=pool();
          try {
            assert.equal((await db.query('select current_user as role')).rows[0].role,process.env.TICKET_TEST_ROLE);
            await assert.rejects(db.query('update public.authoritative_sources set active=false where id=$1',[process.env.TICKET_TEST_SOURCE]),{code:'42501'});
            const result=await createExport(process.env.TICKET_TEST_OWNER,crypto.randomUUID(),JSON.parse(process.env.TICKET_TEST_REQUEST));
            assert.equal(result.status,201);
            assert.equal((await readExportPage(process.env.TICKET_TEST_OWNER,result.data.id,1)).png.readUInt32BE(16),1200);
          } finally {await db.end();}
        })().catch(error=>{console.error(error);process.exitCode=1;});`;
        execFileSync(process.execPath,['--import','tsx','-e',program],{env:{...process.env,PGOPTIONS:'-c role='+role,
          TICKET_TEST_ROLE:role,TICKET_TEST_OWNER:owner,TICKET_TEST_SOURCE:sourceId,TICKET_TEST_REQUEST:JSON.stringify(await selection(target,ids))}});
      } finally {
        await pool().query('drop owned by '+role);await pool().query('drop role '+role);
      }
      // The revised fact is still public, but its previously authorized pixels are stale.
      await pool().query("update public.authoritative_sources set title='Updated field notes' where id=$1",[sourceId]);
      assert.equal(await readExportPage(owner,ticket.data!.id,1),null);
      assert.equal((await pool().query('select png from public.ticket_export_pages where export_id=$1',[ticket.data!.id])).rows[0].png,null);
      await pool().query('update public.authoritative_sources set active=false where id=$1',[sourceId]);
      await pool().query('update public.authoritative_sources set active=true where id=$1',[sourceId]);
      assert.equal((await getOperation(owner,ticket.operationId)).status,410);
      assert.equal((await createExport(owner,randomUUID(),await selection(target,ids))).status,201);
    }
  }
});

test('authorized recipes use full-size pages, report overflow on replay, and accept an explicitly marked whole-step excerpt',async()=>{
  const bounded=await recipe(10);
  const full=await createExport(owner,randomUUID(),await selection(bounded,[bounded.version]));
  assert.equal(full.status,201);
  const info=await readExport(owner,full.data!.id);
  assert.equal(info?.pages.length,4);
  for(const page of info!.pages) {
    const bytes:Buffer=(await readExportPage(owner,info!.id,page.n))!.png!;
    assert.equal(bytes.readUInt32BE(16),1200);assert.equal(bytes.readUInt32BE(20),1600);
  }
  const over=await recipe(11);
  const req=await selection(over,[over.version]),key=randomUUID();
  const failed=await createExport(owner,key,req);
  assert.equal(failed.status,422);assert.equal(failed.code,'EXPORT_ENVELOPE');
  assert.equal(failed.fields?.maxPages,4);
  assert.equal(failed.fields?.reason,'PAGE_LIMIT');
  assert.equal(failed.fields?.canExcerpt,true);
  assert.deepEqual((await createExport(owner,key,req)).fields,failed.fields);
  assert.equal(await readExport(owner,failed.operationId),null);
  const options=await getSingleExportOptions(over.workId,owner,'zh');
  const [firstStep,lastStep]=[0,10].map(i=>options!.parts[0].blocks.find(b=>b.label==='步骤 '+(i+1))!.id);
  const clipped={...req,excerpt:true,blockIds:[lastStep,firstStep]};
  const small=await createExport(owner,randomUUID(),clipped);
  assert.equal(small.status,201);
  const result=await readExport(owner,small.data!.id);
  assert.equal(result?.excerpt,true);assert.equal(result?.pages.length,1);
  assert.match(result!.pages[0].range,/步骤 1.*步骤 11/);
  await assert.rejects(createExport(owner,randomUUID(),{...clipped,excerpt:false}),{status:422});
  await assert.rejects(createExport(owner,randomUUID(),{...clipped,blockIds:['invented']}),{status:422});
});
