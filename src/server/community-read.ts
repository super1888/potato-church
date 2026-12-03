import {createHmac,timingSafeEqual} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './db';
import type {Interaction} from './community';
import {personalRecipe,type PersonalRecipe} from './recipe';
import {validId,WorkError,type Locale} from './works';
import type {LocalFact} from './local-facts';

export type SentenceProjection = {
  workId:string; versionId:string; state:'available'|'withdrawn'; text:string|null; credit:string|null; locale:Locale|null;
};
export type ReferenceItem = SentenceProjection & {
  id:string; kind:Interaction; direction:'source'|'response'; detail:string|null; speakerId:string|null; sourceRevised:boolean; localVersionId:string; localState:SentenceProjection['state'];
};
export type Community = {
  sourceState:SentenceProjection['state']; revision:number; settings:{chainClosed:boolean; muteContact:boolean; revision:number};
  agreeCount:number; items:ReferenceItem[]; nextCursor:string|null;
};

// Only independently published single-author works can contribute a public reference. Versions with
// revoked grants still identify a known edge; none of their wording, signature or language leaves SQL.
const sentences=`select v.id,v.work_id,w.current_version_id,w.revision,v.locale,v.credit,v.author_id,
    coalesce(v.body->>'text',v.body->>'conclusion') as text,
    (w.state='published' and exists(select 1 from public.sentence_grants g
      where g.sentence_version_id=v.id and g.use_object_id=u.id and g.purpose='display' and g.state='granted')) as visible
  from public.content_versions v join public.works w on w.id=v.work_id
  join public.use_objects u on u.host_work_id=w.id and u.kind='single'
  where w.published_at is not null and w.state in ('published','withdrawn','moderated')
    and v.author_kind='human' and v.stamp_code='fiction' and v.source_version_id is null`;

type Boundary = {at:string; id:string; expires:number};
function cursorMac(payload:string) {
  const secret=process.env.POTATO_SECRET;
  if (!secret) throw Error('Missing server secret');
  return createHmac('sha256',secret).update('references:'+payload).digest();
}
function encodeCursor(workId:string,locale:string,boundary:Boundary) {
  const payload=Buffer.from(JSON.stringify({workId,locale,...boundary})).toString('base64url');
  return payload+'.'+cursorMac(payload).toString('base64url');
}
function decodeCursor(token:string,workId:string,locale:string):Boundary {
  try {
    const [payload,mac,extra]=token.split('.');
    if (!payload || !mac || extra!==undefined || token.length>2048) throw Error();
    const expected=cursorMac(payload);
    const supplied=Buffer.from(mac,'base64url');
    if (supplied.length!==expected.length || !timingSafeEqual(supplied,expected)) throw Error();
    const value=JSON.parse(Buffer.from(payload,'base64url').toString());
    if (value.workId!==workId || value.locale!==locale || !validId(value.id) || !Number.isFinite(value.expires) ||
        value.expires<=Date.now() || typeof value.at!=='string' || !Number.isFinite(Date.parse(value.at))) throw Error();
    return value;
  } catch { throw new WorkError(400,'INVALID_CURSOR'); }
}

export type ArchivedSentence = SentenceProjection & {
  subject:string|null; reason:string|null; originalCredit:string|null; originalLocale:Locale|null; sourceVersionId:string|null;
  recipe?:PersonalRecipe;
  fact?:LocalFact;
};
export async function getReferencedVersion(workId:string,versionId:string,db:Pick<PoolClient,'query'>=pool()):Promise<ArchivedSentence|null> {
  return (await getReferencedVersions(workId,[versionId],db))[0]??null;
}
export async function getReferencedVersions(workId:string,versionIds:string[],db:Pick<PoolClient,'query'>=pool()):Promise<ArchivedSentence[]> {
  if (!validId(workId) || !versionIds.length || !versionIds.every(validId)) return [];
  // Each exact version needs its own display history. A translation also depends on its original.
  // An existing withdrawn row is proof of a formerly granted use; a never-published version has no public tombstone.
  const result=await db.query<ArchivedSentence & {recipeBody:unknown;factBody:LocalFact|null}>(`with candidate as (
    select v.id,v.work_id,v.source_version_id,v.body,v.credit,v.locale,v.stamp_code,
        orig.credit as original_credit,orig.locale as original_locale,
        (w.state='published' and g.state='granted' and og.state='granted' and (v.stamp_code<>'sourced_fact' or exists (
          select 1 from public.sentence_grants current where current.use_object_id=u.id
            and current.sentence_version_id=w.current_version_id and current.purpose='display' and current.state='granted'))) as visible
    from public.works w join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    join public.content_versions v on v.work_id=w.id and v.id=any($2::uuid[])
    join public.content_versions orig on orig.work_id=w.id and orig.id=coalesce(v.source_version_id,v.id)
      and orig.source_version_id is null
    join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=v.id and g.purpose='display'
    join public.sentence_grants og on og.use_object_id=u.id and og.sentence_version_id=orig.id and og.purpose='display'
    where w.id=$1 and w.published_at is not null and w.state in ('published','withdrawn','moderated')
      and v.author_kind='human' and orig.author_kind='human' and v.stamp_code=orig.stamp_code
      and (v.stamp_code in ('fiction','personal_recipe') or (v.stamp_code='sourced_fact' and exists (
        select 1 from public.local_fact_editions f where f.version_id=v.id and f.approved_at is not null)))
  ) select work_id as "workId",id as "versionId",case when visible then 'available' else 'withdrawn' end as state,
    case when visible then coalesce(body->>'text',body->>'conclusion',body#>>'{recipe,name}',body#>>'{fact,title}') end as text,
    case when visible and stamp_code='personal_recipe' then body->'recipe' end as "recipeBody",
    case when visible and stamp_code='sourced_fact' then body->'fact' end as "factBody",
    case when visible then credit end as credit,case when visible then locale end as locale,
    case when visible then body->>'subject' end as subject,case when visible then body->>'reason' end as reason,
    case when visible then source_version_id end as "sourceVersionId",
    case when visible then original_locale end as "originalLocale",case when visible then original_credit end as "originalCredit"
    from candidate`,[workId,versionIds]);
  return result.rows.map(({recipeBody,factBody,...line})=>{
    const recipe=personalRecipe(recipeBody);
    return recipe?{...line,recipe}:factBody?{...line,fact:factBody}:line;
  });
}

