'use client';

import {useState,type FormEvent} from 'react';
import {useCommunityWrite,WriteMessage,type Locale} from '../community/write';
import type {FactSource} from '@/src/server/local-facts';
import type {Work} from '@/src/server/works';
import css from '../community/paper.module.css';

const emptySource:FactSource={title:'',publisher:'',url:'',locator:''};

export function FactForm({actor,locale,editing,origin}:{actor:string;locale:Locale;editing?:Work;origin?:{workId:string;versionId:string}}) {
  const en=locale==='en';
  const [sources,setSources]=useState(editing?.fact?.sources??[emptySource]);
  const [submitted,setSubmitted]=useState(false);
  const {write,busy,message}=useCommunityWrite(locale,actor,({code})=>{
    if(code==='FACT_SOURCE_REQUIRED') return en?'Provide the authority, title, HTTPS page and the location of the claim in the source.' :
      '请填写出处机构、标题、HTTPS 地址及支持这项主张的位置。';
  });
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    const endpoint=editing?'/works/'+editing.id+'/versions':'/works';
    const result=await write(endpoint,{kind:'sourced_fact',locale,credit:form.get('credit'),displayConsent:form.get('consent')==='on',
      fact:{title:form.get('title'),claim:form.get('claim'),sources},
      ...(editing?{expectedRevision:editing.revision}:{}),
      ...(origin?{correction:{...origin,reason:form.get('reason')}}:{})});
    if(result) setSubmitted(true);
  }
  if(submitted) return <p role="status">{en?'Submitted for source review. Read the status in':'已提交出处核验，可在'}
    {' '}<a href={'/'+locale+'/passport/'+actor}>{en?'your passport.':'我的豆籍'}</a>{en?'':'查看状态。'}</p>;
  return <form onSubmit={submit} className={css.stack}>
    <label className={css.field}>{en?'Title':'条目标题'}<input name="title" defaultValue={editing?.fact?.title} required maxLength={200}/></label>
    <label className={css.field}>{en?'Credit':'署名'}<input name="credit" defaultValue={editing?.credit} required maxLength={120}/></label>
    <label className={css.field}>{en?'Claim supported by your sources':'有出处支持的主张'}<textarea name="claim"
      defaultValue={editing?.fact?.claim} required maxLength={4000}/></label>
    {origin&&<label className={css.field}>{en?'What does this add or correct?':'说明补充或更正之处'}
      <textarea name="reason" required maxLength={1500}/></label>}
    {sources.map((source,i)=><fieldset className={css.panel} key={i}><legend>{en?'Source':'出处'} {i+1}</legend>
      {([
        ['title',en?'Source title':'出处标题',200],['publisher',en?'Issuing authority':'发布机构',120],
        ['url',en?'HTTPS source address':'HTTPS 出处地址',2048],['locator',en?'Section or reference number':'章节或文号',300],
      ] as const).map(([field,label,max])=><label className={css.field} key={field}>{label}
        <input value={source[field]} type={field==='url'?'url':'text'} required maxLength={max}
          onChange={event=>setSources(sources.map((row,n)=>n===i?{...row,[field]:event.target.value}:row))}/></label>)}
      {sources.length>1&&<button type="button" onClick={()=>setSources(sources.filter((_,index)=>index!==i))}>{en?'Remove this source':'移除此条出处'}</button>}
    </fieldset>)}
    {sources.length<5&&<div><button type="button" onClick={()=>setSources([...sources,emptySource])}>{en?'Add a source':'添加出处'}</button></div>}
    <label className={css.check}><input type="checkbox" name="consent" required/>{en?'Allow publication of this edition and my credit after source review.':
      '同意通过出处核验后公开这一版和署名。'}</label>
    <div><button type="submit" disabled={busy}>{en?'Submit for review':'提交核验'}</button></div>
    <WriteMessage message={message}/>
  </form>;
}
