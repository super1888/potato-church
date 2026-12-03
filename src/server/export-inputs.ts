import {createHash} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {duoRows,type PartRow} from './grant-reads';
import {lockWorks,requireConnectedSentences} from './grants';
import {readShrine,type ShrinePart,type ShrineRecipe} from './shrine';
import type {TicketBlock,TicketInput} from './ticket-render';
import {WorkError,type Locale} from './works';
import {personalRecipe} from './recipe';
import {exportPhotos} from './photos';
import {sourceUrl} from './share-metadata';

type Reader=Pick<PoolClient,'query'>;
export type Selection={workId:string;useObjectId:string;locale:Locale;sentenceVersionIds:string[];blockIds?:string[];mediaIds?:string[];excerpt:boolean};
type Host={kind:TicketInput['kind'];revision:number;owner:string;container:string;state:string};
type Dep={id:string;revision:number;versionId:string;useObjectId:string;purpose:string};
type FactSource={id:string;revision:string};
type RequiredGrant={versionId:string;purpose:'export'|'display'|'ai_submit';source?:true};
type Block=TicketBlock & {partial:boolean};
type BlockText=Pick<TicketBlock,'label'|'text'|'kind'>;
type PartMeta=Pick<TicketBlock,'versionId'|'credit'|'isAi'|'stampCode'>;

function recipeText(recipe:ShrineRecipe,locale:Locale):BlockText[] {
  const zh=locale==='zh';
  return [
    {label:zh?'菜名':'Recipe',text:recipe.name,kind:'title'},
    {label:zh?'份量与用时':'Servings and time',text:zh?`${recipe.servings} 人份 · ${recipe.minutes} 分钟`:`${recipe.servings} servings · ${recipe.minutes} min`},
    {label:zh?'材料与用量':'Ingredients',text:recipe.ingredients.join('\n')},
    ...recipe.steps.map((text,index)=>({label:(zh?'步骤 ':'Step ')+(index+1),text,kind:'step' as const})),
  ];
}
function blocks(meta:PartMeta,items:BlockText[],partial=false):Block[] {
  return items.map(item=>({...meta,...item,partial}));
}
function shrineBlocks(part:ShrinePart,locale:Locale) {
  const zh=locale==='zh';
  const meta={versionId:part.versionId,credit:part.credit,isAi:part.isAi,stampCode:part.stampCode};
  if(part.recipe) {
    const items=recipeText(part.recipe,locale);
    if(part.text!==part.recipe.name) items.unshift({label:zh?'回答':'Answer',text:part.text});
    return blocks(meta,items,part.independent);
  }
  if(part.claims) return blocks(meta,part.claims.map((c,index)=>({label:(zh?'有源科普 ':'Sourced fact ')+(index+1),
    text:c.text+'\n'+c.title+'\n'+c.url})));
  const label=part.isAi?(zh?'回答':'Answer'):(zh?'原问':'Original question');
  const items:BlockText[]=[{label,text:part.text}];
  if(part.conditions) {
    const c=part.conditions;
    if(c.ingredients) items.push({label:zh?'食材':'Ingredients',text:c.ingredients});
    if(c.equipment) items.push({label:zh?'设备':'Equipment',text:c.equipment});
    if(c.minutes) items.push({label:zh?'分钟':'Minutes',text:String(c.minutes)});
    if(c.servings) items.push({label:zh?'人数':'Servings',text:String(c.servings)});
  }
  return blocks(meta,items);
}
function blockOptions(items:Block[]) {
  return items.flatMap((b,index)=>b.partial?[{id:b.versionId+':'+index,label:b.label}]:[]);
}
export const shrineBlockOptions=(part:ShrinePart,locale:Locale)=>blockOptions(shrineBlocks(part,locale));

type SinglePart={versionId:string;author:string;locale:Locale;credit:string;originalCredit:string;stampCode:string;
  original:string;source:string|null;revision:number;exportState:string|null;grantRevision:number|null;body:Record<string,unknown>};
