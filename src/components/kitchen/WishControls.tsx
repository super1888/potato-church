'use client';

import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import type {KitchenSource,KitchenWish} from '@/src/server/kitchen-read';
import {useCommunityWrite,WriteMessage,type Locale} from '../community/write';
import css from '../community/paper.module.css';

export function WishControls({source,wishes,actor,locale}:{source:KitchenSource;wishes:KitchenWish[];actor:string|null;locale:Locale}) {
  const en=locale==='en';
  const [dish,setDish]=useState('');
  const router=useRouter();
  const {write,busy,message}=useCommunityWrite(locale,actor??'',({code})=>code==='DISH_REQUIRED'?
    (en?'Name the dish you would like to see.':'请填写想看的菜名。'):undefined);
  const endpoint='/works/'+source.workId;
  async function vote(wishId?:string,event?:FormEvent) {
    event?.preventDefault();
    const saved=await write(endpoint+'/votes',wishId?{wishId}:{dish,sourceVersionId:source.versionId});
    if(saved) {setDish('');router.refresh();}
  }
  async function claim(wishId:string) {
    const result=await write(endpoint+'/claims',{wishId});
    if(result?.id) window.location.assign('/'+locale+'/kitchen?claim='+result.id);
  }
  return <section className={css.section} id={'wishes-'+source.versionId}>
    <h2>{en?'Show me the real dish':'不信除非端上来'}</h2>
    {source.isAi&&<p>{source.title} · {en?'AI recipe suggestion (untested)':'AI 条件荐菜（待实做）'}</p>}
    <p>{en?'Votes show which dishes readers want to see.':'票数表示读者想看哪道菜。'}</p>
    {wishes.length>0&&<ul className={css.referenceList}>{wishes.map(wish=><li key={wish.id} id={'wish-'+wish.id}>
      <h3>{wish.dish}</h3><p>{wish.votes} {en?'interested':'人想看'}</p>
      {wish.recipes.length>0&&<ul>{wish.recipes.map(recipe=><li key={recipe.workId}>
        <a href={'/'+locale+'/works/'+recipe.workId}>{recipe.title}</a> · {recipe.credit}
      </li>)}</ul>}
      {actor&&<div className={css.row}>
        <button type="button" disabled={busy||wish.voted} onClick={()=>vote(wish.id)}>{wish.voted?(en?'Voted':'已投意愿票'):(en?'Vote to see it':'投意愿票')}</button>
        {wish.fulfilled?<span>{en?'Finished dish submitted':'已交回成品'}</span>:wish.claimId?
          <a href={'/'+locale+'/kitchen?claim='+wish.claimId}>{en?'Submit finished dish':'交回成品'}</a>:
          <button type="button" disabled={busy||source.closed} onClick={()=>claim(wish.id)}>{en?'Claim this challenge':'领取题目'}</button>}
      </div>}
    </li>)}</ul>}
    {actor?<form className={css.row} onSubmit={e=>vote(undefined,e)}>
      <label className={css.field}>{en?'Which dish would you like to see?':'想看哪道菜'}<input value={dish} maxLength={160}
        onChange={e=>setDish(e.target.value)}/></label>
      <button type="submit" disabled={busy}>{en?'Cast an interest vote':'提交意愿票'}</button>
    </form>:<a href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+'/works/'+source.workId)}>{en?'Sign in to vote or cook':'登录后投票或领题'}</a>}
    <WriteMessage message={message}/>
  </section>;
}
