import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {grantMap,type GrantMap} from './grant-reads';
import {grantPrecondition} from './grants';
import {officialAiId,isOfficialByline} from './official-ai';
import {runIntent} from './s2-intents';
import {isObject,WorkError,type Locale} from './works';

const modes=['response','translation','recipe','fact'] as const;
export type ShrineMode=typeof modes[number];
export type ShrineConditions={ingredients?:string;equipment?:string;minutes?:number;servings?:number};
export type ShrineRecipe={name:string;ingredients:string[];minutes:number;servings:number;steps:string[]};
type Claim={sourceId:string;text:string};
export type ShrineAnswerBody={text:string;recipe?:ShrineRecipe;claims?:Claim[];independent?:boolean};
type SourceClaim=Claim & {url:string;title:string;locale:Locale};
type State='private'|'published'|'withdrawn'|'moderated';
export type ShrinePart={
  versionId:string;isAi:boolean;mode:ShrineMode;locale:Locale;credit:string;stampCode:'ai_recipe'|'sourced_fact'|'fiction';
  text:string;conditions?:ShrineConditions;recipe?:ShrineRecipe;claims?:SourceClaim[];independent:boolean;
  live:boolean;selected:boolean;grants:GrantMap;displayAllowed:boolean;exportAllowed:boolean;
};
export type Shrine={id:string;workId:string;revision:number;workRevision:number;versionId:string;state:State;parts:ShrinePart[]};

function stringField(value:unknown,limit:number) {
  if(typeof value!=='string'||!value.trim()||value.length>limit||value.includes('\0')) throw new WorkError(422,'INVALID_FIELD');
  return value.trim();
}
function conditionsFor(mode:ShrineMode,input:unknown):ShrineConditions {
  if(input===undefined) return {};
  if(!isObject(input) || mode!=='recipe' || Object.keys(input).some(k=>!['ingredients','equipment','minutes','servings'].includes(k))) {
    throw new WorkError(422,'INVALID_CONDITIONS');
  }
  const conditions:ShrineConditions={};
  for(const field of ['ingredients','equipment'] as const) {
    if(input[field]!==undefined && input[field]!=='') conditions[field]=stringField(input[field],1000);
  }
  for(const field of ['minutes','servings'] as const) {
    const value=input[field];
    if(value===undefined) continue;
    if(typeof value!=='number'||!Number.isSafeInteger(value)||value<=0) throw new WorkError(422,'INVALID_CONDITIONS');
    conditions[field]=value;
  }
  return conditions;
}

