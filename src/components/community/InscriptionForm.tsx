'use client';
import {useEffect, useRef, useState} from 'react';
import {useRouter} from 'next/navigation';
import type {DuoPart} from '@/src/server/grant-reads';
import type {Locale} from './write';
import css from './paper.module.css';

type Ticket = {key:string; locale:Locale; ids:string[]; operationId?:string};
const labels = {
  zh: {
    title:'请土豆神题跋', description:'从两位作者各选至少一句。仅将所选原话、公开署名和题跋语言交给模型。',
    eligible:'双方都需为这张卡开启「提交给土豆神」。', line:'原句', language:'题跋语言', generate:'生成题跋',
    check:'核对本次请求', sending:'正在请土豆神题跋…', pending:'请求已受理，可核对进度。',
    reconciling:'上游回执待核对。本次额度仍预留，核对进度不会重复生成。',
    success:'题跋已收入本卡试排，可选择是否公开。', unknown:'连接中断，可核对同一请求。',
    limit:'今日个人免费次数已用完。', reset:'下次额度恢复', paused:'AI 题跋暂时停用，全站预算或模型配置暂不允许生成。',
    unavailable:'模型暂时无法生成题跋。', consent:'所选原句的授权已变更，请刷新核对。', human:'仍可调整授权、发布和阅读真人双人卡。',
    account:'账号已更换或需重新登录。', refused:'本次未收录题跋。请核对授权及所选原句后再试。',
  },
  en: {
    title:'Request a Potato God inscription', description:'Choose one or more lines from each author. Only the chosen lines, public bylines and inscription language go to the model.',
    eligible:'Both authors must allow AI submission on this card.', line:'Line', language:'Inscription language', generate:'Generate inscription',
    check:'Check this request', sending:'Requesting an inscription…', pending:'Request accepted. You can check its progress.',
    reconciling:'The provider receipt is being reconciled. The reservation stays in place. Checking it will not generate again.',
    success:'The inscription is in the private preview. You can now choose whether to publish it.', unknown:'Connection interrupted. Check the same request.',
    limit:'Your daily free generations are used up.', reset:'Next quota reset', paused:'AI inscriptions are paused by the site budget or model settings.',
    unavailable:'The model is temporarily unavailable.', consent:'Permission for a selected line changed. Reload to review it.', human:'You can still manage permissions, publish and read human-only cards.',
    account:'The account changed or you need to sign in again.', refused:'No inscription was added. Review the selected lines and permissions before trying again.',
  },
} as const;

function localTime(iso:string, locale:Locale) {
  return new Intl.DateTimeFormat(locale==='zh'?'zh-CN':'en', {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}).format(new Date(iso));
}

type Receipt = {id:string;isAi:boolean;text:string;locale:Locale};
type ResponseData = {state?:string;status?:number;result?:Receipt;code?:string;resetAt?:string;retryable?:boolean};
type Envelope = {operationId?:string;data?:ResponseData;error?:{code:string;resetAt?:string}};

async function readReceipt(id:string,signal:AbortSignal) {
  return fetch('/api/v1/operations/'+encodeURIComponent(id),{cache:'no-store',signal});
}

