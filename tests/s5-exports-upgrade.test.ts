import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import test from 'node:test';
import pg from 'pg';
import {requireLocalDatabase} from '../src/server/db';

async function withHistoricalDatabase(version:string,check:(db:pg.Client,apply:(version:string)=>Promise<void>)=>Promise<void>) {
  const url=new URL(requireLocalDatabase());
  const admin=new pg.Client({connectionString:url.href});
  await admin.connect();
  const name='ticket_upgrade_'+randomUUID().replaceAll('-','');
  let db:pg.Client|undefined;
  try {
    await admin.query('create database '+name);url.pathname='/'+name;
    db=new pg.Client({connectionString:url.href});await db.connect();await db.query('begin');
    for(const role of ['anon','authenticated']) if(!(await db.query('select 1 from pg_roles where rolname=$1',[role])).rowCount) await db.query('create role '+role);
    await db.query(readFileSync('supabase/local-auth.sql','utf8'));
    const files=readdirSync('supabase/migrations').filter(n=>n.endsWith('.sql')).sort();
    const apply=async (version:string)=>{
      const file=files.find(f=>f.startsWith(version+'_'));
      assert.ok(file);
      await db!.query(readFileSync('supabase/migrations/'+file,'utf8'));
    };
    for(const file of files.filter(f=>f.slice(0,12)<=version)) await apply(file.slice(0,12));
    await check(db,apply);
  } finally {
    if(db){await db.query('rollback');await db.end();}
    await admin.query('drop database if exists '+name);await admin.end();
  }
}

test('0015 to 0016 keeps historical versions and grants intact and denies every browser role all private ticket privileges',()=>
  withHistoricalDatabase('202612010015',async(db,apply)=>{
    const owner=randomUUID(),work=randomUUID();
    await db.query('insert into auth.users(id,email) values($1,$2)',[owner,owner+'@test.invalid']);
    await db.query('insert into public.accounts(id) values($1)',[owner]);
    await db.query("select public.create_s1_work($1,$2,'zh','食材','有共同点','洋芋','作者')",[work,owner]);
    const history=()=>db!.query(`select to_jsonb(w) as work,to_jsonb(u) as object,to_jsonb(v) as version,to_jsonb(g) as grant
      from public.works w join public.use_objects u on u.host_work_id=w.id join public.content_versions v on v.id=w.current_version_id
      join public.sentence_grants g on g.sentence_version_id=v.id and g.use_object_id=u.id where w.id=$1`,[work]);
    const old=(await history()).rows;
    await apply('202612010016');
    assert.deepEqual((await history()).rows,old);
    for(const table of ['ticket_exports','ticket_export_pages']) {
      const result:pg.QueryResult<{relrowsecurity:boolean}>=await db.query('select relrowsecurity from pg_class where oid=$1::regclass',['public.'+table]);
      assert.equal(result.rows[0].relrowsecurity,true);
      for(const role of ['public','anon','authenticated']) {
        for(const privilege of ['select','insert','update','delete','truncate','references','trigger']) {
          const grants:pg.QueryResult<{allowed:boolean}>=await db.query('select has_table_privilege($1,$2,$3) as allowed',[role,'public.'+table,privilege]);
          assert.equal(grants.rows[0].allowed,false);
        }
      }
    }
  }));

test('0016 to 0017 backfills quota and retention, retains page manifests and removes both export tables on account or intent deletion',()=>
  withHistoricalDatabase('202612010016',async(db,apply)=>{
    const writer=randomUUID(),exporter=randomUUID(),work=randomUUID();
    for(const account of [writer,exporter]) {
      await db.query('insert into auth.users(id,email) values($1,$2)',[account,account+'@test.invalid']);
      await db.query('insert into public.accounts(id) values($1)',[account]);
    }
    await db.query("select public.create_s1_work($1,$2,'zh','食材','有共同点','洋芋','作者')",[work,writer]);
    const {rows:[host]}=await db.query(`select u.id as object,w.current_version_id as version from public.works w
      join public.use_objects u on u.host_work_id=w.id where w.id=$1`,[work]);
    const png=Buffer.from('0016 PNG bytes');
    const manifest={contentHash:'0016',grants:[],factSources:[]};
    const active=randomUUID(),old=randomUUID(),removedWithIntent=randomUUID();
    for(const [id,age] of [[active,0],[old,8],[removedWithIntent,0]] as const) {
      const body={workId:work,useObjectId:host.object,locale:'zh',sentenceVersionIds:[host.version],excerpt:false};
      await db.query(`insert into public.operation_intents(id,account_id,operation,intent_key,digest,state,http_status,result_ref,export_request,lease_until)
        values($1::uuid,$2,'export',$1::uuid::text,'0016','succeeded',201,jsonb_build_object('id',$1::uuid::text),$3,clock_timestamp()-$4::integer*interval '24 hours')`,
        [id,exporter,body,age]);
      await db.query(`insert into public.ticket_exports(id,account_id,use_object_id,locale,version_ids,excerpt,dependency_manifest)
        values($1,$2,$3,'zh',$4,false,$5)`,[id,exporter,host.object,[host.version],manifest]);
      await db.query(`insert into public.ticket_export_pages(export_id,page_number,version_ids,content_range,png)
        values($1,1,$2,'原句',$3)`,[id,[host.version],png]);
    }

    await apply('202612010017');
    const {rows}=await db.query(`select i.id,i.export_quota_day=((i.lease_until-interval '10 seconds') at time zone 'UTC')::date as day,
      x.pixels_expires_at=i.lease_until+interval '168 hours' as expiry,x.dependency_manifest,p.content_range,p.version_ids,p.png
      from public.operation_intents i join public.ticket_exports x on i.id=x.id join public.ticket_export_pages p on p.export_id=i.id
      where i.account_id=$1`,[exporter]);
    assert.equal(rows.length,3);
    for(const row of rows) assert.deepEqual(row,{id:row.id,day:true,expiry:true,dependency_manifest:manifest,
      content_range:'原句',version_ids:[host.version],png:row.id===old?null:png});
    await db.query('delete from public.operation_intents where id=$1',[removedWithIntent]);
    assert.equal((await db.query('select 1 from public.ticket_exports where id=$1',[removedWithIntent])).rowCount,0);
    assert.equal((await db.query('select 1 from public.ticket_export_pages where export_id=$1',[removedWithIntent])).rowCount,0);
    await db.query('delete from public.accounts where id=$1',[exporter]);
    assert.equal((await db.query('select 1 from public.ticket_exports where account_id=$1',[exporter])).rowCount,0);
    assert.equal((await db.query('select 1 from public.ticket_export_pages where export_id=any($1)',[[active,old]])).rowCount,0);
    assert.equal((await db.query('select 1 from public.works where id=$1',[work])).rowCount,1);
  }));

