import {getShrine} from './shrine';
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
  latestVersionId:string; publishedVersionId:string|null; isAi:boolean; inputVersionIds:string[];
  displayInputs:boolean; exportInputs:boolean; previewInputs:boolean;
  sourceLive:boolean; sourceRevised:boolean; chosen:boolean; grants:Partial<GrantMap>;
}
export interface DuoPart {
  position:number; versionId:string; workId:string; mine:boolean; locale:Locale; credit:string|null; text:string|null;
  isAi:boolean; sourceLive:boolean; inputVersionIds:string[]; dependencyPermits:{display:boolean;export:boolean}|null;
  visibility:'visible'|'pending'|'withdrawn'; sourceRevised:boolean; grants:GrantMap;
}
export interface Duo {
  id:string; cardWorkId:string; versionId:string; revision:number; workRevision:number; ownerId:string;
  state:HostState; published:boolean; parts:DuoPart[]; permissions:Record<GrantPurpose,boolean>;
}

const grantColumns = `coalesce((select jsonb_object_agg(g.purpose,jsonb_build_object('state',g.state,'revision',g.revision))
  from public.sentence_grants g where g.sentence_version_id=v.id and g.use_object_id=u.id),'{}') as grants`;
const sentenceText = `coalesce(v.body->>'text',v.body->>'conclusion')`;

// Provenance is written from the locked human selection. Rejoin its immutable version IDs and
// exact-generation grants on every read, including operation receipts for older inscriptions.
const inscriptionDependencies = `left join lateral (
  select array_agg(input.id order by input.id) as ids,
    count(distinct v_input.author_id)=2 and bool_and(coalesce(
      not v_input.is_ai and source_input.state='published' and source_grant.state='granted'
      and submission.state='granted' and submission.revision=input.revision,false)) as live,
    bool_and(display.state is not distinct from 'granted') as display,
    bool_and(display.state is distinct from 'withdrawn') as preview,
    bool_and(export_grant.state is not distinct from 'granted') as export
  from (
    select (item->>'sentence_version_id')::uuid as id,(item->>'ai_submit_revision')::numeric::integer as revision
    from jsonb_array_elements(case when v.is_ai and v.provenance->>'use_object_id'=u.id::text
      then v.provenance->'inputs' else '[]'::jsonb end) item
  ) input
  left join public.content_versions v_input on v_input.id=input.id
  left join public.works source_input on source_input.id=v_input.work_id
  left join public.use_objects own on own.host_work_id=source_input.id and own.kind='single'
  left join public.sentence_grants source_grant on source_grant.sentence_version_id=input.id
    and source_grant.use_object_id=own.id and source_grant.purpose='display'
  left join public.sentence_grants submission on submission.sentence_version_id=input.id
    and submission.use_object_id=u.id and submission.purpose='ai_submit'
  left join public.sentence_grants display on display.sentence_version_id=input.id
    and display.use_object_id=u.id and display.purpose='display'
  left join public.sentence_grants export_grant on export_grant.sentence_version_id=input.id
    and export_grant.use_object_id=u.id and export_grant.purpose='export'
) dep on v.is_ai`;

// A single snapshot can contain both the public version and the candidate version for the owner.
export function duoPartQuery(containers:string) {
  return `select u.id, u.host_work_id as "cardWorkId", p.container_version_id as "versionId",
    host.current_version_id as "latestVersionId", pub.container_version_id as "publishedVersionId",
    u.revision, host.revision as "workRevision", u.owner_id as "ownerId", host.state,
    p.position,v.id as "sentenceId",v.work_id as "workId",v.author_id as "speakerId",v.is_ai as "isAi",
    not v.is_ai and source.current_version_id<>v.id as "sourceRevised",v.locale,v.credit,${sentenceText} as text,${grantColumns},
    case when v.is_ai then coalesce(dep.live,false) else source.state='published' and exists(
      select 1 from public.use_objects own join public.sentence_grants sg on sg.use_object_id=own.id
      where own.host_work_id=v.work_id and own.kind='single' and sg.sentence_version_id=v.id and sg.purpose='display' and sg.state='granted')
    end as "sourceLive",coalesce(dep.ids,'{}') as "inputVersionIds",
    coalesce(dep.display,false) as "displayInputs",coalesce(dep.preview,false) as "previewInputs",
    coalesce(dep.export,false) as "exportInputs",selected.position is not null as chosen
    from public.use_objects u join public.works host on host.id=u.host_work_id
    left join public.publications pub on pub.use_object_id=u.id
    join public.work_parts p on p.container_version_id in (${containers})
    join public.content_versions v on v.id=p.sentence_version_id
    join public.works source on source.id=v.work_id
    left join public.publication_parts selected on selected.use_object_id=u.id
      and selected.container_version_id=p.container_version_id and selected.position=p.position
    ${inscriptionDependencies}
    where u.kind='duo'`;
}
export const duoRows=duoPartQuery('host.current_version_id');

