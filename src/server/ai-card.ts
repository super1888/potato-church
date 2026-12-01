import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool} from './db';
import {lockWorks,requireConnectedSentences} from './grants';
import {duoPartQuery, duoRows, type PartRow} from './grant-reads';
import {officialAiId} from './official-ai';
import {WorkError, type Locale} from './works';

type InputRevision = {versionId:string;grantRevision:number};

export async function readInscriptionInputs(db:PoolClient,actor:string,objectId:string,sentenceVersionIds:string[]) {
  await lockWorks(db,[objectId]);
  const {rows}=await db.query<PartRow>(duoRows+' and u.id=$1 order by p.position',[objectId]);
  if (!rows.length || !rows.some(row=>!row.isAi && row.speakerId===actor)) throw new WorkError(404,'NOT_FOUND');
  if (!['private','published'].includes(rows[0].state)) throw new WorkError(409,'SOURCE_UNAVAILABLE');
  const ids=new Set(sentenceVersionIds);
  const selected=rows.filter(row=>ids.has(row.sentenceId));
  if (selected.length!==sentenceVersionIds.length || selected.some(row=>row.isAi)) throw new WorkError(422,'INVALID_SENTENCES');
  if (new Set(selected.map(row=>row.speakerId)).size!==2) throw new WorkError(422,'TWO_SPEAKERS_REQUIRED');
  await requireConnectedSentences(db,selected.map(row=>row.sentenceId));
  return selected.map(row=>{
    const consent=row.grants.ai_submit;
    if (!row.sourceLive || consent?.state!=='granted' || consent.revision===null) throw new WorkError(409,'AI_GRANT_REQUIRED');
    return {versionId:row.sentenceId,grantRevision:consent.revision,text:row.text,credit:row.credit};
  });
}

export async function storeInscription(db:PoolClient,objectId:string,locale:Locale,text:string,inputs:InputRevision[]) {
  // The caller holds the rechecked human source locks in the settlement transaction.
  // Advancing the private version leaves the previous publication visible.
  const {rows:[host]}=await db.query<{id:string;owner_id:string;current_version_id:string}>(`
    select w.id,w.owner_id,w.current_version_id from public.works w join public.use_objects u on u.host_work_id=w.id
    where u.id=$1 and u.kind='duo' for update of w`,[objectId]);
  if (!host) throw new WorkError(404,'NOT_FOUND');
  const id=randomUUID(),container=randomUUID();
  const provenance={use_object_id:objectId,inputs:inputs.map(input=>({
    sentence_version_id:input.versionId,ai_submit_revision:input.grantRevision,
  }))};
  await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,credit,stamp_code,
    author_kind,is_ai,content_kind,provenance,body)
    select $1,$2,max(seq)+1,$3,$4,'土豆神','fiction','official_ai',true,'inscription',$5,$6
    from public.content_versions where work_id=$2`,[id,host.id,officialAiId,locale,provenance,{text}]);
  await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,credit,stamp_code,content_kind,body)
    select $1,$2,max(seq)+1,$3,$4,'Duo','fiction','duo','{}' from public.content_versions where work_id=$2`,
    [container,host.id,host.owner_id,locale]);
  // Retain the human selection and its order. Older inscriptions stay attached to their
  // immutable versions, including the version currently bound to the public card.
  await db.query(`insert into public.work_parts(container_version_id,position,sentence_version_id)
    select $1,p.position,p.sentence_version_id from public.work_parts p
    join public.content_versions line on line.id=p.sentence_version_id
    where p.container_version_id=$2 and not line.is_ai`,[container,host.current_version_id]);
  await db.query(`insert into public.work_parts(container_version_id,position,sentence_version_id)
    select $1,max(position)+1,$2 from public.work_parts where container_version_id=$1`,[container,id]);
  await db.query('update public.works set current_version_id=$2 where id=$1',[host.id,container]);
  // Object revision tracks private edits. Work revision tracks what public readers and editors can act upon.
  await db.query('update public.use_objects set revision=revision+1 where id=$1',[objectId]);
  return id;
}

export async function readInscriptionResult(actor:string,objectId:string,versionId:string) {
  const query=duoPartQuery(`select member.container_version_id from public.work_parts member
    join public.content_versions container on container.id=member.container_version_id
    where member.sentence_version_id=$2 and container.work_id=host.id`);
  const {rows}=await pool().query<PartRow>(query+' and u.id=$1',[objectId,versionId]);
  if (!rows.some(row=>!row.isAi && row.speakerId===actor)) return null;
  const line=rows.find(row=>row.isAi && row.sentenceId===versionId);
  if (!line || !['private','published'].includes(line.state) || !line.sourceLive || !line.previewInputs ||
      line.grants.display?.state==='withdrawn') return null;
  return {id:versionId,versionId,useObjectId:objectId,text:line.text,credit:line.credit,locale:line.locale,
    authorKind:'official_ai' as const,isAi:true as const,stampCode:'fiction' as const};
}
