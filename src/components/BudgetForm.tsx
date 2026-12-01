'use client';
import {useState,type FormEvent} from 'react';
import type {BudgetConfig} from '@/src/server/ai-budget-admin';
import {useCommunityWrite,WriteMessage} from './community/write';
import styles from './community/paper.module.css';

const numbers=[
  ['account_daily_limit','每账号每日生成次数','Daily generations per account'],
  ['site_token_limit','全站每日 Token 上限','Daily site token limit'],
  ['site_cost_limit_micros','全站每日金额上限（微美元）','Daily site cost limit (microdollars)'],
  ['input_price_micros_per_million','每百万输入 Token 单价（微美元）','Microdollars per million input tokens'],
  ['output_price_micros_per_million','每百万输出 Token 单价（微美元）','Microdollars per million output tokens'],
  ['max_input_tokens','每次最大输入 Token','Maximum input tokens per request'],
  ['max_output_tokens','每次最大输出 Token','Maximum output tokens per request'],
] as const;

export function BudgetForm({locale,actor,config,model,connected}:{locale:'zh'|'en';actor:string;config:BudgetConfig;model:string;connected:boolean}) {
  const en=locale==='en';
  const [enabled,setEnabled]=useState(config.enabled);
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const stopped=!connected || !config.enabled || !config.model_id || config.model_id!==model ||
    numbers.some(([key])=>String(config[key])==='0');
  async function save(fields:Record<string,unknown>) {
    const result=await write('/admin/ai-budget',fields,'PATCH',{'If-Match':'"'+config.revision+'"'});
    if(result) window.location.reload();
  }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const input=new FormData(event.currentTarget);
    await save({...Object.fromEntries(input),enabled});
  }
  return <section className={styles.section}>
    <p><strong>{stopped?(en?'Paid calls paused':'付费调用已熔断'):(en?'Paid calls enabled within limits':'付费调用已按限额启用')}</strong>
      {' · '}{en?'Revision':'修订'} {config.revision}</p>
    <p>{!connected?(en?'Configure the provider HTTPS URL and API key on the server.':'请在服务端配置模型的 HTTPS 地址与 API 密钥。'):en?'A zero limit or rate, an empty model, or a model different from the deployment pauses new calls.':
      '任一额度、单价或单次上界为零，或计价模型为空、与部署不一致时，新调用自动熔断。'}</p>
    <form className={styles.stack} onSubmit={submit}>
      <label className={styles.check}><input type="checkbox" checked={enabled} onChange={e=>setEnabled(e.target.checked)}/>
        {en?'Allow paid model calls':'允许付费模型调用'}</label>
      <label className={styles.field}>{en?'Priced model':'计价模型'}
        <input name="model_id" maxLength={256} defaultValue={config.model_id} autoComplete="off"/>
      </label>
      <div className={styles.grid}>{numbers.map(([key,zh,english])=><label className={styles.field} key={key}>
        {en?english:zh}<input name={key} inputMode="numeric" pattern="(0|[1-9][0-9]*)" required maxLength={19} defaultValue={String(config[key])}/>
      </label>)}</div>
      <div className={styles.row}>
        <button type="submit" disabled={busy}>{en?'Save limits and rates':'保存额度与费率'}</button>
        <button type="button" disabled={busy||!config.enabled} onClick={()=>save({enabled:false})}>
          {en?'Disable paid calls now':'立即停用付费调用'}</button>
      </div>
      <WriteMessage message={message}/>
    </form>
  </section>;
}