export async function getCommunity(id:string, options:{limit?:number;cursor?:string|null;locale?:string}={}):Promise<Community|null> {
  if (!validId(id)) return null;
  const {limit=20,locale='',cursor}=options;
  if (!Number.isInteger(limit) || limit<1 || limit>50) throw new WorkError(400,'INVALID_LIMIT');
  if (locale && locale!=='en' && locale!=='zh') throw new WorkError(400,'INVALID_LOCALE');
  const boundary=cursor?decodeCursor(cursor,id,locale):null;
  type Row = Omit<Community,'items'|'nextCursor'> & {items:(ReferenceItem & {orderedAt:string})[]};
  // One MVCC snapshot covers the host, both ends of every edge and the contact state. Filter
  // by the indexed local endpoints before sorting. Older versions remain available via their links.
  const result=await pool().query<Row>(`with sentences as not materialized (${sentences}),
    local_versions as (select id from public.content_versions where work_id=$1),
    local_edges as (
      select e.id from local_versions v join public.reference_edges e on e.to_version_id=v.id where e.state='active'
      union select e.id from local_versions v join public.reference_edges e on e.from_version_id=v.id where e.state='active'
    ), edges as (
      select e.id,e.kind,e.detail,e.created_at,s.id as source_id,s.work_id as source_work,s.visible as source_visible,
        (s.visible and s.id<>s.current_version_id) as source_revised,
        r.id as response_id,r.work_id as response_work,r.visible as response_visible,
        case when r.work_id=$1 then s.work_id else r.work_id end as other_work,
        case when r.work_id=$1 then s.id else r.id end as other_version,
        case when r.work_id=$1 then s.visible else r.visible end as other_visible,
        case when r.work_id=$1 then s.text else r.text end as other_text,
        case when r.work_id=$1 then s.credit else r.credit end as other_credit,
        case when r.work_id=$1 then s.locale else r.locale end as other_locale,
        case when r.work_id=$1 then s.author_id else r.author_id end as other_speaker
      from local_edges local join public.reference_edges e on e.id=local.id join sentences s on s.id=e.to_version_id
      join sentences r on r.id=e.from_version_id
      where r.id=r.current_version_id
    ), items as (
      select id,kind,case when source_work=$1 then 'response' else 'source' end as direction,
        source_revised as "sourceRevised",case when source_work=$1 then source_id else response_id end as "localVersionId",
        case when (case when source_work=$1 then source_visible else response_visible end) then 'available' else 'withdrawn' end as "localState",
        case when response_visible and source_visible then detail end as detail,other_work as "workId",other_version as "versionId",
        case when other_visible then 'available' else 'withdrawn' end as state,
        case when other_visible then other_text end as text,case when other_visible then other_credit end as credit,
        case when other_visible then other_locale end as locale,case when other_visible then other_speaker end as "speakerId",
        to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "orderedAt"
      from edges where $2::timestamptz is null or (created_at,id)<($2,$3::uuid)
      order by created_at desc,id desc limit $4
    ) select case when origin.visible then 'available' else 'withdrawn' end as "sourceState",origin.revision,
        jsonb_build_object('revision',coalesce(cfg.revision,1),'chainClosed',coalesce(cfg.chain_closed,false),
                           'muteContact',coalesce(cfg.mute_contact,false)) as settings,
        (select count(*)::int from public.work_agreements where work_id=$1) as "agreeCount",
        coalesce((select jsonb_agg(to_jsonb(items) order by "orderedAt" desc,id desc) from items),'[]'::jsonb) as items
      from sentences origin left join public.interaction_settings cfg on cfg.work_id=origin.work_id
      where origin.work_id=$1 and origin.current_version_id=origin.id and (origin.visible or exists(select 1 from edges))`,
    [id,boundary?.at,boundary?.id,limit+1]);
  const row=result.rows[0];
  if (!row) return null;
  const page=row.items.slice(0,limit);
  const last=page.at(-1);
  const nextCursor=last && row.items.length>limit ? encodeCursor(id,locale,{
    at:last.orderedAt,id:last.id,expires:boundary?.expires??Date.now()+86400000
  }) : null;
  return {...row,items:page.map(({orderedAt:_at,...item})=>item),nextCursor};
}

export async function getContactNotices(account:string) {
  const {rows}=await pool().query<{id:string;workId:string;kind:Interaction;versionId:string}>(`select
    n.id,n.work_id as "workId",e.kind,e.from_version_id as "versionId"
    from public.interaction_notices n join public.reference_edges e on e.id=n.edge_id
    where n.recipient_id=$1 order by n.created_at desc,n.id desc limit 50`,[account]);
  return rows;
}
