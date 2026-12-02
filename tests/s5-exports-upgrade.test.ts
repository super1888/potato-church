import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import test from 'node:test';
import pg from 'pg';
import {requireLocalDatabase} from '../src/server/db';

test('0015 upgrade keeps historical versions and grants intact and denies every browser role all private ticket privileges',async()=>{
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
    const sql=(f:string)=>readFileSync('supabase/migrations/'+f,'utf8');
    for(const f of files.filter(f=>f<'202612010016')) await db.query(sql(f));
    const owner=randomUUID(),work=randomUUID();
    await db.query('insert into auth.users(id,email) values($1,$2)',[owner,owner+'@test.invalid']);
    await db.query('insert into public.accounts(id) values($1)',[owner]);
    await db.query("select public.create_s1_work($1,$2,'zh','食材','有共同点','洋芋','作者')",[work,owner]);
    const history=()=>db!.query(`select to_jsonb(w) as work,to_jsonb(u) as object,to_jsonb(v) as version,to_jsonb(g) as grant
      from public.works w join public.use_objects u on u.host_work_id=w.id join public.content_versions v on v.id=w.current_version_id
      join public.sentence_grants g on g.sentence_version_id=v.id and g.use_object_id=u.id where w.id=$1`,[work]);
    const old=(await history()).rows;
    for(const f of files.filter(f=>f>='202612010016')) await db.query(sql(f));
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
  } finally {
    if(db){await db.query('rollback');await db.end();}
    await admin.query('drop database if exists '+name);await admin.end();
  }
});
