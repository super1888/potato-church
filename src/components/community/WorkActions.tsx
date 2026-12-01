'use client';
import {useId,useState,type FormEvent} from 'react';
import type {Work} from '@/src/server/works';
import {ReportWork} from './ReportWork';
import type {Community} from '@/src/server/community-read';
import {useCommunityWrite,WriteMessage,type Locale} from './write';
import css from './paper.module.css';

const labels={
  zh:{reply:'接一句',comment:'评论',challenge:'有据抬杠',repost:'加话转发',text:'我的话',reason:'与原句的具体关系',counter:'具体理由或反例',credit:'我的署名',language:'本句语言',consent:'我同意在本次作品中公开展示这句原话与署名。'},
  en:{reply:'Reply',comment:'Comment',challenge:'Challenge the claim',repost:'Repost with a line',text:'My line',reason:'How it relates to the source',counter:'Reason or counterexample',credit:'My credit',language:'Line language',consent:'I allow this line and credit to be displayed on this work.'},
};
type Kind='reply'|'comment'|'challenge'|'repost';
function validateText(form:HTMLFormElement,locale:Locale) {
  const fields=form.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('textarea[required],input[required]:not([type="checkbox"])');
  for(const field of fields) if(!field.value.trim()) {
    field.setCustomValidity(locale==='en'?'Write a line before continuing.':'请填写内容后继续。');
    field.reportValidity();
    field.focus();
    field.setCustomValidity('');
    return false;
  }
  return true;
}
function language(value:FormDataEntryValue|null):Locale { return value==='en'?'en':'zh'; }
function Language({locale,initial}:{locale:Locale;initial:Locale}) {
  return <label className={css.field}>{labels[locale].language}<select name="locale" defaultValue={initial}>
    <option value="zh">中文</option><option value="en">English</option></select></label>;
}
function Consent({locale}:{locale:Locale}) {
  return <label className={css.check}><input type="checkbox" name="displayConsent" required/>{labels[locale].consent}</label>;
}

function ReplyForm({work,locale,actor,closed}:{work:Work;locale:Locale;actor:string;closed:boolean}) {
  const en=locale==='en', t=labels[locale];
  const reasonErrorId=useId();
  const [invalidReason,setInvalidReason]=useState(false);
  const [kind,setKind]=useState<Kind>(closed?'comment':'reply');
  const {busy,message,write}=useCommunityWrite(locale,actor);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reasonField=event.currentTarget.elements.namedItem('reason');
    if(reasonField instanceof HTMLTextAreaElement && !reasonField.value.trim()) {
      setInvalidReason(true);
      reasonField.focus();
      return;
    }
    if(!validateText(event.currentTarget,locale)) return;
    const form=new FormData(event.currentTarget);
    const body={sourceVersionId:work.originalVersionId,locale:language(form.get('locale')),text:String(form.get('text')).trim(),
      credit:String(form.get('credit')).trim(),reason:String(form.get('reason')??'').trim(),displayConsent:form.has('displayConsent')};
    const result=await write('/works/'+work.id+(kind==='reply'?'/replies':'/reactions'),kind==='reply'?body:{kind,...body});
    if(result?.workId) window.location.assign('/'+locale+'/works/'+result.workId);
  }
  return <details className={css.panel}><summary>{en?'Add your own line':'接话、评论与转发'}</summary>
    {closed&&<p>{en?'The author has closed replies and reposts.':'作者已关闭继续接龙与加话转发。'}</p>}
    {work.versionId!==work.originalVersionId&&<p>{en?'Your reply will refer to the original line by ':'本次接话引用原文，记录人 '}{work.originalCredit} · <a href={'/'+locale+'/works/'+work.id+'?view=original'}>{en?'View original':'查看所接原句'}</a></p>}
    <form onSubmit={save} className={css.stack}>
      <label className={css.field}>{en?'How to respond':'互动方式'}<select name="kind" value={kind} onChange={e=>{setKind(e.target.value as Kind);setInvalidReason(false);}}>
        {(['reply','comment','challenge','repost'] as const).map(k=><option key={k} value={k} disabled={closed&&(k==='reply'||k==='repost')}>{t[k]}</option>)}
      </select></label>
      <label className={css.field}>{t.text}<textarea name="text" required maxLength={2000}/></label>
      {(kind==='challenge'||kind==='reply')&&<label className={css.field}>{kind==='challenge'?t.counter:t.reason}<textarea name="reason" required maxLength={4000}
        aria-invalid={invalidReason||undefined} aria-describedby={invalidReason?reasonErrorId:undefined}
        onChange={e=>{if(e.target.value.trim()) setInvalidReason(false);}} onInvalid={()=>setInvalidReason(true)}/></label>}
      {invalidReason&&<p id={reasonErrorId} role="alert">{en?'Add a specific connection, reason or counterexample.':'请补充具体关系、理由或反例。'}</p>}
      <label className={css.field}>{t.credit}<input name="credit" required maxLength={120}/></label>
      <Language locale={locale} initial={locale}/><Consent locale={locale}/>
      <div><button type="submit" disabled={busy} className={css.primary}>{en?'Publish my line':'发表我的话'}</button></div>
      <WriteMessage message={message}/>
    </form></details>;
}

