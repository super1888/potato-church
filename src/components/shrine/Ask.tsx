'use client';
import {useState,type FormEvent} from 'react';
import type {ShrinePart} from '@/src/server/shrine';
import {type Locale,useCommunityWrite,WriteMessage} from '../community/write';
import {fieldLabels,modes,titles,type Mode} from './labels';
import css from '../community/paper.module.css';
import styles from './shrine.module.css';

const prompts={
  zh:{response:'今天忙得像一锅翻滚的土豆，想听一句判词。',translation:'这锅还夹生。',recipe:'想为今天这顿饭找一道土豆菜。',fact:'番茄和马铃薯是亲戚吗？'},
  en:{response:'Tell me a potato story for the end of a long day.',translation:'This pot is still half-baked.',recipe:'What potato dish could I make for this meal?',fact:'Are tomatoes and potatoes related?'},
};
export function Ask({locale,actor,initial}:{locale:Locale;actor:string;initial?:ShrinePart}) {
  const en=locale==='en';
  const [mode,setMode]=useState<Mode>(initial?.mode??'response');
  const [missing,setMissing]=useState<string[]>([]);
  const [question,setQuestion]=useState(initial?.text??'');
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const fields=fieldLabels[locale];
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    const data=new FormData(form);
    const field=(key:string)=>String(data.get(key)??'').trim();
    const conditions=mode==='recipe'?{ingredients:field('ingredients'),equipment:field('equipment'),
      minutes:Number(field('minutes')),servings:Number(field('servings'))}:undefined;
    if(conditions) {
      const absent=Object.entries(conditions).filter(([,v])=>typeof v==='number'?!Number.isSafeInteger(v)||v<1:!v).map(([name])=>name);
      setMissing(absent);
      if(absent.length) {
        (form.elements.namedItem(absent[0]) as HTMLInputElement).focus();
        return;
      }
    }
    const questionLocale=field('locale')==='en'?'en':'zh';
    const text=question.trim()||(mode==='recipe'?prompts[questionLocale].recipe:'');
    if(!text||!field('credit')) {
      const control=form.elements.namedItem(!text?'text':'credit') as HTMLInputElement;
      control.setCustomValidity(en?'Enter some text.':'请填写内容。');control.reportValidity();control.focus();control.setCustomValidity('');
      return;
    }
    const result=await write('/use-objects',{kind:'shrine',mode,text,credit:field('credit'),locale:questionLocale,...(conditions?{conditions}:{})});
    if(result?.useObjectId) window.location.assign('/'+locale+'/shrine/'+result.useObjectId);
  }
  return <form className={css.stack} onSubmit={save}>
    <fieldset className={styles.modes}><legend>{en?'Choose a mode':'选择提问方式'}</legend>
      {modes.map(value=><label key={value}><input type="radio" name="mode" checked={mode===value} onChange={()=>{setMode(value);setMissing([]);}}/>
        {titles[locale][value]}</label>)}</fieldset>
    <label className={css.field}>{en?'My question':'我的提问'}
      <textarea name="text" maxLength={4000} value={question} required={mode!=='recipe'} placeholder={prompts[locale][mode]} onChange={e=>setQuestion(e.target.value)}/></label>
    {mode==='recipe'&&<fieldset className={styles.conditions}><legend>{en?'Kitchen conditions':'这顿饭的条件'}</legend>
      <div className={styles.columns}>{(['ingredients','equipment','minutes','servings'] as const).map(key=>{
        const numeric=key==='minutes'||key==='servings';
        return <label className={css.field} key={key}>{fields[key]}
          <input name={key} type={numeric?'number':'text'} aria-required="true" aria-invalid={missing.includes(key)||undefined}
            aria-describedby={missing.includes(key)?'missing-conditions':undefined} maxLength={numeric?undefined:1000} min={numeric?1:undefined} step={numeric?1:undefined}
            defaultValue={initial?.conditions?.[key]??''} onChange={()=>setMissing(previous=>previous.filter(k=>k!==key))}/></label>;
      })}</div>
      {missing.length>0&&<p role="alert" id="missing-conditions">{en?'Please add ':'请补充'}{missing.map(k=>fields[k as keyof typeof fields]).join(en?', ':'、')}
        {en?'. Your quota has not been used.':'。本次补问不占用额度。'}</p>}
    </fieldset>}
    <div className={styles.columns}><label className={css.field}>{en?'Question language':'提问语言'}
      <select name="locale" defaultValue={initial?.locale??locale}><option value="zh">中文</option><option value="en">English</option></select></label>
      <label className={css.field}>{en?'Byline':'署名'}<input name="credit" maxLength={120} required defaultValue={initial?.credit??(en?'Kitchen visitor':'厨房来客')}/></label></div>
    <p>{en?'This question is private. After saving, choose whether to send it to the AI.':'提问保存为私有档案。保存后，由你选择是否交给 AI。'}</p>
    <div><button type="submit" disabled={busy} className={css.primary}>{en?'Save private question':'保存私有提问'}</button></div>
    <WriteMessage message={message}/>
  </form>;
}
