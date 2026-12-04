import {isOfficialByline} from './official-ai';
import {getShrineByWork} from './shrine';
import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {runIntent} from './s2-intents';
import {lockKitchenHosts,recipeSourceWork,requireVisibleWish,reviseRecipe} from './kitchen';
import {appendSingleVersion} from './single-version';
import {parseSubmission, validId, WorkError, type Locale} from './works';
import {factSourceWork,submitLocalFact} from './local-facts';
import {lockContributions,reportRankWork} from './contributions';

type Body = Record<string,unknown>;
export type Interaction = 'reply'|'comment'|'challenge'|'repost';
export type CommunityOperation = 'reply'|'reaction'|'version'|'settings'|'report';
type Target = {
  id:string; owner_id:string; state:string; revision:number; current_version_id:string;
  use_object_id:string; content_kind:'original'|Interaction; stamp_code:string; visible:boolean;
  chain_closed:boolean; mute_contact:boolean; settings_revision:number;
};

function allowed(body:Body, fields:string[]) {
  if (Object.keys(body).some(field => !fields.includes(field))) throw new WorkError(422,'UNKNOWN_FIELD');
}
function textField(body:Body,key:string,max:number) {
  const value=body[key];
  if (typeof value!=='string' || value.length>max || value.includes('\0') || !value.trim()) {
    throw new WorkError(422,'INVALID_'+key.toUpperCase());
  }
  return value.trim();
}
function revisionMatches(value:unknown, expected:number) {
  if (value===undefined) throw new WorkError(428,'VERSION_REQUIRED');
  if (!Number.isSafeInteger(value) || (value as number)<0) throw new WorkError(400,'INVALID_VERSION');
  if (value!==expected) throw new WorkError(412,'VERSION_CHANGED');
}

async function lockWork(db:PoolClient,id:string) {
  if (!validId(id)) throw new WorkError(404,'NOT_FOUND');
  // All interactive writes and source withdrawal serialize on the host. Read grants and
  // settings in a new statement after acquiring the lock so they reflect the winning writer.
  const locked=await db.query('select 1 from public.works where id=$1 for update',[id]);
  if (!locked.rowCount) throw new WorkError(404,'NOT_FOUND');
}
async function singleTarget(db:PoolClient,id:string):Promise<Target> {
  const {rows}=await db.query<Target>(`select w.id,w.owner_id,w.state,w.revision,w.current_version_id,
    u.id as use_object_id,v.content_kind,v.stamp_code,
    (w.state='published' and exists(select 1 from public.sentence_grants g where
        g.sentence_version_id=v.id and g.use_object_id=u.id and g.purpose='display' and g.state='granted')) as visible,
    coalesce(s.chain_closed,false) as chain_closed,coalesce(s.mute_contact,false) as mute_contact,
    coalesce(s.revision,1) as settings_revision
    from public.works w join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    join public.content_versions v on v.id=w.current_version_id
    left join public.interaction_settings s on s.work_id=w.id where w.id=$1`,[id]);
  if (!rows[0]) throw new WorkError(404,'NOT_FOUND');
  return rows[0];
}

function checkOwner(target:Target,account:string) {
  if (target.owner_id!==account) throw new WorkError(target.visible?403:404,target.visible?'OWNER_REQUIRED':'NOT_FOUND');
}
function checkSource(target:Target,source:unknown) {
  if (!target.visible) throw new WorkError(404,'NOT_FOUND');
  if (source===undefined) throw new WorkError(428,'VERSION_REQUIRED');
  if (typeof source!=='string' || !validId(source)) throw new WorkError(422,'INVALID_SOURCE');
  if (source!==target.current_version_id) throw new WorkError(412,'VERSION_CHANGED');
}

function authoredLine(body:Body,kind:Interaction) {
  if (body.displayConsent!==true) throw new WorkError(422,'DISPLAY_CONSENT_REQUIRED');
  if (body.locale!=='zh' && body.locale!=='en') throw new WorkError(422,'INVALID_LOCALE');
  const text=textField(body,'text',2000);
  const required=kind==='reply' || kind==='challenge';
  const reason=required || body.reason!==undefined && body.reason!=='' ? textField(body,'reason',4000) : undefined;
  const credit=textField(body,'credit',120);
  if (isOfficialByline(credit)) throw new WorkError(422,'RESERVED_BYLINE');
  return {locale:body.locale as Locale,credit,payload:reason?{text,reason}:{text}};
}

async function respond(db:PoolClient,target:Target,account:string,kind:Interaction,body:Body) {
  if ((kind==='reply' || kind==='repost') && target.chain_closed) throw new WorkError(409,'CHAIN_CLOSED');
  const {locale,credit,payload}=authoredLine(body,kind);
  const id=randomUUID();
  await db.query('insert into public.works(id,owner_id) values($1,$2)',[id,account]);
  const {rows}=await db.query<{id:string}>(`insert into public.use_objects(host_work_id,owner_id,kind)
    values($1,$2,'single') returning id`,[id,account]);
  const result=await appendSingleVersion(db,id,rows[0].id,account,kind,locale,credit,payload);
  // The relation stores only the responder's own explanation; source wording is resolved on read.
  const edge=await db.query<{id:string}>(`insert into public.reference_edges(from_version_id,to_version_id,kind,detail,author_id)
    values($1,$2,$3,$4,$5) returning id`,[result.versionId,target.current_version_id,kind,payload.reason??payload.text,account]);
  if (account!==target.owner_id && !target.mute_contact) {
    await db.query('insert into public.interaction_notices(recipient_id,work_id,edge_id) values($1,$2,$3)',
      [target.owner_id,target.id,edge.rows[0].id]);
  }
  return {status:201 as const,data:result};
}

