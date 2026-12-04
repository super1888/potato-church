import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdirSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import pg from 'pg';
import {requireLocalDatabase} from '../src/server/db';
import {seed} from '../scripts/seed';

test('a populated 0005 installation upgrades with its works, grants, receipts and restricted database roles intact',async()=>{
  const connection=requireLocalDatabase();
  const admin=new pg.Client({connectionString:connection});
  await admin.connect();
  const name='s2_upgrade_'+randomUUID().replaceAll('-','');
  const url=new URL(connection);
  url.pathname='/'+name;
  let created=false;
  const db=new pg.Client({connectionString:url.href});
  try {
    await admin.query('create database '+name);
    created=true;
    await db.connect();
    const names=readdirSync('supabase/migrations').filter(f=>f.endsWith('.sql')).sort();
    const sql=(file:string)=>readFileSync(join('supabase/migrations',file),'utf8');
    await db.query(readFileSync('supabase/local-auth.sql','utf8'));
    for (const file of names.slice(0,5)) await db.query(sql(file));
    await seed(url.href,true);
    const {rows:[work]}=await db.query('select id,owner_id,current_version_id from public.works order by id limit 1');
    await db.query(`insert into public.operation_intents(account_id,operation,intent_key,digest,state,http_status,result_work_id)
      values ($1,'publish',$2,'previously-committed','succeeded',201,$3)`,[work.owner_id,randomUUID(),work.id]);
    const legacyEditor=randomUUID();
    await db.query('insert into auth.users(id,email) values($1,$2)',[legacyEditor,legacyEditor+'@example.test']);
    await db.query('insert into public.accounts(id) values($1)',[legacyEditor]);
    const {rows:[legacy]}=await db.query("select public.decide_s1_editorial($1,'takedown',$2,$3,$4,$5) as id",
      [legacyEditor,randomUUID(),work.id,work.current_version_id,'S1 withdrawal notice']);
    const existing=async()=> (await db.query(`select w.id,w.current_version_id,w.revision,w.state,
      v.id as version,v.body,v.credit,g.id as grant,g.purpose,g.revision as grant_revision,
      i.id as receipt,i.http_status from public.works w join public.content_versions v on v.work_id=w.id
      join public.sentence_grants g on g.sentence_version_id=v.id left join public.operation_intents i on i.result_work_id=w.id
      order by w.id,v.id,g.id`)).rows;
    const before=await existing();
    assert.ok(before.length>=6);
    const inventory=async()=> (await db.query<{kind:string,identity:string}>(`
      select 'table' as kind, relname::text as identity from pg_class where relnamespace='public'::regnamespace and relkind='r'
      union all select 'function',oid::regprocedure::text from pg_proc where pronamespace='public'::regnamespace`)).rows;
    const old=new Set((await inventory()).map(x=>x.identity));
    await db.query('begin');
    try {
      for (const role of ['anon','authenticated']) {
        if (!(await db.query('select 1 from pg_roles where rolname=$1',[role])).rowCount) await db.query('create role '+role);
        // Simulate the broad ACLs Supabase projects may grant to newly created public objects.
        await db.query('alter default privileges in schema public grant all on tables to '+role);
        await db.query('alter default privileges in schema public grant execute on functions to '+role);
      }
      for(const file of names.slice(5)) await db.query(sql(file));
      assert.deepEqual(await existing(),before);
      const legacyRecipients=await db.query('select account_id from public.editorial_notice_recipients where decision_id=$1',[legacy.id]);
      assert.deepEqual(legacyRecipients.rows,[{account_id:work.owner_id}]);
      const added=(await inventory()).filter(x=>!old.has(x.identity));
      assert.ok(added.some(x=>x.identity==='reference_edges'));
      assert.ok(added.some(x=>x.identity.startsWith('resolve_s2_editorial(')));
      for (const {kind,identity} of added) {
        if (kind==='table') {
          const {rows:[locked]}=await db.query('select relrowsecurity from pg_class where oid=$1::regclass',[identity]);
          assert.equal(locked.relrowsecurity,true,identity+' RLS');
        }
        for (const role of ['public','anon','authenticated']) {
          const allowed=kind==='table' ? await db.query("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as yes",[role,identity])
            : await db.query("select has_function_privilege($1,$2,'EXECUTE') as yes",[role,identity]);
          assert.equal(allowed.rows[0].yes,false,role+' access to '+identity);
        }
      }
    } finally {await db.query('rollback');}
  } finally {
    await db.end();
    if (created) await admin.query('drop database '+name);
    await admin.end();
  }
});