export function createShrine(actor:string,key:string|null,body:Record<string,unknown>) {
  return runIntent(actor,key,'create_shrine',body,async db=>{
    if(body.kind!=='shrine' || !modes.includes(body.mode as ShrineMode) || (body.locale!=='zh'&&body.locale!=='en') ||
        Object.keys(body).some(k=>!['kind','mode','locale','text','credit','conditions'].includes(k))) throw new WorkError(422,'INVALID_SHRINE');
    const mode=body.mode as ShrineMode;
    const text=stringField(body.text,4000),credit=stringField(body.credit,120);
    if(isOfficialByline(credit)) throw new WorkError(422,'RESERVED_BYLINE');
    const conditions=conditionsFor(mode,body.conditions);
    const work=randomUUID(),object=randomUUID(),question=randomUUID(),container=randomUUID();
    await db.query('insert into public.works(id,owner_id) values($1,$2)',[work,actor]);
    await db.query("insert into public.use_objects(id,host_work_id,owner_id,kind) values($1,$2,$3,'shrine')",[object,work,actor]);
    await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,credit,stamp_code,content_kind,body)
      values($1,$2,1,$3,$4,$5,'fiction','shrine_question',$6),($7,$2,2,$3,$4,'Shrine','fiction','shrine','{}')`,
      [question,work,actor,body.locale,credit,{mode,text,conditions},container]);
    await db.query('insert into public.work_parts values($1,1,$2)',[container,question]);
    await db.query('update public.works set current_version_id=$2,revision=1 where id=$1',[work,container]);
    return {status:201,data:{id:object,useObjectId:object,workId:work,versionId:container,questionVersionId:question,revision:1}};
  });
}

// Grant changes and publication lock the host too. This is a fresh read after acquiring the lock.
export async function readShrineInput(db:PoolClient,actor:string,objectId:string,versionId:string) {
  const owner=await db.query(`select w.id from public.use_objects u join public.works w on w.id=u.host_work_id
    where u.kind='shrine' and u.id=$1 and u.owner_id=$2 for update of w`,[objectId,actor]);
  if(!owner.rowCount) throw new WorkError(404,'NOT_FOUND');
  const {rows:[q]}=await db.query<{locale:Locale;body:{text:string;mode:ShrineMode;conditions:ShrineConditions};
    credit:string;state:State;grant_revision:number|null}>(`select v.locale,v.body,v.credit,w.state,g.revision as grant_revision
    from public.content_versions v join public.works w on w.id=v.work_id
    left join public.sentence_grants g on g.sentence_version_id=v.id and g.use_object_id=$3 and g.purpose='ai_submit' and g.state='granted'
    where v.id=$1 and v.work_id=$2 and v.content_kind='shrine_question'`,[versionId,owner.rows[0].id,objectId]);
  if(!q) throw new WorkError(404,'NOT_FOUND');
  if(!['published','private'].includes(q.state)) throw new WorkError(409,'SOURCE_UNAVAILABLE');
  if(!q.grant_revision) throw new WorkError(409,'AI_GRANT_REQUIRED');
  return {versionId,grantRevision:q.grant_revision,locale:q.locale,credit:q.credit,...q.body};
}

export async function storeShrineAnswer(db:PoolClient,objectId:string,locale:Locale,mode:ShrineMode,body:ShrineAnswerBody,
  input:{versionId:string;grantRevision:number}) {
  const {rows:[host]}=await db.query(`select w.id,w.current_version_id,w.owner_id from public.works w
    join public.use_objects u on u.host_work_id=w.id join public.content_versions q on q.work_id=w.id
    where u.kind='shrine' and u.id=$1 and q.id=$2 and q.content_kind='shrine_question' and q.body->>'mode'=$3
      and w.state in ('private','published') for update of w`,[objectId,input.versionId,mode]);
  if(!host) throw new WorkError(409,'SOURCE_UNAVAILABLE');
  const answer=randomUUID(),container=randomUUID();
  const {independent=false,...payload}=body;
  const provenance={use_object_id:objectId,inputs:[{sentence_version_id:input.versionId,ai_submit_revision:input.grantRevision}],independent};
  const stamp=mode==='recipe'?'ai_recipe':mode==='fact'?'sourced_fact':'fiction';
  await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,credit,stamp_code,author_kind,
    is_ai,content_kind,source_version_id,provenance,body) select $1,$2,max(seq)+1,$3,$4,'土豆神',$5,'official_ai',
    true,$6,$7,$8,$9 from public.content_versions where work_id=$2`,[answer,host.id,officialAiId,locale,stamp,
    'shrine_'+mode,input.versionId,provenance,payload]);
  await db.query(`insert into public.content_versions(id,work_id,seq,author_id,locale,credit,stamp_code,content_kind,body)
    select $1,$2,max(seq)+1,$3,$4,'Shrine','fiction','shrine','{}' from public.content_versions where work_id=$2`,
    [container,host.id,host.owner_id,locale]);
  await db.query('insert into public.work_parts select $1,position,sentence_version_id from public.work_parts where container_version_id=$2',
    [container,host.current_version_id]);
  await db.query('insert into public.work_parts select $1,max(position)+1,$2 from public.work_parts where container_version_id=$1',[container,answer]);
  await db.query('update public.works set current_version_id=$2 where id=$1',[host.id,container]);
  await db.query('update public.use_objects set revision=revision+1 where id=$1',[objectId]);
  return answer;
}

type Row={
  id:string;workId:string;revision:number;workRevision:number;container:string;state:State;sentence:string;
  locale:Locale;credit:string;stamp:ShrinePart['stampCode'];ai:boolean;mode:ShrineMode;
  body:ShrineAnswerBody & {conditions?:ShrineConditions};independent:boolean;chosen:boolean;
  inputLive:boolean;inputDisplay:boolean;inputExport:boolean;grants:Partial<GrantMap>;citations:SourceClaim[];
};
type Reader=Pick<PoolClient,'query'>;

