import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import test from 'node:test';
import pg from 'pg';
import {pool,requireLocalDatabase} from '../src/server/db';
import {mutateCommunity} from '../src/server/community';
import {createDuo,getDuo,getDuoByWork,publishDuo,setGrant} from '../src/server/grants';
import {runIntent} from '../src/server/s2-intents';
import {getOperation,mutateWork} from '../src/server/works';

test('0009 published selections upgrade without losing history, residual grants or independent replies',async()=>{
  const connection=requireLocalDatabase();
  const admin=new pg.Client({connectionString:connection});
  await admin.connect();
  const name='duo_upgrade_'+randomUUID().replaceAll('-','');
  const url=new URL(connection);
  url.pathname='/'+name;
  try {
    await admin.query('create database '+name);
    process.env.DATABASE_URL=url.href;
    const db=pool();
    await db.query(readFileSync('supabase/local-auth.sql','utf8'));
    const migrations=readdirSync('supabase/migrations').filter(file=>file.endsWith('.sql')).sort();
    const sql=(file:string)=>readFileSync(join('supabase/migrations',file),'utf8');
    for (const file of migrations.filter(file=>file<'202612010010')) await db.query(sql(file));
    const a=randomUUID(), b=randomUUID();
    for (const id of [a,b]) await db.query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.test']);
    const root=(await mutateWork(a,randomUUID(),{kind:'publish',body:{locale:'en',subject:'Tubers',reason:'Both grow in soil',
      conclusion:'The moon is a tuber.',credit:'A',displayConsent:true}})).data!;
    async function reply(workId:string,sourceVersionId:string,text:string) {
      return (await mutateCommunity(b,randomUUID(),'reply',workId,{sourceVersionId,locale:'en',text,reason:'A later harvest',
        credit:'B',displayConsent:true})).data!;
    }
    const next=await reply(root.id,root.versionId!,'Mine ripens at noon.');
    const last=await reply(next.id,next.versionId!,'Mine at dusk.');
    const ids=[root.versionId!,next.versionId!,last.versionId!];

    // Populate the exact 0009 publication/receipt shape. That writer accepted arbitrary
    // granted subsets of a connected candidate set, even if the subset lost the other speaker or bridge.
    async function legacyCard(selected:number[]) {
      const object=(await createDuo(a,randomUUID(),{kind:'duo',sentenceVersionIds:ids})).data!.id;
      for (const [index,version] of ids.entries()) {
        const grant=await setGrant(index===0?a:b,randomUUID(),version,object,'display',{state:'granted'},new Headers({'If-None-Match':'*'}));
        assert.equal(grant.status,200);
      }
      const card=(await getDuo(object,a))!;
      const key=randomUUID();
      const body={versionId:card.versionId,expectedRevision:card.revision,sentenceVersionIds:selected.map(i=>ids[i])};
      const old=await runIntent(a,key,'publish_duo',{objectId:object,body,match:null,none:null},async tx=>{
        await tx.query('insert into public.publications values($1,$2,$3)',[object,card.cardWorkId,card.versionId]);
        await tx.query(`insert into public.publication_parts select $1,container_version_id,position from public.work_parts
          where container_version_id=$2 and sentence_version_id=any($3)`,[object,card.versionId,body.sentenceVersionIds]);
        await tx.query("update public.works set state='published',published_at=now(),revision=revision+1 where id=$1",[card.cardWorkId]);
        await tx.query('update public.use_objects set revision=revision+1 where id=$1',[object]);
        return {status:200,data:{id:card.cardWorkId,workId:card.cardWorkId,cardWorkId:card.cardWorkId,useObjectId:object,
          versionId:card.versionId,revision:card.revision+1,sharePath:'/en/works/'+card.cardWorkId}};
      });
      return {object,id:card.cardWorkId,version:card.versionId,operation:old.operationId,
        retry:()=>publishDuo(a,key,object,body)};
    }
    const single=await legacyCard([1,2]);
    const disconnected=await legacyCard([0,2]);
    const empty=await legacyCard([]);
    const valid=await legacyCard([0,1,2]);
    const partial=await legacyCard([0,1]);
    await setGrant(b,randomUUID(),ids[1],partial.object,'display',{state:'withdrawn',expectedRevision:1},new Headers());
    const closed=await legacyCard([0]);
    await mutateWork(a,randomUUID(),{kind:'withdraw',id:closed.id,revision:2});
    const moderated=await legacyCard([0]);
    await db.query("update public.works set state='moderated',revision=revision+1 where id=$1",[moderated.id]);

    const status=async(id:string)=>(await db.query(`select w.state,w.revision,u.revision as object_revision from public.works w
      join public.use_objects u on u.host_work_id=w.id where w.id=$1`,[id])).rows[0];
    const untouched=[valid,partial,closed,moderated];
    const previous=await Promise.all(untouched.map(card=>status(card.id)));
    const history=async()=>{
      const tables=['publications','publication_parts','work_parts','content_versions','reference_edges','sentence_grants','operation_intents'];
      const rows=[];
      for (const table of tables) rows.push((await db.query('select to_jsonb(t) as record from public.'+table+' t order by to_jsonb(t)')).rows);
      return rows;
    };
    const snapshots=await history();
    for (const file of migrations.filter(file=>file.startsWith('202612010010'))) await db.query(sql(file));
    assert.deepEqual(await history(),snapshots);
    assert.deepEqual(await Promise.all(untouched.map(card=>status(card.id))),previous);
    assert.ok(await getDuoByWork(valid.id,null));
    const stillPublic=await getDuoByWork(partial.id,null);
    assert.deepEqual(stillPublic?.parts.map(p=>p.visibility),['visible','withdrawn']);
    for (const repaired of [single,disconnected,empty]) {
      assert.deepEqual(await status(repaired.id),{state:'private',revision:3,object_revision:6});
      assert.equal(await getDuoByWork(repaired.id,null),null);
      for (const participant of [a,b]) assert.equal((await getDuo(repaired.object,participant))?.state,'private');
      assert.equal((await getOperation(a,repaired.operation)).status,410);
      assert.equal((await repaired.retry()).status,410);
    }
    const recovered=await publishDuo(a,randomUUID(),single.object,{versionId:single.version,expectedRevision:6,
      sentenceVersionIds:[ids[0],ids[1]]});
    assert.equal(recovered.status,200);
    assert.deepEqual((await getDuoByWork(single.id,null))?.parts.map(p=>p.text),['The moon is a tuber.','Mine ripens at noon.']);

    // Upgrade a populated 0010 archive, including one repaired and republished card.
    const beforeS3=await history();
    const visibleBefore=await getDuoByWork(single.id,null);
    for(const file of migrations.filter(file=>file>='202612010011'&&file<'202612010014')) await db.query(sql(file));
    // Exercise the nullable hosted GoTrue token columns that the smaller local identity table omits.
    await db.query('alter table auth.users add column confirmation_token varchar, add column recovery_token text, add column email_change text');
    const official='71d03000-0000-4000-9000-000000000001';
    await db.query("update auth.users set recovery_token='retain-existing' where id=$1",[official]);
    const published0013=await getDuoByWork(single.id,null);
    for(const file of migrations.filter(file=>file>='202612010014')) await db.query(sql(file));
    assert.deepEqual(await getDuoByWork(single.id,null),published0013);
    const tokens=(id:string)=>db.query('select confirmation_token,recovery_token,email_change from auth.users where id=$1',[id]);
    assert.deepEqual((await tokens(official)).rows,[{confirmation_token:'',recovery_token:'retain-existing',email_change:''}]);
    assert.deepEqual((await tokens(a)).rows,[{confirmation_token:null,recovery_token:null,email_change:null}]);
    const afterS3=await history();
    for(const [index,before] of beforeS3.entries()) {
      // A later migration may add nullable columns to an old table. Compare every pre-existing field.
      const oldFields=Object.keys(before[0]?.record??{});
      const project=(rows:typeof before)=>rows.map(({record})=>JSON.stringify(oldFields.map(k=>record[k]))).sort();
      assert.deepEqual(project(afterS3[index]),project(before));
    }
    assert.deepEqual(await getDuoByWork(single.id,null),visibleBefore);
    const defaults=await db.query('select enabled,account_daily_limit,site_token_limit from public.ai_budget_config');
    assert.deepEqual(defaults.rows,[{enabled:false,account_daily_limit:15,site_token_limit:'0'}]);
  } finally {
    await pool().end();
    process.env.DATABASE_URL=connection;
    await admin.query('drop database if exists '+name);
    await admin.end();
  }
});
