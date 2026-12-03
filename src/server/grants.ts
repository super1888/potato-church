import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {runIntent} from './s2-intents';
import {isObject, validId, WorkError, type Locale} from './works';

import {duoRows, grantPurposes, type GrantPurpose, type PartRow} from './grant-reads';
export {grantPurposes, getDuo, getDuoByWork, listMyGrants} from './grant-reads';
export type {Duo, DuoPart, GrantMap, GrantPurpose, MyGrantRow} from './grant-reads';

type Body = Record<string, unknown>;

function onlyFields(input:Body, names:string[]) {
  if (Object.keys(input).some(key => !names.includes(key))) throw new WorkError(422,'UNKNOWN_FIELD');
}
function uuid(value:unknown): string {
  if (typeof value !== 'string' || !validId(value)) throw new WorkError(422,'INVALID_ID');
  return value.toLowerCase();
}
function versions(value:unknown):string[] {
  if (!Array.isArray(value) || value.length < 1) throw new WorkError(422,'INVALID_SENTENCES');
  const ids = value.map(uuid);
  if (new Set(ids).size !== ids.length) throw new WorkError(422,'INVALID_SENTENCES');
  return ids;
}
function purposeOf(value:unknown):GrantPurpose {
  if (!grantPurposes.includes(value as GrantPurpose)) throw new WorkError(422,'INVALID_PURPOSE');
  return value as GrantPurpose;
}
function revisionOf(value:unknown) {
  if (value === undefined || value === null) throw new WorkError(428,'VERSION_REQUIRED');
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new WorkError(400,'INVALID_VERSION');
  return value;
}
export function grantPrecondition(headers:Headers, expected:unknown): number|'create' {
  const create = headers.get('if-none-match');
  const match = headers.get('if-match');
  if (create !== null) {
    if (create !== '*' || match !== null || expected !== undefined) throw new WorkError(400,'INVALID_VERSION');
    return 'create';
  }
  if (match === null) return revisionOf(expected);
  const parsed = /^(?:"([0-9]+)"|([0-9]+))$/.exec(match);
  if (!parsed) throw new WorkError(400,'INVALID_VERSION');
  const value = revisionOf(Number(parsed[1] ?? parsed[2]));
  if (expected !== undefined && expected !== value) throw new WorkError(400,'INVALID_VERSION');
  return value;
}

// Only paths inside the proposed selection count. Hold its active evidence edges through commit.
export async function requireConnectedSentences(db:PoolClient, ids:string[]) {
  const connected=await db.query(`with recursive edges as (
    select from_version_id a,to_version_id b from public.reference_edges
    where state='active' and kind in ('reply','comment','challenge','repost') and from_version_id=any($1) and to_version_id=any($1)
    order by id for share
  ), chain(id) as (
    select $2::uuid union
    select case when e.a=c.id then e.b else e.a end from chain c join edges e on c.id in(e.a,e.b)
  ) select id from chain`,[ids,ids[0]]);
  if (connected.rowCount!==ids.length) throw new WorkError(422,'RELATED_SENTENCES_REQUIRED');
}

