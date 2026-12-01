import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './db';
import {runIntent} from './s2-intents';
import {isObject, validId, WorkError, type Locale, type WorkOutcome} from './works';

export const grantPurposes = ['display', 'export', 'ai_submit'] as const;
export type GrantPurpose = typeof grantPurposes[number];
type Grant = {state:'granted'|'withdrawn'|'unset'; revision:number|null};
export type GrantMap = Record<GrantPurpose, Grant>;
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

interface PartRow {
  id:string; cardWorkId:string; versionId:string; revision:number; workRevision:number; ownerId:string; published:boolean;
  position:number; sentenceId:string; workId:string; speakerId:string; locale:Locale; credit:string; text:string;
  sourceLive:boolean; sourceRevised:boolean; chosen:boolean; grants:Partial<GrantMap>;
}
export interface DuoPart {
  position:number; versionId:string; workId:string; mine:boolean; locale:Locale; credit:string|null; text:string|null;
  visibility:'visible'|'pending'|'withdrawn'; sourceRevised:boolean; grants:GrantMap;
}
export interface Duo {
  id:string; cardWorkId:string; versionId:string; revision:number; workRevision:number; ownerId:string;
  published:boolean; parts:DuoPart[]; permissions:Record<GrantPurpose,boolean>;
}

const grantColumns = `coalesce((select jsonb_object_agg(g.purpose,jsonb_build_object('state',g.state,'revision',g.revision))
  from public.sentence_grants g where g.sentence_version_id=v.id and g.use_object_id=u.id),'{}') as grants`;
const sentenceText = `coalesce(v.body->>'text',v.body->>'conclusion')`;

// One SQL snapshot binds the card, the selected publication and both layers of current consent.
const duoRows = `select u.id, u.host_work_id as "cardWorkId", host.current_version_id as "versionId",
  u.revision, host.revision as "workRevision", u.owner_id as "ownerId", host.state='published' as published,
  p.position, v.id as "sentenceId", v.work_id as "workId", v.author_id as "speakerId",
  source.current_version_id<>v.id as "sourceRevised", v.locale,v.credit,${sentenceText} as text,${grantColumns},
  (source.state='published' and exists(select 1 from public.use_objects own
    join public.sentence_grants sg on sg.use_object_id=own.id
    where own.host_work_id=v.work_id and sg.sentence_version_id=v.id and sg.purpose='display' and sg.state='granted')) as "sourceLive",
  selected.position is not null as chosen
  from public.use_objects u join public.works host on host.id=u.host_work_id
  join public.work_parts p on p.container_version_id=host.current_version_id
  join public.content_versions v on v.id=p.sentence_version_id
  join public.works source on source.id=v.work_id
  left join public.publication_parts selected on selected.use_object_id=u.id
    and selected.container_version_id=p.container_version_id and selected.position=p.position
  where u.kind='duo' and host.state in ('private','published')`;