export async function readShrine(db:Reader,id:string,actor:string|null,byWork:boolean):Promise<Shrine|null> {
  if(!validId(id)||(!byWork&&!actor)) return null;
  const container=byWork?'pub.container_version_id':'w.current_version_id';
  const {rows}=await db.query<Row>(`select u.id,w.id as "workId",u.revision,w.revision as "workRevision",
    p.container_version_id as container,w.state,v.id as sentence,v.locale,v.credit,v.stamp_code as stamp,v.is_ai as ai,v.body,
    coalesce(v.body->>'mode',q.body->>'mode') as mode, coalesce(v.provenance->'independent'='true',false) as independent,
    exists(select 1 from public.publication_parts sel join public.work_parts sp using(container_version_id,position)
      where sel.use_object_id=u.id and sp.sentence_version_id=v.id) as chosen,
    coalesce(ai.state='granted' and (v.provenance->'inputs'->0->>'ai_submit_revision')::integer=ai.revision
      and v.provenance->>'use_object_id'=u.id::text,false) as "inputLive",
    coalesce(d.state='granted',false) as "inputDisplay",coalesce(e.state='granted',false) as "inputExport",
    coalesce((select jsonb_object_agg(g.purpose,jsonb_build_object('state',g.state,'revision',g.revision))
      from public.sentence_grants g where g.use_object_id=u.id and g.sentence_version_id=v.id),'{}') as grants,
    coalesce((select jsonb_agg(jsonb_build_object('text',entry->>'text','sourceId',s.id,'url',s.url,'title',s.title,'locale',s.locale) order by pos)
      from jsonb_array_elements(v.body->'claims') with ordinality as items(entry,pos)
      join public.authoritative_sources s on s.id=entry->>'sourceId' and s.active
      where entry->>'text'=case when v.locale='zh' then s.claim_zh else s.claim_en end),'[]') as citations
    from public.use_objects u join public.works w on w.id=u.host_work_id
    left join public.publications pub on pub.use_object_id=u.id
    join public.work_parts p on p.container_version_id=${container}
    join public.content_versions v on v.id=p.sentence_version_id and v.work_id=w.id
    left join public.content_versions q on q.id=v.source_version_id and q.content_kind='shrine_question' and q.work_id=w.id
    left join public.sentence_grants ai on ai.sentence_version_id=q.id and ai.use_object_id=u.id and ai.purpose='ai_submit'
    left join public.sentence_grants d on d.sentence_version_id=q.id and d.use_object_id=u.id and d.purpose='display'
    left join public.sentence_grants e on e.sentence_version_id=q.id and e.use_object_id=u.id and e.purpose='export'
    where u.kind='shrine' and ${byWork?"w.id=$1 and w.state='published'":"u.id=$1 and u.owner_id=$2"}
    order by p.position`,byWork?[id]:[id,actor]);
  if(!rows.length) return null;
  const head=rows[0];
  const active=['private','published'].includes(head.state);
  const questionChosen=rows.some(row=>!row.ai&&row.chosen);
  const parts:ShrinePart[]=[];
  for(const row of rows) {
    const grants=grantMap(row.grants);
    const factsAvailable=row.mode!=='fact'||!row.ai||(row.citations.length>0&&row.citations.length===row.body.claims?.length);
    const live=active&&(!row.ai||row.inputLive&&factsAvailable);
    const displayAllowed=live&&grants.display.state==='granted'&&(!row.ai||row.independent||row.inputDisplay);
    const exportAllowed=live&&grants.export.state==='granted'&&(!row.ai||row.independent||row.inputExport);
    // Older S4 publications may have selected only a dependent answer.
    // Hide that answer until its owner actively republishes the pair.
    const selected=row.chosen&&(!row.ai||row.independent||questionChosen);
    if(byWork&&(!selected||!displayAllowed)) continue;
    const readable=!row.ai||live;
    const part:ShrinePart={versionId:row.sentence,isAi:row.ai,mode:row.mode,locale:row.locale,credit:row.credit,
      stampCode:row.stamp,text:readable?row.ai&&row.mode==='fact'?row.citations.map(c=>c.text).join(' '):row.body.text:'',
      selected,independent:row.independent,live,grants,displayAllowed,exportAllowed};
    if(readable&&row.body.conditions) part.conditions=row.body.conditions;
    if(readable&&row.body.recipe) part.recipe=row.body.recipe;
    if(readable&&row.ai&&row.mode==='fact') part.claims=row.citations;
    parts.push(part);
  }
  if(byWork&&!parts.length) return null;
  return {id:head.id,workId:head.workId,versionId:head.container,revision:head.revision,workRevision:head.workRevision,state:head.state,parts};
}
export const getShrine=(id:string,actor:string|null)=>readShrine(pool(),id,actor,false);
export const getShrineByWork=(workId:string,db:Reader=pool())=>readShrine(db,workId,null,true);
export function selectShrineVersion(shrine:Shrine,version:string):Shrine|null {
  const selected=shrine.parts.find(part=>part.versionId===version);
  if(!selected) return null;
  const parts=shrine.parts.filter(part=>part===selected||(!part.isAi&&selected.isAi&&!selected.independent));
  return {...shrine,parts};
}
export async function listMyShrines(actor:string) {
  return (await pool().query<{id:string;locale:Locale;mode:ShrineMode;text:string}>(`select u.id,q.locale,q.body->>'mode' as mode,
    q.body->>'text' as text from public.use_objects u join public.content_versions q on q.work_id=u.host_work_id
    and q.content_kind='shrine_question' where u.owner_id=$1 and u.kind='shrine' order by u.id`,[actor])).rows;
}