export function grantMap(grants:Partial<GrantMap>):GrantMap {
  const unset:Grant = {state:'unset',revision:null};
  return {display:grants.display ?? unset, export:grants.export ?? unset, ai_submit:grants.ai_submit ?? unset};
}
async function readDuo(id:string, actor:string|null, byWork:boolean):Promise<Duo|null> {
  if (!validId(id)) return null;
  const query=duoPartQuery(byWork ? 'pub.container_version_id' : 'host.current_version_id,pub.container_version_id');
  const {rows} = await pool().query<PartRow>(query + (byWork ? ' and host.id=$1' : ' and u.id=$1') + ' order by p.position',[id]);
  if (!rows.length) return null;
  const published=rows[0].state==='published';
  const candidates=rows.filter(row=>row.versionId===row.latestVersionId);
  const publication=rows.filter(row=>row.chosen && row.versionId===row.publishedVersionId);
  const head=byWork ? publication[0] : candidates[0];
  if (!head) return null;
  const archived = head.state==='withdrawn' || head.state==='moderated';
  const participant = candidates.some(row => !row.isAi && row.speakerId===actor);
  if (byWork ? !published : !participant) return null;

  const selection = published ? publication : candidates;
  const hasPair = new Set(selection.filter(row=>!row.isAi).map(row=>row.speakerId)).size===2;
  const displayed = byWork ? publication : archived ? candidates.filter(row=>row.speakerId===actor || row.isAi && head.ownerId===actor) : candidates;
  const parts = displayed.map((row):DuoPart => {
    const grants = grantMap(row.grants);
    const live=row.sourceLive && !archived;
    const visibility = !live || grants.display.state==='withdrawn' || row.isAi && !row.previewInputs ? 'withdrawn'
      : grants.display.state==='granted' && (!row.isAi || row.displayInputs) ? 'visible' : 'pending';
    const canRead = visibility==='visible' || (!byWork && visibility==='pending');
    return {position:row.position,versionId:row.sentenceId,workId:row.workId,mine:row.speakerId===actor,locale:row.locale,
      isAi:row.isAi,sourceLive:live,inputVersionIds:row.inputVersionIds,
      dependencyPermits:row.isAi ? {display:live && row.displayInputs,export:live && row.exportInputs} : null,
      credit:canRead ? row.credit : null,text:canRead ? row.text : null,visibility,
      sourceRevised:canRead && row.sourceRevised,grants};
  });
  const permitted = (purpose:GrantPurpose) => !archived && hasPair && selection.every(row=>{
    if (row.isAi && purpose==='ai_submit') return true; // Only the human inputs are submitted.
    return row.sourceLive && row.grants[purpose]?.state==='granted' &&
      (!row.isAi || (purpose==='display' ? row.displayInputs : row.exportInputs));
  });
  return {id:head.id,cardWorkId:head.cardWorkId,versionId:head.versionId,revision:head.revision,workRevision:head.workRevision,
    ownerId:head.ownerId,state:head.state,published,parts,
    permissions:{display:permitted('display'),export:permitted('export'),ai_submit:permitted('ai_submit')}};
}
export const getDuo = (objectId:string, viewer:string|null) => readDuo(objectId,viewer,false);
export const getDuoByWork = (workId:string, viewer:string|null) => readDuo(workId,viewer,true);

export type MyGrantRow = {versionId:string;workId:string;objectId:string;hostWorkId:string;hostState:HostState;kind:'single'|'duo'|'shrine';
  locale:Locale;credit:string;text:string;grants:GrantMap};
export async function listMyGrants(actor:string):Promise<MyGrantRow[]> {
  const {rows}=await pool().query<Omit<MyGrantRow,'grants'>&{grants:Partial<GrantMap>}>(`
    select v.id as "versionId",v.work_id as "workId",u.id as "objectId",u.host_work_id as "hostWorkId",
      host.state as "hostState",u.kind,v.locale,v.credit,${sentenceText} as text,${grantColumns}
    from public.content_versions v
    join lateral (
      select own.* from public.use_objects own where own.host_work_id=v.work_id and (own.kind='single' or (own.kind='shrine' and v.content_kind='shrine_question'))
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
    is_ai:boolean; inputs_permit:boolean; original_permits_purpose:boolean; source_display:boolean; selected:boolean;
  }>(`select g.id,g.sentence_version_id as "versionId",g.use_object_id as "useObjectId",
      g.purpose,g.state,g.revision,u.kind,h.state as host_state,src.state as source_state,v.is_ai,
      coalesce(dep.live and case g.purpose when 'display' then dep.display when 'export' then dep.export else false end,false) as inputs_permit,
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
    join public.works h on h.id=u.host_work_id ${inscriptionDependencies}
    where g.id=$1 and (g.speaker_id=$2 or (v.is_ai and u.kind in ('duo','shrine') and u.owner_id=$2))`,[grantId,actor]);
  const row=current.rows[0];
  if (!row) return null;
  if (row.kind==='shrine') {
    const shrine=await getShrine(row.useObjectId,actor);
    const part=shrine?.parts.find(p=>p.versionId===row.versionId);
    if(!shrine||!part) return null;
    const currentGrant=part.grants[row.purpose];
    if(currentGrant.revision===null) return null;
    const permitted=row.purpose==='display'?part.displayAllowed:row.purpose==='export'?part.exportAllowed:
      !part.isAi&&part.live&&currentGrant.state==='granted';
    return {id:row.id,versionId:row.versionId,useObjectId:row.useObjectId,purpose:row.purpose,
      state:currentGrant.state,revision:currentGrant.revision,
      projection:{purpose:row.purpose,permitted,publicDisplay:row.purpose==='display'&&permitted&&part.selected&&shrine.state==='published'}};
  }
  const permitted=row.state==='granted' && ['private','published'].includes(row.host_state) &&
    (row.is_ai ? row.inputs_permit : row.original_permits_purpose && row.source_state==='published' && (row.kind==='single' || row.source_display));
  const projection={purpose:row.purpose,permitted,publicDisplay:row.purpose==='display' && permitted && row.host_state==='published'
    && (row.kind==='single' || row.selected)};
  return {id:row.id,versionId:row.versionId,useObjectId:row.useObjectId,
    purpose:row.purpose,state:row.state,revision:row.revision,projection};
}