function grantMap(grants:Partial<GrantMap>):GrantMap {
  const unset:Grant = {state:'unset',revision:null};
  return {display:grants.display ?? unset, export:grants.export ?? unset, ai_submit:grants.ai_submit ?? unset};
}
async function readDuo(id:string, actor:string|null, byWork:boolean):Promise<Duo|null> {
  if (!validId(id)) return null;
  const {rows} = await pool().query<PartRow>(duoRows + (byWork ? ' and host.id=$1' : ' and u.id=$1') + ' order by p.position',[id]);
  if (!rows.length) return null;
  const head = rows[0];
  const participant = rows.some(row => row.speakerId === actor);
  if (byWork ? !head.published : !participant) return null;
  const displayed = byWork ? rows.filter(row => row.chosen) : rows;
  const parts = displayed.map((row):DuoPart => {
    const grants = grantMap(row.grants);
    const visibility = !row.sourceLive || grants.display.state === 'withdrawn' ? 'withdrawn'
      : grants.display.state === 'granted' ? 'visible' : 'pending';
    return {position:row.position,versionId:row.sentenceId, workId:row.workId, mine:row.speakerId===actor, locale:row.locale,
      credit:visibility==='visible' ? row.credit : null, text:visibility==='visible' ? row.text : null, visibility,
      sourceRevised:visibility==='visible' && row.sourceRevised, grants};
  });
  const permitted = (purpose:GrantPurpose) => displayed.length > 0 && displayed.every(row => row.sourceLive && row.grants[purpose]?.state==='granted');
  return {id:head.id,cardWorkId:head.cardWorkId,versionId:head.versionId,revision:head.revision,workRevision:head.workRevision,
    ownerId:head.ownerId,published:head.published,parts,
    permissions:{display:permitted('display'),export:permitted('export'),ai_submit:permitted('ai_submit')}};
}
export const getDuo = (objectId:string, viewer:string|null) => readDuo(objectId,viewer,false);
export const getDuoByWork = (workId:string, viewer:string|null) => readDuo(workId,viewer,true);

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
      where v.id=any($1) and v.source_version_id is null and g.purpose='display' and g.state='granted'
      order by array_position($1::uuid[],v.id)`,[ids]);
    if (rows.length!==ids.length) throw new WorkError(404,'NOT_FOUND');
    if (!rows.some(row=>row.author_id===actor)) throw new WorkError(403,'PARTICIPANT_REQUIRED');
    if (new Set(rows.map(row=>row.author_id)).size!==2) throw new WorkError(422,'TWO_SPEAKERS_REQUIRED');
    if (body.participantIds!==undefined) {
      const participants = versions(body.participantIds);
      if (participants.length!==2 || !rows.every(row=>participants.includes(row.author_id))) throw new WorkError(422,'PARTICIPANT_MISMATCH');
    }
    // Check that all selected sentences belong to the same evidenced conversation.
    const connected=await db.query(`with recursive edges as (
      select from_version_id a,to_version_id b from public.reference_edges
      where state='active' and from_version_id=any($1) and to_version_id=any($1)
    ), chain(id) as (
      select $2::uuid union
      select case when e.a=c.id then e.b else e.a end from chain c join edges e on c.id in(e.a,e.b)
    ) select id from chain`,[ids,ids[0]]);
    if (connected.rowCount!==ids.length) throw new WorkError(422,'RELATED_SENTENCES_REQUIRED');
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
async function lockWorks(db:PoolClient,objects:string[]) {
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
      if (!head.published && !rows.some(row=>row.speakerId===actor)) throw new WorkError(404,'NOT_FOUND');
      throw new WorkError(403,'OWNER_REQUIRED');
    }
    if (none!==null) throw new WorkError(400,'INVALID_VERSION');
    if (grantPrecondition(headers,body.expectedRevision)!==head.revision || uuid(body.versionId)!==head.versionId) throw new WorkError(412,'VERSION_CHANGED');
    const ids=versions(body.sentenceVersionIds);
    if (!ids.every(id=>rows.some(row=>row.sentenceId===id))) throw new WorkError(422,'INVALID_SENTENCES');
    if (!rows.filter(row=>ids.includes(row.sentenceId)).every(row=>row.sourceLive && row.grants.display?.state==='granted')) {
      throw new WorkError(409,'DISPLAY_GRANT_REQUIRED');
    }
    await db.query(`insert into public.publications(use_object_id,host_work_id,container_version_id)
      values($1,$2,$3) on conflict (use_object_id) do nothing`,[objectId,head.cardWorkId,head.versionId]);
    await db.query('delete from public.publication_parts where use_object_id=$1',[objectId]);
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
    (u.kind='duo' and exists(select 1 from public.work_parts p where p.container_version_id=host.current_version_id
      and p.sentence_version_id=${joinedVersion}.id)))`;
}

