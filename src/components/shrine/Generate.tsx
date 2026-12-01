'use client';
import {useEffect,useRef,useState} from 'react';
import {useRouter} from 'next/navigation';
import type {ShrinePart} from '@/src/server/shrine';
import type {Locale} from '../community/write';
import {fieldLabels,languageName} from './labels';
import css from '../community/paper.module.css';

type Ticket={key:string;locale:Locale;operationId?:string;reconciling?:boolean};
type ErrorDetails={code?:string;resetAt?:string;missingFields?:(keyof typeof fieldLabels.zh)[]};
type Envelope={operationId?:string;error?:ErrorDetails;data?:ErrorDetails&{state?:string;status?:number;retryable?:boolean}};
function errorMessage(locale:Locale,status:number,details:ErrorDetails) {
  const en=locale==='en';
  if(details.code==='AI_RECIPE_MISSING_FIELDS') {
    const missing=details.missingFields?.map(key=>fieldLabels[locale][key]).join(en?', ':'、')??'';
    return en?'Please complete the kitchen conditions. '+missing:'请补齐食谱条件。'+missing;
  }
  if(details.code==='AI_RECIPE_UNAVAILABLE') return en?'No suitable recipe is available with these ingredients, equipment and time. Try another combination.':'按这些食材、设备和时间，暂无可安全完成的做法。可调整条件后再提问。';
  if(details.code==='AI_RECIPE_NO_HEAT') return en?'There is no heat source available to cook the raw potatoes through. Add cooking equipment to find a suitable recipe.':'现有设备无法加热，生土豆不能煮熟。可补充能加热的锅具或烤箱，再查找做法。';
  if(details.code==='AI_SOURCE_UNAVAILABLE') return en?'No verified authoritative source supports an answer to this question yet.':'暂无可核实的权威出处支持此问题的结论。';
  if(status===429) {
    const reset=details.resetAt?new Date(details.resetAt):null;
    const when=reset && Number.isFinite(reset.getTime()) ? new Intl.DateTimeFormat(en?'en':'zh-CN',
      {month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short'}).format(reset):'00:00 UTC';
    return en?'Daily free quota reached. Next reset · '+when:'今日免费次数已用完。下次额度恢复 · '+when;
  }
  if(status===503) return en?'AI generation is paused. Your saved questions and permission settings remain available.':'AI 生成暂时停用。仍可查看已保存的问答、管理授权。';
  if(status===401) return en?'Please sign in again.':'请重新登录后再试。';
  if(status===409||status===403||status===410) return en?'Permissions or the question changed. Reload to review this record.':'授权或提问状态已变更，请刷新核对档案。';
  if(details.code==='AI_INPUT_PRIVATE') return en?'The input appears to contain personal details. Remove them in a new question.':'提问可能含有私人信息，请去除后另开提问。';
  return en?'This request could not produce a usable answer. Review the question and conditions.':'本次未得到可用的回答，请核对提问及条件。';
}
function receipt(id:string,signal:AbortSignal) {
  return fetch('/api/v1/operations/'+encodeURIComponent(id),{cache:'no-store',signal});
}

export function Generate({question,locale,actor,objectId}:{question:ShrinePart;locale:Locale;actor:string;objectId:string}) {
  const en=locale==='en';
  const router=useRouter();
  const storage='potato:shrine:'+actor+':'+objectId;
  const translation=question.mode==='translation';
  const [language,setLanguage]=useState<Locale>(translation?(question.locale==='zh'?'en':'zh'):locale);
  const [ticket,setTicket]=useState<Ticket|null>(null);
  const [saved,setSaved]=useState<string[]>([]);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>{
    try {
      const entry:Ticket|null=JSON.parse(sessionStorage.getItem(storage)??'null');
      if(entry?.key&&['en','zh'].includes(entry.locale)) {setTicket(entry);setLanguage(entry.locale);}
      const previous:unknown=JSON.parse(sessionStorage.getItem(storage+':receipts')??'[]');
      if(Array.isArray(previous)) setSaved(previous.filter((v):v is string=>typeof v==='string'));
    } catch { /* Keep the request ticket in this view when storage is disabled. */ }
    return ()=>active.current?.abort();
  },[storage]);
  function remember(next:Ticket|null) {
    setTicket(next);
    try {
      if(next) sessionStorage.setItem(storage,JSON.stringify(next));
      else sessionStorage.removeItem(storage);
    } catch { /* The in-memory ticket remains usable. */ }
  }
  function keepReceipt() {
    if(!ticket?.operationId) return;
    const ids=Array.from(new Set([...saved,ticket.operationId]));
    setSaved(ids);
    try {sessionStorage.setItem(storage+':receipts',JSON.stringify(ids));} catch { /* In-memory fallback. */ }
    remember(null);
    setMessage(en?'Previous receipt saved. A new generation uses another available slot.':'已保留原回执，再次生成将使用新的可用额度。');
  }
  async function generate(archivedId?:string) {
    if(active.current) return;
    const controller=new AbortController();
    active.current=controller;setBusy(true);
    const next=ticket??{key:crypto.randomUUID(),locale:language};
    if(!archivedId) remember(next);
    setMessage(en?'Checking your request…':'正核对生成请求…');
    try {
      let id=archivedId??next.operationId;
      let response=id?await receipt(id,controller.signal):await fetch('/api/v1/ai-requests',{
        method:'POST',cache:'no-store',signal:controller.signal,
        headers:{'Content-Type':'application/json','Idempotency-Key':next.key,'X-Expected-Account':actor},
        body:JSON.stringify({mode:question.mode,locale:next.locale,useObjectId:objectId,sentenceVersionIds:[question.versionId]}),
      });
      const deadline=Date.now()+18_000;
      for(;;) {
        const reply:Envelope=await response.json();
        const status=reply.data?.status??response.status;
        id??=reply.operationId;
        if(status!==202) {
          if(status>=200&&status<300) {
            if(!archivedId) remember(null);
            setMessage(en?'The answer is in your private record.':'回答已收入私有档案。');
            router.refresh();
          } else {
            // Preserve a ticket on transport/server failure without a durable response.
            if(!archivedId && (reply.operationId||reply.data?.state==='failed'||(status>=400&&status<500))) remember(null);
            setMessage(errorMessage(locale,status,reply.error??reply.data??{}));
          }
          return;
        }
        const unknown=reply.data?.state==='reconciling';
        const canRecover=reply.data?.state==='pending'&&reply.data.retryable;
        if(!archivedId) remember({...next,operationId:canRecover?undefined:id,reconciling:unknown});
        setMessage(unknown?(en?'Awaiting provider reconciliation. The original quota stays reserved.':'上游回执待对账，本次额度仍预留。'):
          (en?'Request accepted. Preparing your answer…':'已受理，正在生成回答…'));
        if(!id||unknown||canRecover||archivedId||Date.now()>=deadline) return;
        await new Promise(resolve=>setTimeout(resolve,600));
        response=await receipt(id,controller.signal);
      }
    } catch {if(!controller.signal.aborted) setMessage(en?'Connection interrupted. Check the same request.':'连接中断，可继续核对同一次请求。');}
    finally {active.current=null;setBusy(false);}
  }
  return <section className={css.section}><h2>{en?'Ask Potato God':'请土豆神作答'}</h2>
    {translation?<p>{en?'Original language':'原语'} · {languageName(question.locale,locale)}　{en?'Translation':'译文'} · {languageName(language,locale)}</p>:
      <label className={css.field}>{en?'Answer language':'回答语言'}<select disabled={busy||!!ticket} value={language} onChange={e=>setLanguage(e.target.value as Locale)}>
        <option value="zh">中文</option><option value="en">English</option></select></label>}
    <div className={css.row}><button className={css.primary} type="button"
      disabled={busy||(!ticket&&question.grants.ai_submit.state!=='granted')} onClick={()=>generate()}>
      {ticket?(en?'Check this request':'核对本次请求'):(en?'Generate answer':'生成回答')}</button>
      {ticket?.reconciling&&<button type="button" disabled={busy} onClick={keepReceipt}>
        {en?'Keep receipt and start a new request':'保留待对账回执并发起新请求'}</button>}
    </div><p role="status">{message}</p>
    {saved.map(id=><p key={id}><button type="button" disabled={busy} onClick={()=>generate(id)}>
      {en?'Check saved receipt':'查询已保留回执'} · {id.slice(0,8)}</button></p>)}
  </section>;
}