async function revise(db:PoolClient,target:Target,account:string,body:Body) {
  checkOwner(target,account);
  revisionMatches(body.expectedRevision,target.revision);
  if (target.state!=='published') throw new WorkError(409,'STATE_CONFLICT');
  const {expectedRevision:_revision,...content}=body;
  if(target.stamp_code==='personal_recipe') return reviseRecipe(db,account,target.id,target.use_object_id,target.current_version_id,content);
  if(target.stamp_code==='sourced_fact') return submitLocalFact(db,account,content,
    {id:target.id,objectId:target.use_object_id,versionId:target.current_version_id});
  if (target.content_kind==='original') {
    const {locale,credit,subject,reason,conclusion}=parseSubmission(content);
    return appendSingleVersion(db,target.id,target.use_object_id,account,'original',locale,credit,{subject,reason,conclusion});
  }
  allowed(content,['text','reason','credit','locale','displayConsent']);
  const {locale,credit,payload}=authoredLine(content,target.content_kind);
  const result=await appendSingleVersion(db,target.id,target.use_object_id,account,target.content_kind,locale,credit,payload);
  // Preserve each version's own relationship/evidence without mutating earlier versions or grants.
  await db.query(`insert into public.reference_edges(from_version_id,to_version_id,kind,detail,author_id)
    select $1,to_version_id,kind,$2,author_id from public.reference_edges where from_version_id=$3 and state='active'`,
    [result.versionId,payload.reason??payload.text,target.current_version_id]);
  return result;
}

export function mutateCommunity(account:string,key:string|null,operation:CommunityOperation,id:string,body:Body) {
  return runIntent(account,key,operation,{workId:id,body},async db=>{
    const secondary=operation==='version'?(recipeSourceWork(body)??factSourceWork(body)):null;
    if(operation==='report'&&body.wishId===undefined) await lockContributions(db);
    if(secondary) await lockKitchenHosts(db,[id,secondary]);
    else await lockWork(db,id);
    if (operation==='report') {
      if (body.wishId!==undefined) {
        allowed(body,['workId','wishId','reason']);
        if(typeof body.wishId!=='string'||!validId(body.wishId)) throw new WorkError(422,'INVALID_WISH');
        await requireVisibleWish(db,id,body.wishId);
        const {rows:[report]}=await db.query<{id:string}>(`insert into public.reports(work_id,reporter_id,reason,wish_id)
          values($1,$2,$3,$4) returning id`,[id,account,textField(body,'reason',1500),body.wishId]);
        return {status:201,data:{id:report.id,workId:id}};
      }
      const allowedTarget=await db.query<{kind:string}>(`select u.kind from public.works w join public.use_objects u on u.host_work_id=w.id
        where w.id=$1 and (
          (u.kind='single' and (w.owner_id=$2 or (w.state='published' and exists (
            select 1 from public.sentence_grants g where g.sentence_version_id=w.current_version_id and g.use_object_id=u.id
              and g.purpose='display' and g.state='granted'))))
          or (u.kind in ('duo','shrine') and w.state='published' and exists (
            select 1 from public.publications p where p.use_object_id=u.id))
        )`,[id,account]);
      const target=allowedTarget.rows[0];
      if (!target || target.kind==='shrine' && !await getShrineByWork(id,db)) throw new WorkError(404,'NOT_FOUND');
      allowed(body,['workId','reason']);
      const why=textField(body,'reason',1500);
      const {rows}=await db.query<{id:string}>('insert into public.reports(work_id,reporter_id,reason) values($1,$2,$3) returning id',
        [id,account,why]);
      const disputeIds=target.kind==='single'?await reportRankWork(db,account,id,why):[];
      return {status:201,data:{id:rows[0].id,workId:id,...(disputeIds.length?{disputeIds}:{})}};
    }
    const target=await singleTarget(db,id);
    if (operation==='version') return {status:201, data:await revise(db,target,account,body)};
    if (operation==='settings') {
      checkOwner(target,account);
      allowed(body,['expectedRevision','chainClosed','muteContact']);
      revisionMatches(body.expectedRevision,target.settings_revision);
      if ((body.chainClosed===undefined && body.muteContact===undefined) ||
          ('chainClosed' in body && typeof body.chainClosed!=='boolean') ||
          ('muteContact' in body && typeof body.muteContact!=='boolean')) throw new WorkError(422,'INVALID_SETTINGS');
      const {rows}=await db.query<{revision:number}>(`insert into public.interaction_settings(work_id,chain_closed,mute_contact,revision)
        values($1,$2,$3,2) on conflict(work_id) do update set chain_closed=excluded.chain_closed,
        mute_contact=excluded.mute_contact,revision=interaction_settings.revision+1 returning revision`,
        [id,body.chainClosed??target.chain_closed,body.muteContact??target.mute_contact]);
      return {status:200,data:{id,workId:id,revision:rows[0].revision}};
    }
    checkSource(target,body.sourceVersionId);
    if (operation==='reaction' && body.kind==='agree') {
      allowed(body,['kind','sourceVersionId']);
      await db.query('insert into public.work_agreements(work_id,account_id) values($1,$2) on conflict do nothing',[id,account]);
      return {status:200,data:{id,workId:id}};
    }
    const kind=operation==='reply'?'reply':body.kind;
    if (kind!=='reply' && kind!=='comment' && kind!=='challenge' && kind!=='repost' ||
        operation==='reaction' && kind==='reply') throw new WorkError(422,'INVALID_KIND');
    allowed(body,['sourceVersionId','text','reason','locale','credit','displayConsent',...(operation==='reaction'?['kind']:[])]);
    return respond(db,target,account,kind,body);
  });
}