async function writeGrant(db:PoolClient,actor:string,versionId:string,objectId:string,purpose:GrantPurpose,
  state:'granted'|'withdrawn',precondition:()=>number|'create') {
  const {rows}=await db.query(`select v.author_id,u.kind,host.state,source.state as source_state,
      exists(select 1 from public.work_parts pp join public.content_versions contributor on contributor.id=pp.sentence_version_id
        where pp.container_version_id=host.current_version_id and contributor.author_id=$3) as participant
    from public.content_versions v join public.use_objects u on u.id=$2
    join public.works host on host.id=u.host_work_id join public.works source on source.id=v.work_id
    where v.id=$1 and ${membership('v')}`,[versionId,objectId,actor]);
  if (!rows.length || (rows[0].state==='private' && !rows[0].participant)) throw new WorkError(404,'NOT_FOUND');
  if (rows[0].author_id!==actor) throw new WorkError(403,'SPEAKER_REQUIRED');
  if (state==='granted' && (rows[0].source_state!=='published' || !['private','published'].includes(rows[0].state))) {
    throw new WorkError(409,'SOURCE_UNAVAILABLE');
  }
  const params=[actor,versionId,objectId,purpose,state];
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
  const result=await runIntent(actor,key,'set_grant',{versionId,objectId,purpose,body,preconditions},async db=>{
    onlyFields(body,['state','expectedRevision']);
    uuid(versionId); uuid(objectId);
    const use=purposeOf(purpose);
    if (body.state!=='withdrawn' && body.state!=='granted') throw new WorkError(422,'INVALID_STATE');
    await lockWorks(db,[objectId]);
    const grant=await writeGrant(db,actor,versionId,objectId,use,body.state,()=>grantPrecondition(headers,body.expectedRevision));
    await db.query('update public.use_objects set revision=revision+1 where id=$1',[objectId]);
    return {status:200,data:{...grant,versionId,useObjectId:objectId,purpose:use}};
  });
  if (result.status!==200 || !result.data) return result;
  // A replay must report the current grant/projection, even if another tab has since revoked it.
  const current=await pool().query(`select g.state,g.revision,u.kind,h.state as host_state,src.state as source_state,
      (v.source_version_id is null or exists(
        select 1 from public.content_versions original
        join public.sentence_grants original_grant on original_grant.sentence_version_id=original.id
        where original.id=v.source_version_id and original.work_id=v.work_id and original.source_version_id is null
          and original_grant.use_object_id=g.use_object_id and original_grant.purpose=g.purpose
          and original_grant.state='granted'
      )) as original_permits_purpose,
      exists(select 1 from public.sentence_grants sg join public.use_objects own on own.id=sg.use_object_id
        where own.host_work_id=v.work_id and sg.sentence_version_id=v.id and sg.state='granted'
        and sg.purpose='display') as source_display,
      exists(select 1 from public.publication_parts selected join public.work_parts p
        on p.container_version_id=selected.container_version_id and p.position=selected.position
        where selected.use_object_id=u.id and p.sentence_version_id=v.id) as selected
    from public.sentence_grants g join public.use_objects u on u.id=g.use_object_id
    join public.content_versions v on v.id=g.sentence_version_id join public.works src on src.id=v.work_id
    join public.works h on h.id=u.host_work_id where g.id=$1 and g.speaker_id=$2`,[result.data.id,actor]);
  const row=current.rows[0];
  if (!row) throw new WorkError(404,'NOT_FOUND');
  const permitted=row.state==='granted' && row.original_permits_purpose && row.source_state==='published' && ['private','published'].includes(row.host_state)
    && (row.kind==='single' || row.source_display);
  const projection={purpose,permitted,publicDisplay:purpose==='display' && permitted && row.host_state==='published'
    && (row.kind==='single' || row.selected)};
  const data={...result.data,state:row.state as string,revision:row.revision as number,projection};
  return {...result,data} satisfies WorkOutcome;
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

export type MyGrantRow = {versionId:string;workId:string;objectId:string;hostWorkId:string;kind:'single'|'duo';
  locale:Locale;credit:string;text:string;grants:GrantMap};
export async function listMyGrants(actor:string):Promise<MyGrantRow[]> {
  const {rows}=await pool().query<Omit<MyGrantRow,'grants'>&{grants:Partial<GrantMap>}>(`
    select v.id as "versionId",v.work_id as "workId",u.id as "objectId",u.host_work_id as "hostWorkId",
      u.kind,v.locale,v.credit,${sentenceText} as text,${grantColumns}
    from public.content_versions v
    join lateral (
      select own.* from public.use_objects own where own.host_work_id=v.work_id and own.kind='single'
      union all
      select duo.* from public.work_parts part
        join public.content_versions container on container.id=part.container_version_id
        join public.works host on host.id=container.work_id and host.current_version_id=container.id
        join public.use_objects duo on duo.host_work_id=host.id and duo.kind='duo'
        where part.sentence_version_id=v.id
    ) u on true
    where v.author_id=$1 and v.content_kind<>'duo'
    order by v.work_id,v.seq,u.kind,u.id`,[actor]);
  return rows.map(row=>({...row,grants:grantMap(row.grants)}));
}
