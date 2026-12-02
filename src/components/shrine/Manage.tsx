'use client';
import {useState} from 'react';
import type {Shrine,ShrinePart} from '@/src/server/shrine';
import type {GrantPurpose} from '@/src/server/grant-reads';
import {Withdraw} from '../Withdraw';
import {TicketExport,type BlockOption} from '../exports/TicketExport';
import {useCommunityWrite,WriteMessage,type Locale} from '../community/write';
import {Ask} from './Ask';
import {Generate} from './Generate';
import {Line} from './Line';
import {titles} from './labels';
import styles from './shrine.module.css';
import css from '../community/paper.module.css';

function Uses({part,actor,objectId,archived,locale}:{part:ShrinePart;actor:string;objectId:string;archived:boolean;locale:Locale}) {
  const en=locale==='en';
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const [pending,setPending]=useState<GrantPurpose|null>(null);
  const uses:GrantPurpose[]=part.isAi?['display','export']:['ai_submit','display','export'];
  const names=part.isAi?{display:en?'Allow display of this answer':'允许站内展示这条回答',export:en?'Allow export of this answer':'允许导出这条回答',ai_submit:''}:
    {ai_submit:en?'Allow sending this question to AI':'允许将这条提问提交给 AI',display:en?'Allow site display of the question':'允许站内展示提问',export:en?'Allow export of the question':'允许导出提问'};
  async function toggle(purpose:GrantPurpose) {
    const grant=part.grants[purpose];
    if(busy||pending) return;
    setPending(purpose);
    const precondition:Record<string,string>=grant.revision===null?{'If-None-Match':'*'}:{'If-Match':'"'+grant.revision+'"'};
    const result=await write('/grants/'+part.versionId+'/'+objectId+'/'+purpose,
      {state:grant.state==='granted'?'withdrawn':'granted'},'PUT',precondition);
    if(result) window.location.reload();
    else setPending(null);
  }
  return <div className={styles.uses}>{uses.map(p=>{
    const granted=part.grants[p].state==='granted';
    return <label key={p}><input type="checkbox" checked={pending===p?!granted:granted}
      disabled={busy||pending!==null||(archived&&!granted)||(!part.live&&part.isAi&&!granted)} onChange={()=>toggle(p)}/>{names[p]}</label>;
  })}{part.isAi&&part.grants.export.state==='granted'&&!part.exportAllowed&&<p>{en?'Export is paused by a source permission.':'来源许可不足，当前暂停导出。'}</p>}
    <WriteMessage message={message}/></div>;
}