function ReviseForm({work,locale,actor}:{work:Work;locale:Locale;actor:string}) {
  const en=locale==='en',t=labels[locale];
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const original=work.contentKind==='original';
  async function save(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if(!validateText(e.currentTarget,locale)) return;
    const form=new FormData(e.currentTarget);
    const value=(key:string)=>String(form.get(key)??'').trim();
    const body={expectedRevision:work.revision,locale:language(form.get('locale')),credit:value('credit'),reason:value('reason'),
      displayConsent:form.has('displayConsent'),...(original?{subject:value('subject'),conclusion:value('conclusion')}:{text:value('text')})};
    if(await write('/works/'+work.id+'/versions',body)) window.location.assign('/'+locale+'/works/'+work.id);
  }
  return <details className={css.panel}><summary>{en?'Revise my work':'为我的作品改版'}</summary>
    <p>{en?'A revision creates a new version. Choose display permission again. Existing cards keep their selected version.':'改写会生成新版本。请重新确认本次展示，已组的卡继续指向原先选定的句版。'}</p>
    <form onSubmit={save} className={css.stack}>
      {original?<><label className={css.field}>{en?'Subject':'对象'}<input name="subject" required maxLength={500} defaultValue={work.subject}/></label>
        <label className={css.field}>{en?'Conclusion':'结论'}<textarea name="conclusion" required maxLength={2000} defaultValue={work.conclusion}/></label></>:
        <label className={css.field}>{t.text}<textarea name="text" required maxLength={2000} defaultValue={work.conclusion}/></label>}
      <label className={css.field}>{original?(en?'Shared trait':'共同点'):t.reason}<textarea name="reason" required={original||['reply','challenge'].includes(work.contentKind)} maxLength={4000} defaultValue={work.reason}/></label>
      <label className={css.field}>{t.credit}<input name="credit" required maxLength={120} defaultValue={work.originalCredit}/></label>
      <Language locale={locale} initial={work.originalLocale}/><Consent locale={locale}/>
      <div><button disabled={busy}>{en?'Publish revised version':'发表新版本'}</button></div><WriteMessage message={message}/>
    </form></details>;
}

export function WorkActions({work,original,community,locale,actor}:{work:Work;original:Work|null;community:Community;locale:Locale;actor:string}) {
  const en=locale==='en';
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const [closed,setClosed]=useState(community.settings.chainClosed);
  const [muted,setMuted]=useState(community.settings.muteContact);
  const base='/works/'+work.id;
  return <section className={css.section}><h2>{en?'Respond to this work':'回应这件作品'}</h2>
    <button type="button" disabled={busy} onClick={async()=>{
      if(await write(base+'/reactions',{kind:'agree',sourceVersionId:work.originalVersionId})) window.location.reload();
    }}>{en?'Agree':'附议'} · {community.agreeCount}</button>
    <ReplyForm work={work} locale={locale} actor={actor} closed={community.settings.chainClosed}/>
    {original&&<><ReviseForm work={original} locale={locale} actor={actor}/>
      <details className={css.panel}><summary>{en?'Interaction settings':'作品互动设置'}</summary>
        <div className={css.stack}><label className={css.check}><input type="checkbox" checked={closed} onChange={e=>setClosed(e.target.checked)}/>{en?'Close further replies and reposts':'关闭继续接龙与加话转发'}</label>
          <label className={css.check}><input type="checkbox" checked={muted} onChange={e=>setMuted(e.target.checked)}/>{en?'Mute new interaction notices':'停止接收围攻式触达'}</label>
          <p>{en?'Existing replies stay readable. Reports and editorial notices remain available.':'既有接话仍可阅读。举报入口和编辑通知继续可用。'}</p>
          <div><button disabled={busy} onClick={async()=>{
            if(await write(base+'/interaction-settings',{expectedRevision:community.settings.revision,chainClosed:closed,muteContact:muted},'PATCH')) window.location.reload();
          }}>{en?'Save interaction settings':'保存互动设置'}</button></div></div>
      </details></>}
    <ReportWork workId={work.id} locale={locale} actor={actor}/>
    <WriteMessage message={message}/>
  </section>;
}
