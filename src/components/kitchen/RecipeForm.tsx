'use client';

import {useState,type FormEvent} from 'react';
import type {KitchenSource} from '@/src/server/kitchen-read';
import type {Work} from '@/src/server/works';
import {useCommunityWrite,WriteMessage,type Locale,type WriteFailure} from '../community/write';
import css from '../community/paper.module.css';

function recipeMessage(en:boolean,{code,fields}:WriteFailure) {
  const item=typeof fields?.item==='number'?fields.item:1;
  const messages:Record<string,[string,string]>={
    RECIPE_AMOUNT_REQUIRED:[`请填写第 ${item} 项原料的用量。`,`Enter the amount for ingredient ${item}.`],
    RECIPE_INGREDIENT_REQUIRED:[`请填写第 ${item} 项原料。`,`Enter ingredient ${item}.`],
    RECIPE_STEP_REQUIRED:[`请填写第 ${item} 个步骤。`,`Enter step ${item}.`],
    RECIPE_NAME_REQUIRED:['请填写菜名。','Enter the dish name.'],
    RECIPE_SERVINGS_AND_TIME_REQUIRED:['请填写份量和耗时。','Enter the servings and time.'],
    RECIPE_RESULT_REQUIRED:['请填写成品记录。','Describe the finished dish.'],
    REPRODUCTION_REASON_REQUIRED:['请说明复现或改做了哪一处。','Describe what you reproduced or adapted.'],
    DISPLAY_CONSENT_REQUIRED:['请确认公开这一版实做。','Confirm public display for this version.'],
    CLAIM_ALREADY_FULFILLED:['此领题已交回实做。','This challenge already has your finished dish.'],
  };
  return messages[code??'']?.[en?1:0];
}

export function RecipeForm({locale,actor,source,editing,claim}:{locale:Locale;actor:string;source?:KitchenSource;
  editing?:Work;claim?:{id:string;dish:string}}) {
  const en=locale==='en',old=editing?.recipe;
  const [ingredients,setIngredients]=useState(old?.ingredientAmounts??old?.ingredients.map(name=>({name,amount:''}))??[{name:'',amount:''}]);
  const [steps,setSteps]=useState(old?.steps??['']);
  const {write,busy,message}=useCommunityWrite(locale,actor,failure=>recipeMessage(en,failure));
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data=new FormData(event.currentTarget);
    const result=await write(editing?'/works/'+editing.id+'/versions':'/works',{
      kind:'personal_recipe',locale:editing?.originalLocale??locale,credit:data.get('credit'),displayConsent:data.get('consent')==='on',
      recipe:{name:data.get('name'),servings:Number(data.get('servings')),minutes:Number(data.get('minutes')),ingredients,steps,result:data.get('result')},
      ...(source?{source:{workId:source.workId,versionId:source.versionId,kind:data.get('kind'),reason:data.get('reason')}}:{}),
      ...(claim?{claimId:claim.id}:{}),...(editing?{expectedRevision:editing.revision}:{}),
    });
    if(result?.id) window.location.assign('/'+locale+'/works/'+result.id);
  }
  return <form className={css.section+' '+css.stack} onSubmit={submit} noValidate>
    <h2>{editing?(en?'Edit your recipe':'修改实做'):(en?'Record a dish you made':'登记自己的实做')}</h2>
    {source&&<p><a href={'/'+locale+'/works/'+source.workId+'?version='+source.versionId}>{source.title}</a> · {source.credit}
      {source.isAi&&' · '+(en?'AI recipe suggestion (untested)':'AI 条件荐菜（待实做）')}</p>}
    <label className={css.field}>{en?'Dish name':'菜名'}<input name="name" defaultValue={old?.name??claim?.dish} maxLength={300} required/></label>
    <label className={css.field}>{en?'Byline':'署名'}<input name="credit" defaultValue={editing?.originalCredit} maxLength={120} required/></label>
    <div className={css.grid}>
      <label className={css.field}>{en?'Servings':'份量'}<input name="servings" type="number" min={1} step={1} defaultValue={old?.servings} required/></label>
      <label className={css.field}>{en?'Time in minutes':'耗时（分钟）'}<input name="minutes" type="number" min={1} step={1} defaultValue={old?.minutes} required/></label>
    </div>
    <fieldset className={css.panel}><legend>{en?'Ingredients and amounts':'原料与用量'}</legend>
      {ingredients.map((ingredient,i)=><div key={i} className={css.grid}>
        <label className={css.field}>{en?'Ingredient ':'原料 '}{i+1}<input value={ingredient.name} maxLength={160} required
          onChange={e=>setIngredients(ingredients.map((row,n)=>n===i?{...row,name:e.target.value}:row))}/></label>
        <label className={css.field}>{en?'Amount ':'用量 '}{i+1}<input value={ingredient.amount} maxLength={160} required
          onChange={e=>setIngredients(ingredients.map((row,n)=>n===i?{...row,amount:e.target.value}:row))}/></label>
        {ingredients.length>1&&<button type="button" onClick={()=>setIngredients(ingredients.filter((_,n)=>n!==i))}>
          {en?'Remove ingredient ':'移除原料 '}{i+1}</button>}
      </div>)}
      <button type="button" disabled={ingredients.length>=50} onClick={()=>setIngredients([...ingredients,{name:'',amount:''}])}>
        {en?'Add ingredient':'添加原料'}</button>
    </fieldset>
    <fieldset className={css.panel}><legend>{en?'Steps':'步骤'}</legend>
      {steps.map((step,i)=><div key={i}>
        <label className={css.field}>{en?'Step ':'步骤 '}{i+1}<textarea maxLength={4000} required value={step}
          onChange={e=>setSteps(steps.map((row,n)=>n===i?e.target.value:row))}/></label>
        {steps.length>1&&<button type="button" onClick={()=>setSteps(steps.filter((_,n)=>n!==i))}>{en?'Remove step ':'移除步骤 '}{i+1}</button>}
      </div>)}
      <button type="button" disabled={steps.length>=50} onClick={()=>setSteps([...steps,''])}>{en?'Add step':'添加步骤'}</button>
    </fieldset>
    <label className={css.field}>{en?'Finished dish notes':'成品记录'}<textarea name="result" defaultValue={old?.result} maxLength={2000} required/></label>
    {source&&<div className={css.stack}>
      <label className={css.field}>{en?'How it relates':'实做关系'}<select name="kind">
        <option value="reproduction">{en?'Reproduction':'复现原梗'}</option><option value="adaptation">{en?'Adaptation':'借梗改做'}</option>
      </select></label>
      <label className={css.field}>{en?'What you reproduced or changed':'复现或改做的具体理由'}<textarea name="reason" maxLength={4000} required/></label>
    </div>}
    <label className={css.check}><input type="checkbox" name="consent" required/>{en?'Allow site display of this version and byline':'允许站内展示这一版实做和署名'}</label>
    <button className={css.primary} disabled={busy}>{claim?(en?'Submit finished dish':'交回成品'):
      editing?(en?'Publish new version':'发表新版本'):(en?'Publish recipe':'发表实做')}</button>
    <WriteMessage message={message}/>
  </form>;
}