export function InscriptionForm({parts,objectId,actor,locale}:{parts:DuoPart[];objectId:string;actor:string;locale:Locale}) {
  const t=labels[locale];
  const router=useRouter();
  const storageKey='potato:inscription:'+actor+':'+objectId;
  const [selected,setSelected]=useState<string[]>([]);
  const [language,setLanguage]=useState(locale);
  const [ticket,setTicket]=useState<Ticket|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  const [reset,setReset]=useState('');
  const [lastId,setLastId]=useState('');
  const [previous,setPrevious]=useState<Receipt|null>(null);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>{
    const midnight=new Date();
    midnight.setUTCHours(24,0,0,0);
    setReset(localTime(midnight.toISOString(),locale));
    try {
      setLastId(sessionStorage.getItem(storageKey+':last')??'');
      const saved:Ticket=JSON.parse(sessionStorage.getItem(storageKey)??'null');
      if (saved?.key && Array.isArray(saved.ids) && ['zh','en'].includes(saved.locale)) {
        setTicket(saved);setLanguage(saved.locale);setSelected(saved.ids);setMessage(t.pending);
      }
    } catch { /* The in-memory ticket still supports retries when storage is unavailable. */ }
    return ()=>{active.current?.abort();};
  },[locale,storageKey,t.pending]);
  function remember(next:Ticket|null) {
    setTicket(next);
    try {
      if(next) sessionStorage.setItem(storageKey,JSON.stringify(next));
      else sessionStorage.removeItem(storageKey);
    } catch { /* In-memory fallback. */ }
  }
  const humans=parts.filter(part=>!part.isAi);
  const eligible=(p:DuoPart)=>p.sourceLive && p.grants.ai_submit.state==='granted';
  const selection=humans.filter(part=>selected.includes(part.versionId)&&eligible(part));
  const pair=selection.some(part=>part.mine)&&selection.some(part=>!part.mine);

  async function submit() {
    if(active.current||(!ticket&&!pair)) return;
    const controller=new AbortController();
    active.current=controller;setBusy(true);setPrevious(null);
    const next=ticket??{key:crypto.randomUUID(),locale:language,ids:selection.map(part=>part.versionId)};
    remember(next);setMessage(t.sending);
    try {
      let id=next.operationId;
      let response=id ? await readReceipt(id,controller.signal) : await fetch('/api/v1/ai-requests',{
        method:'POST',cache:'no-store',signal:controller.signal,headers:{
          'Content-Type':'application/json','Idempotency-Key':next.key,'X-Expected-Account':actor,
        },body:JSON.stringify({mode:'duo_inscription',locale:next.locale,useObjectId:objectId,sentenceVersionIds:next.ids}),
      });
      const deadline=Date.now()+18_000;
      for(;;) {
        const reply:Envelope=await response.json();
        const status=reply.data?.status??response.status;
        id=id??reply.operationId;
        if(status!==202) {
          if(status>=200&&status<300&&id) {
            remember(null);setSelected([]);setMessage(t.success);setLastId(id);
            try {sessionStorage.setItem(storageKey+':last',id);} catch { /* In-memory fallback. */ }
            router.refresh();
          } else {
            const code=reply.error?.code??reply.data?.code??'';
            const when=reply.error?.resetAt??reply.data?.resetAt;
            if(status===429&&when) setReset(localTime(when,locale));
            const reason=status===429?t.limit:['AI_SITE_LIMIT','AI_BUDGET_CLOSED','AI_BUDGET_CHANGED'].includes(code)?t.paused:
              status===401||code==='ACCOUNT_CHANGED'?t.account:status===403||status===409||status===410?t.consent:
              status===503?t.unavailable:t.refused;
            if(reply.operationId || (status>=400&&status<500) || ['succeeded','failed'].includes(reply.data?.state??'')) remember(null);
            setMessage(reason+' '+t.human);
          }
          break;
        }

        const recover=reply.data?.state==='pending'&&reply.data.retryable;
        remember({...next,operationId:recover?undefined:id});
        if(reply.data?.state==='reconciling') {setMessage(t.reconciling+' '+t.human);break;}
        setMessage(t.pending);
        // Poll the read-only receipt. Only an explicit retry can reclaim an undispatched, expired lease.
        if(!id||recover||Date.now()>=deadline) break;
        await new Promise(resolve=>setTimeout(resolve,600));
        response=await readReceipt(id,controller.signal);
      }
    } catch {if(!controller.signal.aborted) setMessage(t.unknown+' '+t.human);}
    finally {active.current=null;setBusy(false);}
  }

  async function showLast() {
    if(active.current||!lastId) return;
    const controller=new AbortController();
    active.current=controller;setBusy(true);setPrevious(null);
    try {
      const response=await readReceipt(lastId,controller.signal);
      const reply:Envelope=await response.json();
      if(response.ok&&reply.data?.result?.isAi) setPrevious(reply.data.result);
      else setMessage(response.status===503?t.unavailable:t.consent);
    } catch {if(!controller.signal.aborted) setMessage(t.unknown);}
    finally {active.current=null;setBusy(false);}
  }

  return <fieldset className={css.panel}><legend>{t.title}</legend>
    <p>{t.description}</p><p>{t.eligible}</p>
    {humans.map(part=><label key={part.versionId} className={css.check}><input type="checkbox"
      checked={selected.includes(part.versionId)} disabled={busy||!!ticket||!eligible(part)}
      onChange={e=>setSelected(e.target.checked?[...selected,part.versionId]:selected.filter(id=>id!==part.versionId))}/>
      <span>{t.line} {part.position}{part.credit?' · '+part.credit:''}</span></label>)}
    <label className={css.field}>{t.language}<select value={language} disabled={busy||!!ticket} onChange={e=>setLanguage(e.target.value as Locale)}>
      <option value="zh">中文</option><option value="en">English</option></select></label>
    <button type="button" disabled={busy||(!ticket&&!pair)} onClick={submit}>{ticket?t.check:t.generate}</button>
    {reset&&<p>{t.reset} · {reset}</p>}
    <p role="status">{message}</p>
    {lastId&&<button type="button" disabled={busy} onClick={showLast}>
      {locale==='zh'?'查看我上一次的题跋':'Read my last inscription'}</button>}
    {previous&&<section><h3>{locale==='zh'?'我上一次的题跋':'My last inscription'}</h3>
      <strong className={css.aiStamp}>{locale==='zh'?'AI 生成':'AI-generated'}</strong>
      <blockquote lang={previous.locale}>{previous.text}</blockquote></section>}
  </fieldset>;
}
