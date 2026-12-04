'use client';

import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import {useCommunityWrite,WriteMessage,type Locale} from '../community/write';
import css from '../community/paper.module.css';

function describe(en:boolean,code?:string) {
  switch(code) {
    case 'FACT_SOURCES_UNVERIFIED': return en?'Confirm the evidence supports this claim before approving.':'通过前请确认权威出处支持这项主张。';
    case 'RANK_DISPUTED': return en?'An independent review is pending for this contribution.':'这项贡献正在独立复核，新增奖励已暂挂。';
    case 'FEATURE_WITHDRAWN': return en?'The editorial takedown still applies to this feature evidence.':'此条精选依据仍受撤展裁决约束。';
    case 'WORK_NOT_PUBLIC': return en?'This source is no longer available for a feature.':'来源已停止公开，无法通过精选。';
    case 'SELF_EVIDENCE': return en?'A self-authored addition can be reviewed for base points.':'本人增补可单独核定基础分。';
    case 'REVIEW_FORBIDDEN': return en?'This case requires an eligible reviewer without a conflict.':'请由有权且无利益关联的复核人处理。';
    case 'EVIDENCE_INCOMPLETE': return en?'The evidence is incomplete. Check the cited version and its content.':'证据不完整，请核对所引版号及内容。';
  }
}

export function AppealForm({actor,locale,id,ledger}:{actor:string;locale:Locale;id:string;ledger:'base'|'representative'|'evidence'}) {
  const en=locale==='en',router=useRouter();
  const {write,busy,message}=useCommunityWrite(locale,actor);
  const [saved,setSaved]=useState('');
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const result=await write('/contributions/'+id+'/appeals',{ledger,reason:new FormData(event.currentTarget).get('reason')});
    if(result?.id) {setSaved(result.id);router.refresh();}
  }
  return <details className={css.panel}><summary>{en?'Appeal this decision':'申诉此项'}</summary>
    {saved?<p role="status">{en?'Appeal received':'申诉已受理'} · {saved}</p>:<form className={css.stack} onSubmit={submit}>
      <label className={css.field}>{en?'Reason for appeal':'申诉理由'}<textarea name="reason" required maxLength={1500}/></label>
      <div><button disabled={busy}>{en?'Send appeal':'提交申诉'}</button></div>
      <WriteMessage message={message}/>
    </form>}
  </details>;
}

export function RegisterForm({actor,locale,versionId,kind}:{actor:string;locale:Locale;versionId?:string;kind?:string}) {
  const en=locale==='en',router=useRouter();
  const [registered,setRegistered]=useState(false);
  const {write,busy,message}=useCommunityWrite(locale,actor,({code})=>describe(en,code));
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const reference=form.get('reference');
    const data=await write('/rank-evidence',{kind:form.get('kind'),versionId:versionId??form.get('version'),
      ...(reference?{referenceId:reference}:{}),reason:form.get('reason')});
    if(data) {setRegistered(true);router.refresh();}
  }
  const choices=[
    ['base',en?'Base contribution':'基础贡献'],['featured',en?'Feature this work':'值得精选'],
    ['remake',en?'Qualifying remake':'有效复做'],['sourced_addition',en?'Sourced addition':'有源增补'],
  ];
  return <details className={css.panel}><summary>{en?'Register evidence':'登记贡献证据'}</summary>
    {registered?<p role="status">{en?'Evidence registered. Check the review queue.':'证据已登记，请查看核定队列。'}</p>:
      <form onSubmit={submit} className={css.stack}>
        {!versionId&&<label className={css.field}>{en?'Version ID':'版号'}<input name="version" required/></label>}
        <label className={css.field}>{en?'Evidence type':'证据类型'}<select name="kind" defaultValue={kind??'base'}>
          {choices.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
        {!versionId&&<label className={css.field}>{en?'Reference ID, if needed':'引用边 ID（多条时填写）'}<input name="reference"/></label>}
        <label className={css.field}>{en?'Reason for registration':'登记理由'}<textarea name="reason" maxLength={1500} required/></label>
        <div><button disabled={busy}>{en?'Send evidence':'提交证据'}</button></div>
      </form>}
    <WriteMessage message={message}/>
  </details>;
}

export function DecisionForm({actor,locale,id,qualification,report,target,hasSources}:{actor:string;locale:Locale;id:string;
  qualification:boolean;report:boolean;target:string;hasSources:boolean}) {
  const en=locale==='en',router=useRouter();
  const [verdict,setVerdict]=useState(qualification?'approved':'dismissed');
  const [decision,setDecision]=useState('');
  const {write,busy,message}=useCommunityWrite(locale,actor,({code})=>describe(en,code));
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const result=await write<{id:string;relatedClosed?:number}>('/reviews/'+id+'/decisions',{verdict,reason:form.get('reason'),
      ...(verdict==='merged'?{mergeTargetId:form.get('target')}:{ }),
      ...(hasSources?{sourcesVerified:form.get('verified')==='on'}:{}),
      ...(form.get('relatedReports')==='on'?{closeRelatedReports:true}:{})});
    if(result) {
      setDecision(result.relatedClosed===undefined?(en?'Decision saved.':'裁决已提交。'):
        (en?`Decision saved. Related reports closed: ${result.relatedClosed}.`:`裁决已提交，一并结清 ${result.relatedClosed} 条举报。`));
      router.refresh();
    }
  }
  return <form onSubmit={submit} className={css.stack}>
    <label className={css.field}>{en?'Decision':'裁决结果'}<select value={verdict} onChange={event=>setVerdict(event.target.value)}>
      {qualification&&<option value="approved">{en?'Approve contribution':'核定计入'}</option>}
      <option value="dismissed">{en?'Dismiss':'驳回'}</option>
      {!qualification&&<>
        <option value="suspended">{en?'Keep pending':'保持暂挂'}</option>
        <option value="revoked">{en?'Revoke':'撤销'}</option>
        {target!=='representative'&&<option value="restored">{en?'Restore':'恢复'}</option>}
        {target==='base'&&<option value="merged">{en?'Merge duplicate':'合并重复增量'}</option>}
      </>}</select></label>
    {verdict==='merged'&&<label className={css.field}>{en?'Canonical version or contribution ID':'归并到规范版号或增量 ID'}<input name="target" required/></label>}
    {hasSources&&verdict==='approved'&&<label className={css.check}><input type="checkbox" name="verified" required/>
      {en?'I verified that the cited authority supports this claim.':'已核对权威出处支持这项主张。'}</label>}
    {report&&verdict!=='suspended'&&<label className={css.check}><input type="checkbox" name="relatedReports"/>
      {en?'Also close other reports on this item that I am allowed to decide.':'一并结清我有权裁决的该项其他举报。'}</label>}
    <label className={css.field}>{en?'Reason for decision':'裁决理由'}<textarea name="reason" required maxLength={1500}/></label>
    <div><button disabled={busy}>{en?'Save decision':'提交裁决'}</button></div>
    <WriteMessage message={decision||message}/>
  </form>;
}