export async function createDuo(actor:string,key:string|null,body:Body) {
  return runIntent(actor,key,'create_duo',body,async db => {
    onlyFields(body,['kind','sentenceVersionIds','participantIds']);
    if (body.kind!=='duo') throw new WorkError(422,'INVALID_OBJECT_KIND');
    const ids = versions(body.sentenceVersionIds);
    if (ids.length<2) throw new WorkError(422,'TWO_SENTENCES_REQUIRED');
    // Lock the source works first. Recheck consent in a fresh statement after acquiring the locks.
    await db.query(`select w.id from public.works w where w.id in
      (select work_id from public.content_versions where id=any($1)) order by w.id for update`,[ids]);
    const {rows} = await db.query<{id:string; author_id:string; locale:Locale; credit:string}>(`
      select v.id,v.author_id,v.locale,v.credit from public.content_versions v
      join public.works w on w.id=v.work_id and w.state='published'
      join public.use_objects own on own.host_work_id=w.id and own.kind='single'
      join public.sentence_grants g on g.use_object_id=own.id and g.sentence_version_id=v.id
      where v.id=any($1) and not v.is_ai and v.source_version_id is null and g.purpose='display' and g.state='granted'
      order by array_position($1::uuid[],v.id)`,[ids]);
    if (rows.length!==ids.length) throw new WorkError(404,'NOT_FOUND');
    if (!rows.some(row=>row.author_id===actor)) throw new WorkError(403,'PARTICIPANT_REQUIRED');
    if (new Set(rows.map(row=>row.author_id)).size!==2) throw new WorkError(422,'TWO_SPEAKERS_REQUIRED');
    if (body.participantIds!==undefined) {
      const participants = versions(body.participantIds);
      if (participants.length!==2 || !rows.every(row=>participants.includes(row.author_id))) throw new WorkError(422,'PARTICIPANT_MISMATCH');
    }
    await requireConnectedSentences(db,ids);
    const workId=randomUUID(), objectId=randomUUID(), versionId=randomUUID();
    await db.query('insert into public.works(id,owner_id) values($1,$2)',[workId,actor]);
    await db.query("insert into public.use_objects(id,kind,host_work_id,owner_id) values($1,'duo',$2,$3)",[objectId,workId,actor]);
    // The container supplies order only. It carries no copy of either speaker's words or byline.
    await db.query(`insert into public.content_versions(id,work_id,seq,author_id,credit,locale,stamp_code,content_kind,body)
      values($1,$2,1,$3,'Duo',$4,'fiction','duo','{}')`,[versionId,workId,actor,rows[0].locale]);
    await db.query(`insert into public.work_parts(container_version_id,position,sentence_version_id)
      select $1,position,id from unnest($2::uuid[]) with ordinality as part(id,position)`,[versionId,ids]);
    await db.query('update public.works set current_version_id=$2,revision=1 where id=$1',[workId,versionId]);
    return {status:201,data:{id:objectId,useObjectId:objectId,cardWorkId:workId,workId,versionId,sentenceVersionIds:ids,revision:1}};
  });
}

// All S2 grant/publication writers acquire host and source work locks in the same order.
// This also coordinates with existing S1 withdrawals and S2 version changes.
export async function lockWorks(db:PoolClient,objects:string[]) {
  await db.query(`select w.id from public.works w where w.id in (
    select u.host_work_id from public.use_objects u where u.id=any($1)
    union select v.work_id from public.use_objects u join public.works host on host.id=u.host_work_id
      join public.work_parts p on p.container_version_id=host.current_version_id
      join public.content_versions v on v.id=p.sentence_version_id where u.id=any($1)
  ) order by w.id for update`,[objects]);
}

