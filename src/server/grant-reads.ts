import {pool, validId} from './db';
import type {Locale} from './works';

export const grantPurposes = ['display', 'export', 'ai_submit'] as const;
export type GrantPurpose = typeof grantPurposes[number];
type Grant = {state:'granted'|'withdrawn'|'unset'; revision:number|null};
export type GrantMap = Record<GrantPurpose, Grant>;

type HostState = 'private'|'published'|'withdrawn'|'moderated';

export interface PartRow {
  id:string; cardWorkId:string; versionId:string; revision:number; workRevision:number; ownerId:string; state:HostState;
  position:number; sentenceId:string; workId:string; speakerId:string; locale:Locale; credit:string; text:string;
  sourceLive:boolean; sourceRevised:boolean; chosen:boolean; grants:Partial<GrantMap>;
}
export interface DuoPart {
  position:number; versionId:string; workId:string; mine:boolean; locale:Locale; credit:string|null; text:string|null;
  visibility:'visible'|'pending'|'withdrawn'; sourceRevised:boolean; grants:GrantMap;
}
export interface Duo {
  id:string; cardWorkId:string; versionId:string; revision:number; workRevision:number; ownerId:string;
  state:HostState; published:boolean; parts:DuoPart[]; permissions:Record<GrantPurpose,boolean>;
}

const grantColumns = `coalesce((select jsonb_object_agg(g.purpose,jsonb_build_object('state',g.state,'revision',g.revision))
  from public.sentence_grants g where g.sentence_version_id=v.id and g.use_object_id=u.id),'{}') as grants`;
const sentenceText = `coalesce(v.body->>'text',v.body->>'conclusion')`;

// One SQL snapshot binds the card, the selected publication and both layers of current consent.
export const duoRows = `select u.id, u.host_work_id as "cardWorkId", host.current_version_id as "versionId",
  u.revision, host.revision as "workRevision", u.owner_id as "ownerId", host.state,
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
  where u.kind='duo'`;

function grantMap(grants:Partial<GrantMap>):GrantMap {
  const unset:Grant = {state:'unset',revision:null};
  return {display:grants.display ?? unset, export:grants.export ?? unset, ai_submit:grants.ai_submit ?? unset};
}
async function readDuo(id:string, actor:string|null, byWork:boolean):Promise<Duo|null> {
  if (!validId(id)) return null;
  const {rows} = await pool().query<PartRow>(duoRows + (byWork ? ' and host.id=$1' : ' and u.id=$1') + ' order by p.position',[id]);
  if (!rows.length) return null;
  const head = rows[0];
  const published = head.state==='published';
  const archived = head.state==='withdrawn' || head.state==='moderated';
  const participant = rows.some(row => row.speakerId===actor);
  if (byWork ? !published : !participant) return null;

  const selection = published ? rows.filter(row => row.chosen) : rows;
  const hasPair = new Set(selection.map(row => row.speakerId)).size===2;
  const displayed = byWork ? selection : archived ? rows.filter(row => row.speakerId===actor) : rows;
  const parts = displayed.map((row):DuoPart => {
    const grants = grantMap(row.grants);
    const visibility = archived || !row.sourceLive || grants.display.state==='withdrawn' ? 'withdrawn'
      : grants.display.state==='granted' ? 'visible' : 'pending';
    // The two participants can read a still-public source while deciding its separate card grant.
    const canRead = visibility==='visible' || (!byWork && visibility==='pending');
    return {position:row.position,versionId:row.sentenceId,workId:row.workId,mine:row.speakerId===actor,locale:row.locale,
      credit:canRead ? row.credit : null,text:canRead ? row.text : null,visibility,
      sourceRevised:canRead && row.sourceRevised,grants};
  });
  const permitted = (purpose:GrantPurpose) => !archived && hasPair &&
    selection.every(row => row.sourceLive && row.grants[purpose]?.state==='granted');
  return {id:head.id,cardWorkId:head.cardWorkId,versionId:head.versionId,revision:head.revision,workRevision:head.workRevision,
    ownerId:head.ownerId,state:head.state,published,parts,
    permissions:{display:permitted('display'),export:permitted('export'),ai_submit:permitted('ai_submit')}};
}
export const getDuo = (objectId:string, viewer:string|null) => readDuo(objectId,viewer,false);
export const getDuoByWork = (workId:string, viewer:string|null) => readDuo(workId,viewer,true);

export type MyGrantRow = {versionId:string;workId:string;objectId:string;hostWorkId:string;hostState:HostState;kind:'single'|'duo';
  locale:Locale;credit:string;text:string;grants:GrantMap};
export async function listMyGrants(actor:string):Promise<MyGrantRow[]> {
  const {rows}=await pool().query<Omit<MyGrantRow,'grants'>&{grants:Partial<GrantMap>}>(`
    select v.id as "versionId",v.work_id as "workId",u.id as "objectId",u.host_work_id as "hostWorkId",
      host.state as "hostState",u.kind,v.locale,v.credit,${sentenceText} as text,${grantColumns}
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
    join public.works host on host.id=u.host_work_id
    where v.author_id=$1 and v.content_kind<>'duo'
    order by v.work_id,v.seq,u.kind,u.id`,[actor]);
  return rows.map(row=>({...row,grants:grantMap(row.grants)}));
}

// Lookups and retries resolve the grant in one snapshot of its current dependencies.
export async function getGrantResult(actor:string,grantId:string) {
  const current=await pool().query<{
    id:string; versionId:string; useObjectId:string; purpose:GrantPurpose; state:'granted'|'withdrawn';
    revision:number; kind:string; host_state:HostState; source_state:HostState;
    original_permits_purpose:boolean; source_display:boolean; selected:boolean;
  }>(`select g.id,g.sentence_version_id as "versionId",g.use_object_id as "useObjectId",
      g.purpose,g.state,g.revision,u.kind,h.state as host_state,src.state as source_state,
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
    join public.works h on h.id=u.host_work_id where g.id=$1 and g.speaker_id=$2`,[grantId,actor]);
  const row=current.rows[0];
  if (!row) return null;
  const permitted=row.state==='granted' && row.original_permits_purpose && row.source_state==='published' && ['private','published'].includes(row.host_state)
    && (row.kind==='single' || row.source_display);
  const projection={purpose:row.purpose,permitted,publicDisplay:row.purpose==='display' && permitted && row.host_state==='published'
    && (row.kind==='single' || row.selected)};
  return {id:row.id,versionId:row.versionId,useObjectId:row.useObjectId,
    purpose:row.purpose,state:row.state,revision:row.revision,projection};
}
