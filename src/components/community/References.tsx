'use client';
import {useState,type FormEvent} from 'react';
import type {Community,ReferenceItem} from '@/src/server/community-read';
import {useCommunityWrite,WriteMessage,type Locale} from './write';
import css from './paper.module.css';

const relation={
  zh:{reply:'接话',comment:'评论',challenge:'有据抬杠',repost:'加话转发'},
  en:{reply:'Reply',comment:'Comment',challenge:'Counterexample',repost:'Repost'},
};
function PairSelection({items,locale,actor}:{items:ReferenceItem[];locale:Locale;actor:string}) {
  const en=locale==='en';
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const [chosen,setChosen]=useState<string[]>(items.length===1?[items[0].versionId]:[]);
  const related=items.filter(item=>chosen.includes(item.versionId));
  async function create(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!related.length) return;
    const first=related[0];
    const sentences=first.direction==='source'?[first.versionId,first.localVersionId]:[first.localVersionId,...chosen];
    const result=await write('/use-objects',{kind:'duo',sentenceVersionIds:sentences});
    if(result?.useObjectId) window.location.assign('/'+locale+'/duos/'+result.useObjectId);
  }
  return <form onSubmit={create} className={css.panel}>
    {items.length===1&&<p>{en?'Pair with':'合璧对句'} · <span lang={items[0].locale??undefined}>{items[0].text}（{items[0].credit}）</span></p>}
    {items.length>1&&<fieldset><legend>{en?'Choose lines for this pair':'选择本次合璧的接话'}</legend>
      {items.map(item=><label className={css.check} key={item.id}><input type="checkbox" checked={chosen.includes(item.versionId)}
        onChange={e=>setChosen(e.target.checked?[...chosen,item.versionId]:chosen.filter(id=>id!==item.versionId))}/>
        <span lang={item.locale??undefined}>{item.text} · {item.credit}</span></label>)}</fieldset>}
    <button disabled={busy||chosen.length===0}>{en?'Arrange duo card':'试排双人卡'}</button>
    <WriteMessage message={message}/>
  </form>;
}
export function References({community,locale,actor,workId,workOwner,versionId,path}:{community:Community;locale:Locale;actor:string|null;workId:string;workOwner:string|null;versionId?:string;path:string}) {
  const en=locale==='en';
  const groups=new Map<string,ReferenceItem[]>();
  for(const item of community.items) {
    if(!actor||item.state!=='available'||item.localState!=='available'||
      (actor!==workOwner&&actor!==item.speakerId)||workOwner===item.speakerId) continue;
    const key=item.direction==='source'?item.id:item.localVersionId+':'+item.speakerId;
    groups.set(key,[...groups.get(key)??[],item]);
  }
  const nextParams=new URLSearchParams(path.split('?')[1]);
  if(community.nextCursor) nextParams.set('cursor',community.nextCursor);
  return <section className={css.section}><h2>{en?'Sources and responses':'所接原话与回应'}</h2>
    {!community.items.length&&<p>{en?'No responses recorded yet.':'还没有人接这句话。'}</p>}
    <ul className={css.referenceList}>{community.items.map(item=><li key={item.id}>
      <span className={css.status}>{item.direction==='source'?(en?'Source':'所接原话'):(en?'Response':'回应')} · {relation[locale][item.kind]}</span>
      {item.state==='available'?<><blockquote lang={item.locale??undefined}>{item.text}</blockquote>
        <span>{en?'Recorded by':'记录人'} · <span lang={item.locale??undefined}>{item.credit}</span></span></>:
        <p>{en?'Source withdrawn':'来源已撤回'}</p>}
      {item.direction==='response'&&item.localState==='withdrawn'&&
        <p>{en?'Source withdrawn for the line this reply cited':'所接原句 · 来源已撤回'}</p>}
      {item.detail&&<p>{en?'Connection':'具体关系'} · {item.detail}</p>}
      <div className={css.row}><a href={'/'+locale+'/works/'+item.workId+'?version='+item.versionId}>{en?'Read referenced version':'查看所引版本'}</a>
        {item.state==='available'&&<a href={'/'+locale+'/works/'+item.workId}>
          {item.direction==='source'&&item.sourceRevised?(en?'Source revised · read current version':'来源已更正 · 阅读当前版本'):(en?'Open work':'打开作品')}</a>}
        {item.direction==='response'&&item.sourceRevised&&versionId&&versionId!==item.localVersionId&&<a href={'/'+locale+'/works/'+workId+'?version='+item.localVersionId}>{en?'Source has been revised · view cited line':'来源已更正 · 查看所引原句'}</a>}
      </div>
    </li>)}</ul>
    {community.nextCursor&&<a href={'/'+locale+'/works/'+workId+'?'+nextParams}>{en?'More references':'更多引用'}</a>}
    {[...groups.entries()].map(([key,items])=><PairSelection key={key} items={items} locale={locale} actor={actor!}/>)}
  </section>;
}