async function singleParts(db:Reader,workId:string,actor:string,locale:Locale) {
  return (await db.query<SinglePart & {useObjectId:string}>(`select u.id as "useObjectId",u.revision,v.id as "versionId",v.author_id as author,
    v.locale,v.credit,orig.credit as "originalCredit",v.stamp_code as "stampCode",orig.id as original,v.source_version_id as source,
    v.body,ex.state as "exportState",ex.revision as "grantRevision" from public.works w
    join public.use_objects u on u.host_work_id=w.id and u.kind='single'
    join public.content_versions orig on orig.id=w.current_version_id
    join public.content_versions v on v.work_id=w.id
    join public.work_parts p on p.container_version_id=v.id and p.sentence_version_id=v.id and p.position=1
    left join public.sentence_grants ex on ex.sentence_version_id=v.id and ex.use_object_id=u.id and ex.purpose='export'
    where w.id=$1 and w.owner_id=$2 and w.state='published' and not v.is_ai and
      (v.id=orig.id or v.id=(select t.id from public.content_versions t
        join public.sentence_grants g on g.sentence_version_id=t.id and g.use_object_id=u.id and g.purpose='display' and g.state='granted'
        where t.source_version_id=orig.id and t.locale=$3 order by t.seq desc limit 1))
    order by v.seq`,[workId,actor,locale])).rows;
}
function singleBlocks(p:SinglePart,locale:Locale) {
  const zh=locale==='zh';
  const meta={versionId:p.versionId,isAi:false,stampCode:p.stampCode,
    credit:p.source?p.credit+(zh?' · 原作 ':' · Original ')+p.originalCredit:p.credit};
  if(p.stampCode==='personal_recipe') {
    const recipe=personalRecipe(p.body.recipe);
    if(!recipe) throw new WorkError(422,'INVALID_RECIPE_STRUCTURE');
    const passages=recipeText(recipe,locale);
    if(recipe.result) passages.push({label:zh?'成品记录':'Finished dish notes',text:recipe.result});
    return blocks(meta,passages,true);
  }
  const texts:BlockText[]=[];
  if(typeof p.body.subject==='string') texts.push({label:zh?'题面':'Subject',text:p.body.subject,kind:'title'});
  if(typeof p.body.text==='string') texts.push({label:zh?'原句':'Statement',text:p.body.text});
  if(typeof p.body.reason==='string') texts.push({label:zh?'共同点':'Reason',text:p.body.reason});
  if(typeof p.body.conclusion==='string') texts.push({label:zh?'结论':'Conclusion',text:p.body.conclusion});
  if(!texts.length) throw new WorkError(422,'UNSUPPORTED_CONTENT');
  if(p.source) for(const t of texts) t.label=(zh?'译文 · ':'Translation · ')+t.label;
  return blocks(meta,texts);
}
export async function getSingleExportOptions(workId:string,actor:string|null,locale:Locale) {
  if(!actor||!validId(workId)) return null;
  const rows=await singleParts(pool(),workId,actor,locale);
  if(!rows.length) return null;
  return {useObjectId:rows[0].useObjectId,revision:rows[0].revision,parts:rows.map(row=>({
    versionId:row.versionId,label:(locale==='zh'?(row.source?'译文':'原文'):(row.source?'Translation':'Original'))+' · '+row.locale+' · '+row.credit,
    exportGranted:row.exportState==='granted',exportAllowed:row.exportState==='granted'&&(!row.source||rows[0].exportState==='granted'),
    grantRevision:row.grantRevision,canGrant:row.author===actor,requires:[] as string[],
    blocks:blockOptions(singleBlocks(row,locale)),
  }))};
}

async function loadGrants(db:PoolClient,objectId:string,required:RequiredGrant[]):Promise<Dep[]> {
  const wanted=Array.from(new Map(required.map(r=>[JSON.stringify(r),r])).values());
  const {rows}=await db.query<Dep & {state:string|null}>(`select g.id,g.revision,r."versionId",u.id as "useObjectId",r.purpose,g.state
    from jsonb_to_recordset($2::jsonb) as r("versionId" uuid,purpose text,source boolean)
    join public.content_versions v on v.id=r."versionId"
    join public.use_objects u on (case when r.source is true then u.host_work_id=v.work_id and u.kind='single' else u.id=$1 end)
    left join public.sentence_grants g on g.sentence_version_id=v.id and g.use_object_id=u.id and g.purpose=r.purpose
    order by u.id,r."versionId",r.purpose`,[objectId,JSON.stringify(wanted)]);
  if(rows.some(g=>g.state==='withdrawn')) throw new WorkError(410,'WORK_WITHDRAWN');
  if(rows.length!==wanted.length||rows.some(g=>g.state!=='granted')) throw new WorkError(409,'EXPORT_GRANT_REQUIRED');
  return rows.map(({state,...grant})=>grant);
}

