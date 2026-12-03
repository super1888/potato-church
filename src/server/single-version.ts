import type {PoolClient} from 'pg';
import type {Locale} from './works';

// The caller locks an existing work before appending or owns a newly inserted work.
export async function appendSingleVersion(db:PoolClient,workId:string,objectId:string,account:string,
  kind:string,locale:Locale,credit:string,payload:Record<string,unknown>,stamp:'fiction'|'personal_recipe'|'sourced_fact'='fiction',publish=true) {
  const {rows:[version]}=await db.query<{id:string}>(`insert into public.content_versions(work_id,seq,author_id,locale,stamp_code,credit,body,content_kind)
    select $1,coalesce(max(seq),0)+1,$2,$3,$4,$5,$6,$7 from public.content_versions where work_id=$1 returning id`,
    [workId,account,locale,stamp,credit,payload,kind]);
  await db.query('insert into public.work_parts(container_version_id,position,sentence_version_id) values($1,1,$1)',[version.id]);
  await db.query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
    values($1,$2,$3,'display','granted')`,[account,version.id,objectId]);
  const {rows:[work]}=publish?await db.query<{revision:number}>(`update public.works set current_version_id=$2,revision=revision+1,
    state='published',published_at=coalesce(published_at,clock_timestamp()) where id=$1 returning revision`,[workId,version.id]):
    await db.query<{revision:number}>('select revision from public.works where id=$1',[workId]);
  return {id:workId,workId,useObjectId:objectId,versionId:version.id,revision:work.revision,sharePath:'/'+locale+'/works/'+workId};
}
