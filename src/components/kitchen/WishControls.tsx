'use client';

import {useRouter} from 'next/navigation';
import {useState,type FormEvent} from 'react';
import type {KitchenSource,KitchenWish} from '@/src/server/kitchen-read';
import {ReportWork} from '../community/ReportWork';
import {useCommunityWrite,WriteMessage,type Locale} from '../community/write';
import css from '../community/paper.module.css';

export function WishControls({workId,source,wishes,actor,locale}:{workId:string;source:KitchenSource|null;wishes:KitchenWish[];
  actor:string|null;locale:Locale}) {
  const en=locale==='en';
  const [dish,setDish]=useState('');
  const router=useRouter();
  const {write,busy,message}=useCommunityWrite(locale,actor??'',({code})=>{
    if(code==='DISH_REQUIRED') return en?'Name the dish you would like to see.':'请填写想看的菜名。';
    if(code==='WISH_CREATION_LIMIT') return en?'You have reached the challenge limit for this work. You can still vote on existing challenges.':
      '你在这件作品下创建的意愿题已达上限，仍可给已有题目投票。';
    if(code==='CHAIN_CLOSED') return en?'The author has closed responses.':'来源作者已关闭接话。';
    if(code==='WISH_WITHDRAWN') return en?'Interest challenge withdrawn.':'意愿题已撤回。';
  });
  const endpoint='/works/'+workId;
  async function vote(wishId?:string,event?:FormEvent) {
    event?.preventDefault();
    if(!wishId&&!source) return;
    const saved=await write(endpoint+'/votes',wishId?{wishId}:{dish,sourceVersionId:source!.versionId});
    if(saved) {setDish('');router.refresh();}
  }
  async function claim(wishId:string) {
    const result=await write(endpoint+'/claims',{wishId});
    if(result?.id) window.location.assign('/'+locale+'/kitchen?claim='+result.id);
  }
  async function withdraw(wishId:string) {
    if(await write(endpoint+'/wish-withdrawals',{wishId})) router.refresh();
  }
  return <section className={css.section} id={source?'wishes-'+source.versionId:undefined}>
    <h2>{en?'Show me the real dish':'不信除非端上来'}</h2>
    {source?.isAi&&<p>{source.title} · {en?'AI recipe suggestion (untested)':'AI 条件荐菜（待实做）'}</p>}
    {source&&<p>{en?'Votes show which dishes readers want to see.':'票数表示读者想看哪道菜。'}</p>}
    {wishes.length>0&&<ul className={css.referenceList}>{wishes.map(wish=><li key={wish.id} id={'wish-'+wish.id}>
      {wish.state==='withdrawn'?<h3>{en?'Interest challenge withdrawn':'意愿题已撤回'}</h3>:<>
        <h3>{wish.dish}</h3>
        <p><a href={'/'+locale+endpoint+'?version='+wish.versionId}>
          {en?'For version '+wish.versionNumber:'针对第 '+wish.versionNumber+' 版'}</a> · {wish.votes} {en?'interested':'人想看'}</p>
      </>}
      {wish.recipes.length>0&&<ul>{wish.recipes.map(recipe=><li key={recipe.workId}>
        <a href={'/'+locale+'/works/'+recipe.workId}>{recipe.title}</a> · {recipe.credit}
      </li>)}</ul>}
      {actor&&wish.state==='available'&&<><div className={css.row}>
        <button type="button" disabled={busy||wish.voted} onClick={()=>vote(wish.id)}>{wish.voted?(en?'Voted':'已投意愿票'):(en?'Vote to see it':'投意愿票')}</button>
        {wish.fulfilled?<span>{en?'Finished dish submitted':'已交回成品'}</span>:!source?.closed&&(wish.claimId?
          <a href={'/'+locale+'/kitchen?claim='+wish.claimId}>{en?'Submit finished dish':'交回成品'}</a>:
          <button type="button" disabled={busy} onClick={()=>claim(wish.id)}>{en?'Claim this challenge':'领取题目'}</button>)}
        {wish.canWithdraw&&<button type="button" disabled={busy} onClick={()=>withdraw(wish.id)}>
          {en?'Withdraw challenge':'撤回意愿题'}</button>}
      </div><ReportWork workId={workId} wishId={wish.id} locale={locale} actor={actor}/></>}
    </li>)}</ul>}
    {source&&(actor?(source.closed?<p>{en?'The author has closed new challenges and claims.':'来源作者已关闭新建意愿题与领题。'}</p>:
      <form className={css.row} onSubmit={e=>vote(undefined,e)}>
      <label className={css.field}>{en?'Which dish would you like to see?':'想看哪道菜'}<input value={dish} maxLength={160}
        onChange={e=>setDish(e.target.value)}/></label>
      <button type="submit" disabled={busy}>{en?'Cast an interest vote':'提交意愿票'}</button>
    </form>):<a href={'/'+locale+'/login?returnTo='+encodeURIComponent('/'+locale+endpoint)}>{en?'Sign in to vote or cook':'登录后投票或领题'}</a>)}
    <WriteMessage message={message}/>
  </section>;
}
