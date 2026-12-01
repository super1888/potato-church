'use client';
import {useState} from 'react';
import type {listMyGrants} from '@/src/server/grants';
import {archivedCardNotice,PermissionState,purposes,purposeLabels,type Purpose} from './Duo';
import {type Locale,useCommunityWrite,WriteMessage} from './write';
import css from './paper.module.css';

type Rows=Awaited<ReturnType<typeof listMyGrants>>;
type Scope='sentence'|'object'|'purpose';
export function MyPermissions({rows,locale,actor}:{rows:Rows;locale:Locale;actor:string}) {
  const en=locale==='en';
  const [scope,setScope]=useState<Scope>('sentence');
  const [target,setTarget]=useState('');
  const [confirm,setConfirm]=useState(false);
  const [single,setSingle]=useState('');
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const scopeKey=(row:Rows[number],purpose:Purpose)=>scope==='object'?row.objectId:scope==='sentence'?row.versionId:purpose;
  const kindName=(kind:Rows[number]['kind'])=>kind==='shrine'?(en?'Shrine session':'神坛会话'):
    kind==='duo'?(en?'Duo card':'双人合璧卡'):(en?'Single work':'单作');
  const options=new Map<string,string>();
  const entries:{versionId:string;objectId:string;purpose:Purpose;expectedRevision:number}[]=[];
  for(const row of rows) for(const purpose of purposes) {
    const grant=row.grants[purpose];
    if(grant.state!=='granted'||grant.revision===null) continue;
    const key=scopeKey(row,purpose);
    options.set(key,scope==='purpose'?purposeLabels[locale][purpose]:scope==='sentence'?
      row.text.slice(0,45)+' · '+row.versionId.slice(0,8):
      kindName(row.kind)+' · '+row.objectId.slice(0,8));
    if(key===target) entries.push({versionId:row.versionId,objectId:row.objectId,purpose,expectedRevision:grant.revision});
  }
  async function withdraw() {
    if(!confirm||!entries.length) return;
    if(await write('/grants/withdrawals',{entries})) window.location.reload();
  }
  return <section className={css.section}><h2>{en?'My line permissions':'我的逐句授权'}</h2>
    <p>{en?'Each permission applies to one version, one use and one work or card. Withdrawing display hides that line there. Other authors keep their own replies.':'每项授权只对应一个语句版本、使用对象和用途。撤回展示后，该处隐藏这句话；其他作者独立发表的接话仍可阅读。'}</p>
    {rows.length===0?<p>{en?'You have no lines to manage yet.':'目前还没有可管理的语句。'}</p>:<div className={css.grid}>{rows.map(row=><section className={css.card} key={row.versionId+row.objectId}>
      <h3>{kindName(row.kind)} · {row.objectId.slice(0,8)}</h3>
      {row.kind==='duo'&&(row.hostState==='withdrawn'||row.hostState==='moderated')&&<p>{archivedCardNotice(locale,row.hostState)}</p>}
      <blockquote lang={row.locale}>{row.text}</blockquote><p lang={row.locale}>{row.credit}</p>
      {row.kind==='shrine'&&(row.hostState==='withdrawn'||row.hostState==='moderated')&&<p>{en?'This shrine session is archived.':'此神坛会话已归档。'}</p>}
      <a href={'/'+locale+(row.kind==='shrine'?'/shrine/'+row.objectId:row.kind==='duo'?'/duos/'+row.objectId:'/works/'+row.workId+'?version='+row.versionId)}>{en?'Open record':'打开档案'}</a>
      <div className={css.permissions}>{purposes.map(p=>{
        const grant=row.grants[p];
        const item=row.versionId+'/'+row.objectId+'/'+p;
        return <div key={p}><div className={css.permission}>{purposeLabels[locale][p]}<PermissionState locale={locale} granted={grant.state==='granted'}/></div>
          {grant.state==='granted'&&grant.revision!==null&&<button type="button" disabled={busy} onClick={()=>setSingle(item)}>
            {en?'Withdraw':'撤回'} · {purposeLabels[locale][p]}</button>}
          {single===item&&<div className={css.panel}><p>{en?'Withdraw only this use of this line on this record?':'仅撤回这条语句在这个对象上的本项用途？'}</p>
            <div className={css.row}><button type="button" disabled={busy} onClick={async()=>{
              if(await write('/grants/'+item,{state:'withdrawn'},'PUT',{'If-Match':'"'+grant.revision+'"'})) window.location.reload();
            }}>{en?'Confirm this permission withdrawal':'确认撤回此项'}</button>
            <button type="button" disabled={busy} onClick={()=>setSingle('')}>{en?'Cancel':'取消'}</button></div>
            <WriteMessage message={message}/></div>}</div>;
      })}</div>
    </section>)}</div>}
    {rows.length>0&&<details className={css.panel}><summary>{en?'Withdraw permissions by scope':'按范围撤回授权'}</summary>
      <div className={css.stack}>
        <label className={css.field}>{en?'Withdrawal scope':'撤回范围'}<select value={scope} onChange={e=>{setScope(e.target.value as Scope);setTarget('');setConfirm(false);}}>
          <option value="sentence">{en?'By sentence version':'按句版本'}</option><option value="object">{en?'By work or card':'按使用对象'}</option><option value="purpose">{en?'By purpose':'按用途'}</option></select></label>
        <label className={css.field}>{en?'Select affected item':'选择要撤回的项目'}<select value={target} onChange={e=>{setTarget(e.target.value);setConfirm(false);}}>
          <option value="">{en?'Choose an item':'请选择'}</option>{[...options].map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
        {entries.length>0&&<><p>{en?'These permissions will be withdrawn:':'即将撤回以下授权：'}</p><ul>{entries.map(e=><li key={e.versionId+e.objectId+e.purpose}>
          {e.versionId.slice(0,8)} · {e.objectId.slice(0,8)} · {purposeLabels[locale][e.purpose]}</li>)}</ul>
          <label className={css.check}><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>{en?'I have reviewed the affected uses':'我已核对本次影响范围'}</label>
          <button type="button" disabled={!confirm||busy} onClick={withdraw}>{en?'Confirm withdrawal of selected permissions':'确认撤回选中授权'}</button></>}
        <WriteMessage message={message}/>
      </div></details>}
  </section>;
}
