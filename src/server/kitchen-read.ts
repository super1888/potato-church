import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {getReferencedVersion} from './community-read';
import {getShrineByWork} from './shrine';

type Reader=Pick<PoolClient,'query'>;
export type ReproductionKind='reproduction'|'adaptation';
export type KitchenSource={workId:string;versionId:string;title:string;credit:string;isAi:boolean;revised:boolean;closed:boolean};

export async function kitchenSource(db:Reader,workId:string,versionId:string):Promise<KitchenSource|null> {
  if(!validId(workId)||!validId(versionId)) return null;
  const {rows:[host]}=await db.query<{kind:string;current:string;closed:boolean}>(`select u.kind,w.current_version_id as current,
    coalesce(s.chain_closed,false) as closed from public.works w join public.use_objects u on u.host_work_id=w.id
    left join public.interaction_settings s on s.work_id=w.id where w.id=$1 and w.state='published'
    and (u.kind='shrine' or exists (select 1 from public.sentence_grants g where g.use_object_id=u.id
      and g.sentence_version_id=w.current_version_id and g.purpose='display' and g.state='granted'))`,[workId]);
  if(!host) return null;
  if(host.kind==='shrine') {
    const part=(await getShrineByWork(workId,db))?.parts.find(p=>p.versionId===versionId&&p.isAi&&p.mode==='recipe'&&p.recipe);
    return part?{workId,versionId,title:part.recipe!.name,credit:part.credit,isAi:true,revised:false,closed:host.closed}:null;
  }
  if(host.kind!=='single') return null;
  const line=await getReferencedVersion(workId,versionId,db);
  if(line?.state!=='available'||!line.text||!line.credit) return null;
  return {workId,versionId,title:line.text,credit:line.credit,isAi:false,
    revised:host.current!==(line.sourceVersionId??versionId),closed:host.closed};
}

const liveRecipe=`from public.works w join public.use_objects u on u.host_work_id=w.id and u.kind='single'
  join public.content_versions v on v.id=w.current_version_id and v.stamp_code='personal_recipe' and v.author_kind='human'
  join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=v.id and g.purpose='display' and g.state='granted'`;

export async function listKitchenRecipes() {
  const {rows}=await pool().query<{workId:string;versionId:string;title:string;credit:string;servings:number;minutes:number}>(`
    select w.id as "workId",v.id as "versionId",v.body#>>'{recipe,name}' as title,v.credit,
      (v.body#>>'{recipe,servings}')::int as servings,(v.body#>>'{recipe,minutes}')::int as minutes
    ${liveRecipe} where w.state='published' and v.body ? 'recipe' order by w.published_at desc,w.id desc limit 40`);
  return rows;
}

type Reproduction={workId:string;versionId:string;title:string;credit:string;kind:ReproductionKind;detail:string|null;
  sourceVersionId:string|null;sourceRevised:boolean;sourceWithdrawn:boolean};

// Only a public recipe qualifies to keep a formerly public single source discoverable.
export async function hasKitchenReproductions(workId:string) {
  const {rowCount}=await pool().query(`select 1 ${liveRecipe}
    join public.reference_edges e on e.from_version_id=v.id and e.kind in ('reproduction','adaptation') and e.state='active'
    join public.content_versions s on s.id=e.to_version_id and s.work_id=$1
    where w.state='published' limit 1`,[workId]);
  return Boolean(rowCount);
}

export async function readReproductions(workId:string,versionId?:string) {
  const {rows}=await pool().query<Reproduction & {originKind:string}>(`select w.id as "workId",v.id as "versionId",v.credit,
    v.body#>>'{recipe,name}' as title,e.kind,e.detail,s.id as "sourceVersionId",su.kind as "originKind",
    (su.kind='single' and origin.current_version_id<>coalesce(s.source_version_id,s.id)) as "sourceRevised",
    (origin.state<>'published' or (su.kind='single' and (
      not exists(select 1 from public.sentence_grants g where g.use_object_id=su.id and g.sentence_version_id=origin.current_version_id
        and g.purpose='display' and g.state='granted') or
      not exists(select 1 from public.sentence_grants g where g.use_object_id=su.id and g.sentence_version_id=s.id
        and g.purpose='display' and g.state='granted') or not exists(select 1 from public.sentence_grants g
        where g.use_object_id=su.id and g.sentence_version_id=coalesce(s.source_version_id,s.id) and g.purpose='display' and g.state='granted')
    ))) as "sourceWithdrawn"
    ${liveRecipe}
    join public.reference_edges e on e.from_version_id=v.id and e.kind in ('reproduction','adaptation') and e.state='active'
    join public.content_versions s on s.id=e.to_version_id and s.work_id=$1
    join public.works origin on origin.id=s.work_id and origin.published_at is not null and origin.state in ('published','withdrawn')
    join public.use_objects su on su.host_work_id=origin.id
    where w.state='published' and ($2::uuid is null or e.to_version_id=$2)
    order by w.published_at desc,w.id desc limit 50`,[workId,versionId??null]);
  const shrine=rows.some(row=>row.originKind==='shrine')?await getShrineByWork(workId):null;
  return rows.map(({originKind,...row})=>{
    const hidden=row.sourceWithdrawn||originKind==='shrine'&&!shrine?.parts.some(part=>part.versionId===row.sourceVersionId);
    return hidden?{...row,detail:null,sourceVersionId:null,sourceRevised:false,sourceWithdrawn:true}:row;
  });
}