export async function readShrineResult(actor:string,objectId:string,versionId:string) {
  const shrine=await getShrine(objectId,actor);
  const answer=shrine?.parts.find(p=>p.isAi&&p.versionId===versionId&&p.live);
  return answer?{id:versionId,useObjectId:objectId,authorKind:'official_ai' as const,...answer}:null;
}

export async function publishShrine(actor:string,key:string|null,objectId:string,body:Record<string,unknown>,headers=new Headers()) {
  const match=headers.get('if-match'),none=headers.get('if-none-match');
  return runIntent(actor,key,'publish_shrine',{objectId,body,match,none},async db=>{
    const locked=await db.query(`select w.id from public.works w join public.use_objects u on w.id=u.host_work_id
      where u.id=$1 and u.kind='shrine' and u.owner_id=$2 for update of w`,[objectId,actor]);
    if(!locked.rowCount) throw new WorkError(404,'NOT_FOUND');
    const shrine=await readShrine(db,objectId,actor,false);
    if(!shrine||!['private','published'].includes(shrine.state)) throw new WorkError(409,'SOURCE_UNAVAILABLE');
    if(Object.keys(body).some(k=>!['expectedRevision','versionId','sentenceVersionIds'].includes(k))) throw new WorkError(422,'UNKNOWN_FIELD');
    if(grantPrecondition(headers,body.expectedRevision)!==shrine.revision || body.versionId!==shrine.versionId) throw new WorkError(412,'VERSION_CHANGED');
    const ids=body.sentenceVersionIds;
    if(!Array.isArray(ids)||!ids.length||ids.some(v=>typeof v!=='string'||!validId(v))||new Set(ids).size!==ids.length) throw new WorkError(422,'INVALID_SENTENCES');
    const question=shrine.parts.find(p=>!p.isAi)!;
    const selected=shrine.parts.filter(p=>ids.includes(p.versionId));
    if(selected.length!==ids.length) throw new WorkError(422,'INVALID_SENTENCES');
    if(selected.some(p=>!p.live || (!p.isAi||!p.independent)&&!question.displayAllowed)) throw new WorkError(409,'DISPLAY_GRANT_REQUIRED');
    if(!ids.includes(question.versionId)&&selected.some(p=>p.isAi&&!p.independent)) {
      throw new WorkError(422,'ORIGINAL_QUESTION_REQUIRED');
    }
    for(const answer of selected.filter(p=>p.isAi)) {
      await db.query(`insert into public.sentence_grants(speaker_id,sentence_version_id,use_object_id,purpose,state)
        values($1,$2,$3,'display','granted') on conflict(speaker_id,sentence_version_id,use_object_id,purpose)
        do update set state='granted',revision=sentence_grants.revision+1 where sentence_grants.state<>'granted'`,
        [officialAiId,answer.versionId,objectId]);
    }
    await db.query('delete from public.publication_parts where use_object_id=$1',[objectId]);
    await db.query(`insert into public.publications values($1,$2,$3) on conflict(use_object_id)
      do update set container_version_id=excluded.container_version_id`,[objectId,shrine.workId,shrine.versionId]);
    await db.query(`insert into public.publication_parts select $1,container_version_id,position from public.work_parts
      where container_version_id=$2 and sentence_version_id=any($3)`,[objectId,shrine.versionId,ids]);
    await db.query("update public.works set state='published',published_at=coalesce(published_at,now()),revision=revision+1 where id=$1",[shrine.workId]);
    await db.query('update public.use_objects set revision=revision+1 where id=$1',[objectId]);
    return {status:200,data:{id:shrine.workId,workId:shrine.workId,useObjectId:objectId,versionId:shrine.versionId,
      revision:shrine.revision+1,sharePath:'/'+question.locale+'/works/'+shrine.workId}};
  });
}