test('0017 upgrades sequentially through the kitchen rollout while keeping existing works, grants, intents and pixels',()=>
  withHistoricalDatabase('202612010017',async(db,apply)=>{
    const owner=randomUUID(),work=randomUUID(),edition=randomUUID();
    await db.query('insert into auth.users(id,email) values($1,$2)',[owner,owner+'@test.invalid']);
    await db.query('insert into public.accounts(id) values($1)',[owner]);
    const {rows:[version]}=await db.query("select public.create_s1_work($1,$2,'zh','食材','有共同点','洋芋','作者') as id",[work,owner]);
    const {rows:[object]}=await db.query('select id from public.use_objects where host_work_id=$1',[work]);
    const request={workId:work,useObjectId:object.id,locale:'zh',sentenceVersionIds:[version.id],excerpt:false};
    await db.query(`insert into public.operation_intents(id,account_id,operation,intent_key,digest,state,http_status,result_ref,export_request,export_quota_day)
      values($1,$2,'export','preserved','old','succeeded',201,$3,$4,(statement_timestamp() at time zone 'UTC')::date)`,
      [edition,owner,{id:edition},request]);
    await db.query(`insert into public.ticket_exports(id,account_id,use_object_id,locale,version_ids,excerpt,dependency_manifest,pixels_expires_at)
      values($1,$2,$3,'zh',$4,false,'{}',statement_timestamp()+interval '1 day')`,[edition,owner,object.id,[version.id]]);
    await db.query(`insert into public.ticket_export_pages(export_id,page_number,version_ids,content_range,png)
      values($1,1,$2,'原句',$3)`,[edition,[version.id],Buffer.from('pre-kitchen-pixels')]);
    const read=async()=>(await db.query(`select to_jsonb(w) as work,to_jsonb(v) as version,to_jsonb(g) as grant,to_jsonb(i) as intent,
      to_jsonb(x)-'media_ids' as ticket,to_jsonb(p) as page from public.works w join public.content_versions v on v.id=w.current_version_id
      join public.sentence_grants g on g.sentence_version_id=v.id join public.ticket_exports x on x.use_object_id=g.use_object_id
      join public.ticket_export_pages p on p.export_id=x.id join public.operation_intents i on i.id=x.id where w.id=$1`,[work])).rows;
    const before=await read();
    for(const n of ['202612010018','202612010019','202612010020']) await apply(n);
    assert.deepEqual(await read(),before);
    assert.equal((await db.query('select attempts from public.ticket_export_attempt_days where account_id=$1',[owner])).rows[0].attempts,1);
    for(const table of ['recipe_media','recipe_media_grants','kitchen_wishes','kitchen_votes','kitchen_claims','kitchen_reproduction_evidence']) {
      for(const role of ['anon','authenticated']) {
        const {rows:[permission]}=await db.query("select has_table_privilege($1,$2,'select,insert,update,delete') as allowed",[role,'public.'+table]);
        assert.equal(permission.allowed,false);
      }
    }
  }));