export async function readRecipeOrigin(workId:string,versionId:string) {
  const {rows:[edge]}=await pool().query<{workId:string;versionId:string;state:string;kind:ReproductionKind;detail:string}>(`
    select s.work_id as "workId",s.id as "versionId",origin.state,e.kind,e.detail
    from public.reference_edges e join public.content_versions s on s.id=e.to_version_id
    join public.works origin on origin.id=s.work_id and origin.published_at is not null
    join public.content_versions v on v.id=e.from_version_id and v.work_id=$1 and v.stamp_code='personal_recipe'
    join public.works w on w.id=v.work_id and w.state='published'
    join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=v.id and g.purpose='display' and g.state='granted'
    where v.id=$2 and e.kind in ('reproduction','adaptation') and e.state='active'`,[workId,versionId]);
  if(!edge||edge.state==='private') return null;
  const source=await kitchenSource(pool(),edge.workId,edge.versionId);
  return source?{state:'available' as const,source,kind:edge.kind,detail:edge.detail}:{state:'withdrawn' as const};
}

export type KitchenWish={id:string;dish:string;votes:number;voted:boolean;claimId:string|null;fulfilled:boolean;
  recipes:{workId:string;title:string;credit:string}[]};
export async function readKitchenWishes(source:KitchenSource,actor:string|null) {
  return (await pool().query<KitchenWish>(`select q.id,q.dish,count(v.account_id)::int as votes,
    coalesce(bool_or(v.account_id=$3),false) as voted,c.id as "claimId",c.recipe_work_id is not null as fulfilled,
    coalesce((select jsonb_agg(to_jsonb(submitted)) from (
      select w.id as "workId",v.body#>>'{recipe,name}' as title,v.credit ${liveRecipe}
      join public.kitchen_claims done on done.recipe_work_id=w.id and done.wish_id=q.id
      where w.state='published' order by w.published_at desc,w.id desc limit 30
    ) submitted),'[]'::jsonb) as recipes
    from public.kitchen_wishes q left join public.kitchen_votes v on v.wish_id=q.id
    left join public.kitchen_claims c on c.wish_id=q.id and c.account_id=$3
    where q.source_work_id=$1 and q.source_version_id=$2 group by q.id,c.id order by votes desc,q.id limit 50`,
    [source.workId,source.versionId,actor])).rows;
}

export async function readClaim(actor:string,id:string,db:Reader=pool()) {
  if(!validId(id)) return null;
  const {rows:[row]}=await db.query<{id:string;wishId:string;workId:string;versionId:string;dish:string;fulfilledWorkId:string|null}>(`
    select c.id,q.id as "wishId",q.source_work_id as "workId",q.source_version_id as "versionId",q.dish,c.recipe_work_id as "fulfilledWorkId"
    from public.kitchen_claims c join public.kitchen_wishes q on q.id=c.wish_id where c.id=$1 and c.account_id=$2`,[id,actor]);
  if(!row) return null;
  const source=await kitchenSource(db,row.workId,row.versionId);
  return source?{...row,source}:null;
}

export async function readRecipeWish(workId:string) {
  const {rows:[wish]}=await pool().query<{id:string;dish:string;workId:string;versionId:string}>(`select q.id,q.dish,q.source_work_id as "workId",
    q.source_version_id as "versionId" from public.kitchen_claims c join public.kitchen_wishes q on q.id=c.wish_id
    where c.recipe_work_id=$1`,[workId]);
  if(!wish||!await kitchenSource(pool(),wish.workId,wish.versionId)) return null;
  return wish;
}

export async function readRecipeVersions(workId:string) {
  return (await pool().query<{id:string;seq:number}>(`select v.id,v.seq from public.content_versions v
    join public.works w on w.id=v.work_id and w.state='published' join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    join public.sentence_grants g on g.use_object_id=u.id and g.sentence_version_id=v.id and g.purpose='display' and g.state='granted'
    where w.id=$1 and v.stamp_code='personal_recipe' and v.id<>w.current_version_id order by v.seq desc`,[workId])).rows;
}