export async function publishDuo(actor:string,key:string|null,objectId:string,body:Body,headers=new Headers()) {
  const match=headers.get('if-match'), none=headers.get('if-none-match');
  return runIntent(actor,key,'publish_duo',{objectId,body,match,none},async db => {
    uuid(objectId);
    onlyFields(body,['versionId','expectedRevision','sentenceVersionIds']);
    await lockWorks(db,[objectId]);
    const {rows} = await db.query<PartRow>(duoRows+' and u.id=$1 order by p.position',[objectId]);
    if (!rows.length) throw new WorkError(404,'NOT_FOUND');
    const head=rows[0];
    if (head.ownerId!==actor) {
      if (head.state!=='published' && !rows.some(row=>row.speakerId===actor)) throw new WorkError(404,'NOT_FOUND');
      throw new WorkError(403,'OWNER_REQUIRED');
    }
    if (head.state!=='private' && head.state!=='published') throw new WorkError(409,'SOURCE_UNAVAILABLE');
    if (none!==null) throw new WorkError(400,'INVALID_VERSION');
    if (grantPrecondition(headers,body.expectedRevision)!==head.revision || uuid(body.versionId)!==head.versionId) throw new WorkError(412,'VERSION_CHANGED');
    const ids=versions(body.sentenceVersionIds);
    const selectedIds=new Set(ids);
    const selectedRows=rows.filter(row=>selectedIds.has(row.sentenceId));
    if (selectedRows.length!==ids.length) throw new WorkError(422,'INVALID_SENTENCES');
    const humans=selectedRows.filter(row=>!row.isAi);
    if (new Set(humans.map(row=>row.speakerId)).size!==2) throw new WorkError(422,'TWO_SPEAKERS_REQUIRED');
    if (!humans.every(row=>row.sourceLive && row.grants.display?.state==='granted')) throw new WorkError(409,'DISPLAY_GRANT_REQUIRED');
    await requireConnectedSentences(db,humans.map(row=>row.sentenceId));
    for (const row of selectedRows.filter(row=>row.isAi)) {
      if (!row.sourceLive || !row.displayInputs || !row.inputVersionIds.every(id=>selectedIds.has(id))) {
        throw new WorkError(409,'DISPLAY_GRANT_REQUIRED');
      }
      // Explicitly selecting an inscription signs its own display grant in this publication.
      await db.query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
        values($1,$2,$3,'display','granted') on conflict(speaker_id,sentence_version_id,use_object_id,purpose)
        do update set state='granted',revision=sentence_grants.revision+1 where sentence_grants.state<>'granted'`,
        [row.speakerId,row.sentenceId,objectId]);
    }
    await db.query('delete from public.publication_parts where use_object_id=$1',[objectId]);
    await db.query(`insert into public.publications(use_object_id,host_work_id,container_version_id)
      values($1,$2,$3) on conflict (use_object_id) do update set container_version_id=excluded.container_version_id`,
      [objectId,head.cardWorkId,head.versionId]);
    await db.query(`insert into public.publication_parts(use_object_id,container_version_id,position)
      select $1,container_version_id,position from public.work_parts where container_version_id=$2 and sentence_version_id=any($3)`,
      [objectId,head.versionId,ids]);
    await db.query(`update public.works set state='published',published_at=coalesce(published_at,now()),revision=revision+1 where id=$1`,[head.cardWorkId]);
    const update=await db.query('update public.use_objects set revision=revision+1 where id=$1 returning revision',[objectId]);
    return {status:200,data:{id:head.cardWorkId,workId:head.cardWorkId,cardWorkId:head.cardWorkId,useObjectId:objectId,
      versionId:head.versionId,revision:update.rows[0].revision,sharePath:'/'+head.locale+'/works/'+head.cardWorkId}};
  });
}

function membership(joinedVersion:string) {
  // A single includes its historical versions and translations. A duo includes only its enumerated parts.
  return `((u.kind='single' and u.host_work_id=${joinedVersion}.work_id) or
    (u.kind='shrine' and ${joinedVersion}.work_id=host.id and ${joinedVersion}.content_kind<>'shrine') or
    (u.kind='duo' and exists(select 1 from public.work_parts p where p.container_version_id=host.current_version_id
      and p.sentence_version_id=${joinedVersion}.id)) or
    (u.kind='duo' and ${joinedVersion}.is_ai and ${joinedVersion}.work_id=host.id and
      ${joinedVersion}.provenance->>'use_object_id'=u.id::text))`;
}

async function writeGrant(db:PoolClient,actor:string,versionId:string,objectId:string,purpose:GrantPurpose,
  state:'granted'|'withdrawn',precondition:()=>number|'create') {
  const {rows}=await db.query(`select v.author_id,v.is_ai,u.kind,u.owner_id,host.state,source.state as source_state,
      exists(select 1 from public.work_parts pp join public.content_versions contributor on contributor.id=pp.sentence_version_id
        where pp.container_version_id=host.current_version_id and contributor.author_id=$3) as participant
    from public.content_versions v join public.use_objects u on u.id=$2
    join public.works host on host.id=u.host_work_id join public.works source on source.id=v.work_id
    where v.id=$1 and ${membership('v')}`,[versionId,objectId,actor]);
  if (!rows.length) throw new WorkError(404,'NOT_FOUND');
  const target=rows[0];
  if (target.kind==='shrine' && target.owner_id!==actor) throw new WorkError(404,'NOT_FOUND');
  if (!target.participant && (target.state==='private' || (target.kind==='duo' && target.state!=='published'))) {
    throw new WorkError(404,'NOT_FOUND');
  }
  if (target.is_ai) {
    if (target.owner_id!==actor || !['duo','shrine'].includes(target.kind) || purpose==='ai_submit') throw new WorkError(403,'OWNER_REQUIRED');
  } else if (target.author_id!==actor) throw new WorkError(403,'SPEAKER_REQUIRED');
  if (state==='granted' && ((target.kind!=='shrine' && !target.is_ai && target.source_state!=='published') || !['private','published'].includes(target.state))) {
    throw new WorkError(409,'SOURCE_UNAVAILABLE');
  }
  const params=[target.author_id,versionId,objectId,purpose,state];
  const expected=precondition();
  let result;
  if (expected==='create') {
    if (state!=='granted') throw new WorkError(412,'VERSION_CHANGED');
    result=await db.query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
      values($1,$2,$3,$4,$5) on conflict do nothing returning id,revision`,params);
  } else {
    result=await db.query(`update public.sentence_grants set state=$5,revision=revision+1
      where speaker_id=$1 and sentence_version_id=$2 and use_object_id=$3 and purpose=$4 and revision=$6
      returning id,revision`,[...params,expected]);
  }
  if (!result?.rowCount) throw new WorkError(412,'VERSION_CHANGED');
  return {id:String(result.rows[0].id),revision:Number(result.rows[0].revision)};
}

export async function setGrant(actor:string,key:string|null,versionId:string,objectId:string,purpose:string,
  body:Body,headers:Headers) {
  const preconditions={match:headers.get('if-match'),none:headers.get('if-none-match')};
  return runIntent(actor,key,'set_grant',{versionId,objectId,purpose,body,preconditions},async db=>{
    onlyFields(body,['state','expectedRevision']);
    uuid(versionId); uuid(objectId);
    const use=purposeOf(purpose);
    if (body.state!=='withdrawn' && body.state!=='granted') throw new WorkError(422,'INVALID_STATE');
    await lockWorks(db,[objectId]);
    const grant=await writeGrant(db,actor,versionId,objectId,use,body.state,()=>grantPrecondition(headers,body.expectedRevision));
    await db.query('update public.use_objects set revision=revision+1 where id=$1',[objectId]);
    return {status:200,data:{...grant,versionId,useObjectId:objectId,purpose:use}};
  });
}

export function withdrawGrants(actor:string,key:string|null,body:Body) {
  return runIntent(actor,key,'withdraw_grants',body,async db=>{
    onlyFields(body,['entries']);
    if (!Array.isArray(body.entries) || !body.entries.length) throw new WorkError(422,'GRANTS_REQUIRED');
    const entries=body.entries.map(input=>{
      if (!isObject(input)) throw new WorkError(422,'INVALID_GRANT');
      onlyFields(input,['expectedRevision','versionId','objectId','purpose']);
      return {versionId:uuid(input.versionId),objectId:uuid(input.objectId),purpose:purposeOf(input.purpose),
        revision:revisionOf(input.expectedRevision)};
    });
    const keys=entries.map(e=>[e.versionId,e.objectId,e.purpose].join('/'));
    if (new Set(keys).size!==keys.length) throw new WorkError(422,'DUPLICATE_GRANT');
    const objects=[...new Set(entries.map(e=>e.objectId))];
    await lockWorks(db,objects);
    // The intent's savepoint rolls back the entire batch if any row is stale or belongs to another speaker.
    const updated=[];
    for (const entry of entries) {
      updated.push(await writeGrant(db,actor,entry.versionId,entry.objectId,entry.purpose,'withdrawn',()=>entry.revision));
    }
    await db.query('update public.use_objects set revision=revision+1 where id=any($1)',[objects]);
    return {status:200,data:{id:updated[0].id,count:updated.length,grants:updated}};
  });
}