export function Manage({shrine,locale,actor,blocks}:{shrine:Shrine;locale:Locale;actor:string;blocks:Record<string,BlockOption[]>}) {
  const en=locale==='en';
  const [selected,setSelected]=useState<string[]>([]);
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const question=shrine.parts.find(part=>!part.isAi)!;
  const answers=shrine.parts.filter(part=>part.isAi);
  const archived=shrine.state==='withdrawn'||shrine.state==='moderated';
  const path='/'+locale+'/works/'+shrine.workId;
  const hasPublicContent=shrine.parts.some(part=>part.selected&&part.displayAllowed);
  const canPublish=(part:ShrinePart)=>part.isAi?part.live&&(part.independent||question.grants.display.state==='granted'):part.grants.display.state==='granted';
  function selectPublicPart(part:ShrinePart,checked:boolean) {
    setSelected(current=>{
      if(checked) return [...new Set([...current,part.versionId,...(part.isAi&&!part.independent?[question.versionId]:[])])];
      return current.filter(id=>id!==part.versionId&&(part.isAi||!answers.some(a=>a.versionId===id&&!a.independent)));
    });
  }
  async function publish() {
    const ids=shrine.parts.filter(p=>selected.includes(p.versionId)&&canPublish(p)).map(p=>p.versionId);
    if(!ids.length||archived) return;
    const result=await write('/use-objects/'+shrine.id+'/publications',{expectedRevision:shrine.revision,versionId:shrine.versionId,sentenceVersionIds:ids});
    if(result) window.location.assign(path);
  }
  return <>
    <header className={styles.heading}><div><h1>{titles[locale][question.mode]}</h1><p>{archived?(en?'Archived session':'已归档的会话'):
      hasPublicContent?(en?'Session with published selections':'神坛会话 · 已有公开片段'):(en?'Private shrine session':'神坛私有会话')}</p></div>
      <img className={styles.plate} src="/art/moon-plate.svg" width="410" height="200" alt=""/></header>
    <p>{en?'Each permission applies to this session. Withdrawing submission removes dependent answers from public view. Display and export have separate permissions.':
      '每项许可仅用于本次会话。撤回提交给 AI 的许可后，依赖这次提问的回答会停止公开展示。展示和导出可分别撤回。'}</p>
    <Line part={question} locale={locale}><Uses part={question} objectId={shrine.id} actor={actor} archived={archived} locale={locale}/></Line>
    {!archived&&<Generate question={question} objectId={shrine.id} actor={actor} locale={locale}/>}
    {!archived&&question.mode==='recipe'&&<details className={css.panel}><summary>{en?'Adjust kitchen conditions':'补齐或调整食谱条件'}</summary>
      <p>{en?'Save the updated conditions as a new private question and choose its permissions.':'修改后将保存为新的私有提问，可重新选择本次授权。'}</p>
      <Ask actor={actor} locale={locale} initial={question}/></details>}
    {answers.map(part=><Line key={part.versionId} part={part} locale={locale} originalId={question.versionId}>
      <Uses part={part} objectId={shrine.id} actor={actor} archived={archived} locale={locale}/></Line>)}
    {!archived&&<fieldset className={css.panel}><legend>{en?'Select what to publish':'选择公开内容'}</legend>
      <p>{en?'Selecting an AI answer authorizes its display. You can publish an independent recipe or sourced answer on its own.':'勾选 AI 回答即授权展示该版本。独立菜谱或有源回答可单独公开。'}</p>
      <div className={styles.uses}>{shrine.parts.map((p,i)=><label key={p.versionId}>
        <input type="checkbox" checked={selected.includes(p.versionId)} disabled={busy||!canPublish(p)}
          onChange={e=>selectPublicPart(p,e.target.checked)}/>
        {p.isAi?(en?'Publish this answer':'公开这条回答'):(en?'Publish my question':'公开我的提问')}{p.isAi&&answers.length>1?' · '+i:''}
      </label>)}</div>
      {answers.some(p=>!p.independent)&&<p>{en?'Selecting a reply or translation also selects its original question for display.':'勾选日常回应或黑话翻译时，会一并公开原提问以供对照。'}</p>}
      {answers.some(p=>!p.independent)&&question.grants.display.state!=='granted'&&<p>{en?'To publish an answer that draws on your wording, first grant site display for the question.':'公开依赖提问原话的回答前，请先允许站内展示提问。'}</p>}
      <button type="button" disabled={busy||!selected.length} onClick={publish}>{en?'Publish selection':'公开选中内容'}</button>
      <WriteMessage message={message}/></fieldset>}
    {!archived&&<TicketExport workId={shrine.workId} useObjectId={shrine.id} revision={shrine.revision} actor={actor}
      locale={locale} kind="shrine" isPublic={hasPublicContent} parts={shrine.parts.map((p,index)=>({
        versionId:p.versionId,enabled:p.exportAllowed,requires:p.isAi&&!p.independent?[question.versionId]:[],
        label:p.isAi?[(en?'AI-generated':'AI 生成'),titles[locale][p.mode],p.recipe?.name??index].join(' · '):(en?'Original question':'提问原文'),
        blocks:blocks[p.versionId],
      }))}/>}
    {shrine.state==='published'&&<section className={css.section}>
      {hasPublicContent?<a href={path}>{en?'Open public source page':'打开公开来源页'}</a>:
        <p>{en?'All selected lines are currently hidden from readers.':'当前选中的公开片段均已停止展示。'}</p>}
      <Withdraw id={shrine.workId} revision={shrine.workRevision} locale={locale}/></section>}
    <a href={'/'+locale+'/shrine'}>{en?'Back to my shrine':'返回我的神坛'}</a>
  </>;
}
