'use client';
import {useState} from 'react';
import type {getDuo} from '@/src/server/grants';
import {ReportWork} from './ReportWork';
import {InscriptionForm} from './InscriptionForm';
import {Withdraw} from '../Withdraw';
import {TicketExport} from '../exports/TicketExport';
import {type Locale,useCommunityWrite,WriteMessage} from './write';
import css from './paper.module.css';

type Card = NonNullable<Awaited<ReturnType<typeof getDuo>>>;
type Part = Card['parts'][number];
export const purposes = ['display','export','ai_submit'] as const;
export type Purpose = typeof purposes[number];
export const purposeLabels = {
  zh:{display:'站内展示',export:'制卡导出',ai_submit:'提交给土豆神'},
  en:{display:'Site display',export:'Card export',ai_submit:'Submit to Potato God AI'},
} as const;
const archiveLabels = {
  zh: {withdrawn:'该双人卡已撤回。',moderated:'该双人卡已撤展下线。'},
  en: {withdrawn:'This duo card has been withdrawn.',moderated:'This duo card has been removed from display.'},
} as const;

export function archivedCardNotice(locale:Locale,state:Card['state']) {
  return state==='withdrawn'||state==='moderated' ? archiveLabels[locale][state] : null;
}

export function PermissionState({locale,granted}:{locale:Locale;granted:boolean}) {
  return <span className={css.status}>{locale==='zh'?(granted?'已许可':'未获许可'):(granted?'Granted':'Not granted')}</span>;
}

function SentencePermissions({locale,actor,objectId,part,withdrawOnly,canManage}:{locale:Locale;actor:string;objectId:string;part:Part;withdrawOnly:boolean;canManage:boolean}) {
  const en=locale==='en';
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const [choice,setChoice]=useState<Purpose|null>(null);
  async function confirm(purpose:Purpose) {
    const current=part.grants[purpose];
    if(withdrawOnly&&current.state!=='granted') return;
    const conditions:Record<string,string>=current.revision===null?{'If-None-Match':'*'}:{'If-Match':'"'+current.revision+'"'};
    const result=await write('/grants/'+part.versionId+'/'+objectId+'/'+purpose,{
      state:current.state==='granted'?'withdrawn':'granted',
    },'PUT',conditions);
    if(result) window.location.reload();
  }
  return <div className={css.permissions}>{purposes.filter(p=>!part.isAi||p!=='ai_submit').map(purpose=>{
    const grant=part.grants[purpose];
    const title=purposeLabels[locale][purpose];
    return <div key={purpose}>
      <div className={css.permission}>{canManage&&(!withdrawOnly||grant.state==='granted')?<label className={css.permissionControl}><input type="checkbox"
        checked={choice===purpose?grant.state!=='granted':grant.state==='granted'} disabled={busy}
        onChange={()=>setChoice(choice===purpose?null:purpose)}/>{title}</label>:<span>{title}</span>}
        <PermissionState locale={locale} granted={grant.state==='granted'}/></div>
      {part.dependencyPermits && purpose!=='ai_submit' && grant.state==='granted' && !part.dependencyPermits[purpose] &&
        <p>{en?'This use is paused until the source permissions allow it.':'原句授权未齐，此项用途已暂停。'}</p>}
      {choice===purpose&&<div className={css.panel}><p>{grant.state==='granted'?
        (part.isAi?(en?'Withdraw this use of the official inscription?':'撤回官方题跋的此项许可？'):(en?'Withdraw this use of your line on this card?':'撤回这张卡上本句的此项授权？')):
        (part.isAi?(en?'Authorize this use of the official inscription on this card?':'允许这张卡按此用途使用官方题跋？'):(en?'Allow this use of your line on this card?':'允许这张卡按此用途使用本句？'))}</p>
        <div className={css.row}><button type="button" disabled={busy} onClick={()=>confirm(purpose)}>{en?'Confirm':'确认变更'}</button>
          <button type="button" disabled={busy} onClick={()=>setChoice(null)}>{en?'Cancel':'取消'}</button></div></div>}
    </div>;
  })}<WriteMessage message={message}/></div>;
}

