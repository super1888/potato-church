'use client';
import {useState,type FormEvent} from 'react';
import {useCommunityWrite,WriteMessage,type Locale} from './write';
import css from './paper.module.css';

type Receipt={id:string;disputeSkipped?:'quota';disputeResetAt?:string};
export function ReportWork({workId,wishId,locale,actor}:{workId:string;wishId?:string;locale:Locale;actor:string}) {
  const en=locale==='en';
  const [receipt,setReceipt]=useState<Receipt>();
  const {busy,message,write}=useCommunityWrite(locale,actor);
  async function report(e:FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const field=e.currentTarget.elements.namedItem('reason') as HTMLTextAreaElement;
    if(!field.value.trim()) {
      field.setCustomValidity(en?'Describe the reason for your report.':'请填写举报原因。');
      field.reportValidity();
      field.focus();
      field.setCustomValidity('');
      return;
    }
    const result=await write<Receipt>('/reports',{workId,...(wishId?{wishId}:{}),reason:field.value.trim()});
    if(result?.id) setReceipt(result);
  }
  return <details className={css.panel}><summary>{wishId?(en?'Report this challenge':'举报此意愿题'):(en?'Report this work':'举报此作品')}</summary>
    {receipt?<div role="status"><p>{en?'Report received':'举报已受理'} · {receipt.id}</p>
      {receipt.disputeSkipped==='quota'&&<p>{en?'The daily dispute limit prevented opening a contribution case.':'今日争议额度已用完，本次未开启账本复核。'}</p>}
    </div>:<form onSubmit={report} className={css.stack}>
      <label className={css.field}>{en?'Reason for report':'举报原因'}<textarea required name="reason" maxLength={1500}/></label>
      <div><button disabled={busy}>{en?'Send report':'提交举报'}</button></div></form>}
    <WriteMessage message={message}/>
  </details>;
}