test('0020 upgrades in order without changing legacy wishes, votes, claims, ready photos, grants or tickets',()=>
  withHistoricalDatabase('202612010020',async(db,apply)=>{
    const owner=randomUUID(),cook=randomUUID(),source=randomUUID(),dish=randomUUID(),version=randomUUID(),object=randomUUID();
    const wish=randomUUID(),claim=randomUUID(),upload=randomUUID(),photo=randomUUID(),objectKey=randomUUID(),ticket=randomUUID();
    for(const actor of [owner,cook]) {
      await db.query('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@test.invalid']);
      await db.query('insert into public.accounts(id) values($1)',[actor]);
    }
    const {rows:[original]}=await db.query("select public.create_s1_work($1,$2,'zh','旧原题','有共同点','洋芋','原作者') as id",[source,owner]);
    await db.query('insert into public.works(id,owner_id) values($1,$2)',[dish,cook]);
    await db.query("insert into public.use_objects(id,host_work_id,owner_id,kind) values($1,$2,$3,'single')",[object,dish,cook]);
    const body={recipe:{name:'旧实做',servings:2,minutes:30,ingredients:['洋芋 两个'],
      ingredientAmounts:[{name:'洋芋',amount:'两个'}],steps:['煮软。'],result:'已盛好。'}};
    await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,stamp_code,credit,body)
      values($1,$2,1,$3,'zh','personal_recipe','旧署名',$4)`,[version,dish,cook,body]);
    await db.query(`update public.works set state='published',current_version_id=$2,revision=1,published_at=statement_timestamp()
      where id=$1`,[dish,version]);
    await db.query('insert into public.work_parts values($1,1,$1)',[version]);
    await db.query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
      values($1,$2,$3,'display','granted'),($1,$2,$3,'export','granted')`,[cook,version,object]);
    await db.query('insert into public.kitchen_wishes(id,source_work_id,source_version_id,dish) values($1,$2,$3,$4)',
      [wish,source,original.id,'想看两个洋芋']);
    await db.query('insert into public.kitchen_votes values($1,$2)',[wish,cook]);
    await db.query('insert into public.kitchen_claims values($1,$2,$3,$4,$5)',[claim,wish,cook,dish,version]);
    await db.query(`insert into public.operation_intents(id,account_id,operation,intent_key,digest,state,http_status,result_ref)
      values($1,$2,'photo_upload','old-upload','upload','succeeded',201,$3)`,[upload,cook,{id:photo,workId:dish,versionId:version}]);
    await db.query(`insert into public.recipe_media
      (id,object_key,owner_id,work_id,version_id,use_object_id,upload_id,execution_generation,state,width,height,byte_length,sha256)
      values($1,$2,$3,$4,$5,$6,$7,1,'ready',160,240,1024,$8)`,[photo,objectKey,cook,dish,version,object,upload,'ab'.repeat(32)]);
    await db.query(`insert into public.recipe_media_grants(media_id,use_object_id,purpose,state)
      values($1,$2,'display','granted'),($1,$2,'export','granted')`,[photo,object]);
    const request={workId:dish,useObjectId:object,locale:'zh',sentenceVersionIds:[version],mediaIds:[photo],excerpt:false};
    await db.query(`insert into public.operation_intents(id,account_id,operation,intent_key,digest,state,http_status,result_ref,export_request,export_quota_day)
      values($1,$2,'export','old-ticket','print','succeeded',201,$3,$4,(statement_timestamp() at time zone 'UTC')::date)`,
      [ticket,cook,{id:ticket},request]);
    await db.query(`insert into public.ticket_exports(id,account_id,use_object_id,locale,version_ids,excerpt,dependency_manifest,pixels_expires_at,media_ids)
      values($1,$2,$3,'zh',$4,false,$5,statement_timestamp()+interval '1 day',$6)`,
      [ticket,cook,object,[version],{photos:[photo]},[photo]]);
    await db.query(`insert into public.ticket_export_pages(export_id,page_number,version_ids,content_range,png)
      values($1,1,$2,'旧成品照',$3)`,[ticket,[version],Buffer.from('0020-photo-ticket-pixels')]);

    const relations=['works','content_versions','sentence_grants','kitchen_wishes','kitchen_votes','kitchen_claims','recipe_media',
      'recipe_media_grants','operation_intents','ticket_exports','ticket_export_pages'];
    const snapshot=async()=>{
      const records=[];
      for(const table of relations) {
        const added=table==='kitchen_wishes'?['creator_id','state']:table==='recipe_media'?['private_until']:[];
        const {rows}=await db.query(`select to_jsonb(t)-$1::text[] as row from public.${table} t order by 1`,[added]);
        records.push(rows);
      }
      return records;
    };
    const before=await snapshot();
    await apply('202612010021');
    await apply('202612010022');
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual((await db.query('select creator_id,state from public.kitchen_wishes where id=$1',[wish])).rows[0],
      {creator_id:null,state:'active'});
    assert.deepEqual((await db.query('select object_key,private_until from public.recipe_media where id=$1',[photo])).rows[0],
      {object_key:objectKey,private_until:null});
    assert.equal((await db.query('select 1 from public.recipe_media_deletions')).rowCount,0);
    for(const table of ['recipe_media_attempt_days','recipe_media_deletions']) {
      for(const role of ['anon','authenticated']) {
        const {rows:[permission]}=await db.query("select has_table_privilege($1,$2,'select,insert,update,delete') as allowed",[role,'public.'+table]);
        assert.equal(permission.allowed,false);
      }
    }
  }));