export function Duo({card,locale,actor,preview}:{card:Card;locale:Locale;actor:string|null;preview:boolean}) {
  const en=locale==='en';
  const {busy,message,write}=useCommunityWrite(locale,actor??'');
  const [selected,setSelected]=useState<string[]>([]);
  const source='/'+locale+'/works/'+card.cardWorkId;
  const previewPath='/'+locale+'/duos/'+card.id;
  const archiveNotice=archivedCardNotice(locale,card.state);
  const humanSelection=card.parts.filter(part=>!part.isAi&&part.visibility==='visible'&&selected.includes(part.versionId));
  const selectedHumanIds=humanSelection.map(part=>part.versionId);
  const canPublishPart=(part:Part)=>part.isAi
    ? part.sourceLive && part.inputVersionIds.every(id=>selectedHumanIds.includes(id))
    : part.visibility==='visible';
  const selectedParts=card.parts.filter(part=>selected.includes(part.versionId)&&canPublishPart(part));
  const bothAuthorsSelected=humanSelection.some(part=>part.mine)&&humanSelection.some(part=>!part.mine);
  async function publish() {
    if(archiveNotice||!bothAuthorsSelected) return;
    const result=await write('/use-objects/'+card.id+'/publications',{
      expectedRevision:card.revision,versionId:card.versionId,sentenceVersionIds:selectedParts.map(part=>part.versionId),
    });
    if(result) window.location.assign(source);
  }
  return <section>
    <header className={css.duoHeader}><div>
      <span className={css.status}>{en?'Fictional theory / verdict':'虚构歪理 / 判词'}</span>
      <h1>{en?'Two voices, one card':'双人合璧接话卡'}</h1>
      <p>{archiveNotice??(card.published?(preview?(en?'Private preview · a public edition exists':'私有试排 · 已有公开版本'):(en?'Published card':'已公开')):(en?'Private preview for the two authors':'两位作者的私有预览'))}</p>
      {archiveNotice&&<p>{en?'You can still withdraw your remaining permissions here.':'你仍可在此撤回自己的授权。'}</p>}
    </div><img width="170" height="110" src="/art/dumpling-plate.svg" alt=""/></header>
    <div className={css.grid}>{card.parts.map(part=><section key={part.versionId} className={css.card+' '+css.duoSheet}>
      <h2>{part.isAi?(en?'Potato God inscription':'土豆神题跋'):part.position===1?(en?'Original line':'出题原句'):(en?'Reply':'接话原句')}</h2>
      {part.isAi&&<strong className={css.aiStamp}>{en?'AI-generated':'AI 生成'}</strong>}
      {part.text!==null&&<><blockquote lang={part.locale}>{part.text}</blockquote>
        <p>{part.isAi?(en?'Official AI role':'官方 AI 角色'):(en?'Recorded by':'记录人')} · <span lang={part.isAi?'zh':part.locale}>{part.credit}</span></p></>}
      {part.visibility==='pending'&&<p>{en?'Waiting for display permission on this card':'待授本卡展示许可'}</p>}
      {part.visibility==='withdrawn'&&!archiveNotice&&<p>{en?'Source withdrawn':'来源已撤回'}</p>}
      {!part.isAi&&<div className={css.row}><a href={'/'+locale+'/works/'+part.workId+'?version='+part.versionId}>{en?'Read source version':'查看来源版本'}</a>
        {part.sourceRevised&&<a href={'/'+locale+'/works/'+part.workId}>{en?'Source revised · read current version':'来源已更正 · 阅读当前版本'}</a>}</div>}
      <footer><SentencePermissions locale={locale} actor={actor??''} objectId={card.id} part={part} canManage={part.mine||(part.isAi&&actor===card.ownerId)} withdrawOnly={!!archiveNotice}/></footer>
    </section>)}</div>
    {preview&&actor&&!archiveNotice&&<InscriptionForm parts={card.parts} objectId={card.id} actor={actor} locale={locale}/>}
    <section className={css.section}><h2>{en?'Permissions for this card':'整卡用途许可'}</h2>
      <div className={css.permissions}>{purposes.map(p=><div key={p} className={css.permission}>
        {purposeLabels[locale][p]}<PermissionState locale={locale} granted={card.permissions[p]}/></div>)}</div>
      {preview&&card.state==='private'&&<p>{en?'Share this sign-in link with the other author to collect their permissions.':'将登录授权链接发给另一位作者，由对方确认本人的授权。'}{' '}
        <a href={'/'+locale+'/login?returnTo='+encodeURIComponent(previewPath)}>{en?'Sign-in link for the other author':'另一位作者的登录授权入口'}</a></p>}
      {preview&&!archiveNotice&&actor===card.ownerId&&<fieldset className={css.panel}><legend>{en?'Select lines to publish':'选择本次公开的语句'}</legend>
        <p>{en?'Choose connected lines, including at least one from each author.':'请从两位作者各选至少一句，并保留所选语句之间的接话关系。'}</p>
        {card.parts.some(p=>p.isAi)&&<p>{en?'Include an inscription to authorize its display. Select all of its source lines first.':'勾选题跋即授权本卡展示。请先选齐题跋引用的真人原句。'}</p>}
        {card.parts.map((part,index)=><label className={css.check} key={part.versionId}><input type="checkbox"
          disabled={!canPublishPart(part)||busy} checked={canPublishPart(part)&&selected.includes(part.versionId)}
          onChange={e=>setSelected(e.target.checked?[...selected,part.versionId]:selected.filter(id=>id!==part.versionId))}/>
          <span>{part.isAi?(en?'AI inscription':'AI 题跋'):(en?'Line':'语句')} {index+1}{part.credit?' · '+part.credit:''}</span></label>)}
        <button type="button" className={css.primary} disabled={busy||!bothAuthorsSelected} onClick={publish}>{en?'Publish selected lines':'公开选中语句'}</button></fieldset>}
      {preview&&actor&&!archiveNotice&&<TicketExport workId={card.cardWorkId} useObjectId={card.id} revision={card.revision}
        actor={actor} locale={locale} kind="duo" isPublic={card.published} parts={card.parts.map(part=>({
          versionId:part.versionId,enabled:part.sourceLive&&part.grants.export.state==='granted'&&(!part.isAi||!!part.dependencyPermits?.export),
          label:[part.isAi?(en?'AI inscription':'AI 题跋'):(en?'Line':'原句'),part.position,part.credit].filter(Boolean).join(' · '),
          requires:part.inputVersionIds,speaker:part.isAi?undefined:part.mine?'mine':'other',
        }))}/>}
      {preview&&card.published&&<a href={source}>{en?'Open public card':'打开公开来源页'}</a>}
      {!preview&&card.parts.some(p=>p.mine)&&<a href={previewPath}>{en?'Manage this card':'管理这张卡'}</a>}
      {card.published&&actor===card.ownerId&&<div className={css.ticket}>
        <Withdraw id={card.cardWorkId} revision={card.workRevision} locale={locale}/></div>}
      <WriteMessage message={message}/>
      {!preview&&card.published&&(actor?<ReportWork workId={card.cardWorkId} locale={locale} actor={actor}/>:
        <a href={'/'+locale+'/login?returnTo='+encodeURIComponent(source)}>{en?'Sign in to report this card':'登录后举报此卡'}</a>)}
    </section>
  </section>;
}