function selectBlocks(groups:Block[][],sel:Selection):Block[] {
  const ids=new Set(sel.blockIds);
  const chosen=groups.map(group=>group.filter((b,i)=>!sel.blockIds||!b.partial||ids.delete(b.versionId+':'+i)));
  if(ids.size||chosen.some(group=>!group.length)) throw new WorkError(422,'INVALID_BLOCK_SELECTION');
  return chosen.flat();
}
export async function exportHost(db:Reader,actor:string,workId:string,useObjectId:string) {
  const {rows:[host]}=await db.query<Host>(`select u.kind,u.revision,u.owner_id as owner,w.state,w.current_version_id as container
    from public.use_objects u join public.works w on w.id=u.host_work_id
    where u.id=$1 and u.host_work_id=$2 and (u.owner_id=$3 or (u.kind='duo' and exists(select from public.work_parts p
      join public.content_versions v on v.id=p.sentence_version_id where p.container_version_id=w.current_version_id and v.author_id=$3)))`,[useObjectId,workId,actor]);
  if(!host) throw new WorkError(404,'NOT_FOUND');
  return host;
}
export async function exportInputs(db:PoolClient,actor:string,sel:Selection) {
  const {workId,useObjectId,locale,sentenceVersionIds:ids}=sel;
  // Shared writer order: no version or grant can change between final validation
  // and publication. The preparation transaction releases these locks before rasterization.
  await lockWorks(db,[useObjectId]);
  const host=await exportHost(db,actor,workId,useObjectId);
  if(!['private','published'].includes(host.state)||host.kind==='single'&&host.state!=='published') throw new WorkError(410,'WORK_WITHDRAWN');
  const required:RequiredGrant[]=ids.map(versionId=>({versionId,purpose:'export'}));
  let factSources:FactSource[]=[];
  let groups:Block[][];
  if(host.kind==='single') {
    const rows=(await singleParts(db,workId,actor,locale)).filter(p=>ids.includes(p.versionId));
    for(const p of rows) {
      required.push({versionId:p.versionId,purpose:'display'});
      if(p.source) required.push({versionId:p.original,purpose:'export'},{versionId:p.original,purpose:'display'});
    }
    groups=rows.map(p=>singleBlocks(p,locale));
  } else if(host.kind==='duo') {
    const rows=(await db.query<PartRow>(duoRows+' and u.id=$1 and v.id=any($2) order by p.position',[useObjectId,ids])).rows;
    const humans=rows.filter(row=>!row.isAi);
    if(rows.length!==ids.length) throw new WorkError(422,'INVALID_SENTENCES');
    if(new Set(humans.map(r=>r.speakerId)).size!==2) throw new WorkError(422,'TWO_SPEAKERS_REQUIRED');
    if(rows.some(r=>!r.sourceLive)) throw new WorkError(410,'WORK_WITHDRAWN');
    await requireConnectedSentences(db,humans.map(r=>r.sentenceId));
    for(const row of rows) {
      if(!row.isAi) required.push({versionId:row.sentenceId,purpose:'display',source:true});
      else {
        if(!row.inputVersionIds.every(id=>ids.includes(id))) throw new WorkError(422,'INPUT_SELECTION_REQUIRED');
        for(const id of row.inputVersionIds) required.push({versionId:id,purpose:'ai_submit'});
      }
    }
    const stamps=await db.query<{id:string;stamp_code:string}>('select id,stamp_code from public.content_versions where id=any($1)',[ids]);
    const stampCodes=new Map(stamps.rows.map(v=>[v.id,v.stamp_code]));
    groups=rows.map(row=>blocks({versionId:row.sentenceId,credit:row.credit,isAi:row.isAi,stampCode:stampCodes.get(row.sentenceId)!},
      [{label:row.isAi?(locale==='zh'?'题跋':'Inscription'):(locale==='zh'?'接话 ':'Voice ')+row.position,text:row.text}]));
  } else {
    // Source editors lock these same rows when correcting or withdrawing a fact.
    factSources=(await db.query<FactSource>('select id,revision::text from public.lock_ticket_fact_sources($1,$2)',[useObjectId,ids])).rows;
    const shrine=await readShrine(db,useObjectId,actor,false);
    if(!shrine) throw new WorkError(404,'NOT_FOUND');
    const question=shrine.parts.find(p=>!p.isAi)!;
    const selected=shrine.parts.filter(p=>ids.includes(p.versionId));
    for(const p of selected) {
      if(!p.live) throw new WorkError(410,'WORK_WITHDRAWN');
      if(p.isAi) {
        required.push({versionId:question.versionId,purpose:'ai_submit'});
        if(!p.independent&&!ids.includes(question.versionId)) throw new WorkError(422,'QUESTION_SELECTION_REQUIRED');
      }
    }
    groups=selected.map(p=>shrineBlocks(p,locale));
  }
  if(groups.length!==ids.length) throw new WorkError(422,'INVALID_SENTENCES');
  const grants=await loadGrants(db,useObjectId,required);
  const chosen=selectBlocks(groups,sel);
  const input:TicketInput={kind:host.kind,locale,sourceUrl:sourceUrl(locale,workId),excerpt:sel.excerpt,
    blocks:chosen.map(({partial,...b})=>b)};
  const canExcerpt=chosen.map(b=>b.partial&&chosen.some(other=>other!==b&&other.versionId===b.versionId));
  // The hash also covers the exact attributed fact/source text and URL; neither
  // immutable user text nor a private question is duplicated into the manifest.
  const contentHash=createHash('sha256').update(JSON.stringify(input)).digest('hex');
  const photos=sel.mediaIds?.length?await exportPhotos(db,useObjectId,actor,ids,sel.mediaIds):[];
  const photoManifest=photos.map(({id,versionId,revision,grantRevision,sha256})=>({id,versionId,revision,grantRevision,sha256}));
  return {revision:host.revision,manifest:{grants,factSources,contentHash,...(photos.length?{photos:photoManifest}:{})},input,canExcerpt,photos};
}
