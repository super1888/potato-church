'use client';
import {useRef, useState} from 'react';

export type Locale = 'zh'|'en';
export type WriteData = {id?:string; workId?:string; sharePath?:string; useObjectId?:string; cardWorkId?:string};
export type WriteFailure={code?:string;fields?:Record<string,unknown>;resetAt?:string};
export function useCommunityWrite(locale:Locale, actor:string, describe?:(failure:WriteFailure)=>string|undefined) {
  const en=locale==='en';
  const pending=useRef<{signature:string;key:string;file?:File}>({signature:'',key:''});
  const active=useRef(false);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function write<Data=WriteData>(path:string, body:Record<string,unknown>|File, method='POST', conditions:Record<string,string>={}) {
    if(active.current) return;
    active.current=true;
    setBusy(true);
    setMessage('');
    const file=body instanceof File?body:undefined;
    const signature=JSON.stringify([actor,path,method,file?null:body,conditions]);
    try {
      if(pending.current.signature!==signature||pending.current.file!==file) pending.current={signature,key:crypto.randomUUID(),file};
      const response=await fetch('/api/v1'+path,{
        method,cache:'no-store',headers:{'Content-Type':file?'application/octet-stream':'application/json','Idempotency-Key':pending.current.key,
          'X-Expected-Account':actor,...conditions},body:file??JSON.stringify(body),
      });
      const result=await response.json();
      if(response.status===202) {
        setMessage(en?'Still processing. Submit again to check this same request.':'正在处理。再按一次可核对同一请求。');
        return;
      }
      if(!response.ok) {
        if(response.status<500) pending.current={signature:'',key:''};
        const detail=describe?.(result.error??{});
        if(detail) {setMessage(detail);return;}
        if(result.error?.code==='BUDGET_ADMIN_REQUIRED') {
          setMessage(en?'Administrator access is required.':'此操作需要预算管理员权限。');
          return;
        }
        if(result.error?.code==='INVALID_BUDGET_FIELD') {
          setMessage(en?'Check the model name and the integer limits or rates.':'请核对模型名，以及以非负整数填写的额度与费率。');
          return;
        }
        if(result.error?.code==='EXPORT_ENVELOPE') {
          const {block,label,reason,canExcerpt}=result.error.fields??{};
          const at=typeof label==='string'?label:Number.isInteger(block)?(en?'Passage ':'片段 ')+block:'';
          const detail=reason==='MISSING_GLYPH'?(en?'The print font is missing a character':'制卡字库缺少所需字形'):
            reason==='BLOCK_TOO_TALL'?(en?'A complete passage is too long for one page':'一个完整片段放不进单张票根'):
              (en?'The selection exceeds four pages':'所选内容超出四张票根的范围');
          const guidance=canExcerpt?(en?'Mark an excerpt and choose fewer complete passages, or share the source page.':
            '可勾选「节选」并减少完整片段，或分享来源页。'):(en?'See the source page.':'请查看来源页。');
          setMessage(detail+(at?(en?' ('+at+')':'（'+at+'）'):'')+(en?'. ':'。')+guidance);
          return;
        }
        if(result.error?.code==='EXPORT_DAILY_LIMIT') {
          const reset=new Date(result.error.resetAt).toLocaleString(en?'en':'zh-CN');
          setMessage(en?`Daily export limit reached. Try again after ${reset}.`:`今日导出次数已用完，请于 ${reset} 后重试。`);
          return;
        }
        if(result.error?.code==='CONTRIBUTION_DISPUTE_LIMIT') {
          const reset=new Date(result.error.resetAt).toLocaleString(en?'en':'zh-CN');
          setMessage(en?`Daily contribution dispute limit reached. Try again after ${reset}.`:`今日新增贡献争议已达上限，请于 ${reset} 后重试。`);
          return;
        }
        if(result.error?.code==='EXPORT_EXPIRED') {
          setMessage(en?'These ticket images have expired. Generate a new preview.':'票根图片已过期，请重新生成预览。');
          return;
        }
        if(result.error?.code==='RELATED_SENTENCES_REQUIRED') {
          setMessage(en?'Choose lines connected by a recorded response.':'请选取由接话或引用连接起来的语句。');
          return;
        }
        const messages:Record<number,[string,string]>={
          401:['请重新登录后再试。','Sign in again to continue.'],
          403:['你无权替此作者进行该操作。','Only the authorized author can do this.'],
          404:['来源已撤回，或你无法访问此记录。','The source was withdrawn or is unavailable to you.'],
          409:['状态有变，请刷新后核对作品、账号与授权。','The state changed. Reload to check the work, account and permissions.'],
          410:['当前授权已失效，请刷新核对来源和可用片段。','Permission has expired. Reload to review the available passages.'],
          412:['版本已有变动。请刷新核对后重新确认。','The version changed. Reload, review it and confirm again.'],
          422:['请核对必填内容与授权后再提交。','Review the required fields and permissions before submitting.'],
        };
        const copy=messages[response.status]??['服务暂不可用，可安全重试。','Service temporarily unavailable. You can retry.'];
        setMessage(copy[en?1:0]);
        return;
      }
      pending.current={signature:'',key:''};
      return result.data as Data;
    } catch {
      setMessage(en?'Connection interrupted. Retry to check this request.':'连接中断，可重试核对这次请求。');
    } finally { active.current=false;setBusy(false); }
  }
  return {busy,message,write};
}

export function WriteMessage({message}:{message:string}) {
  if(!message) return null;
  const signIn=message==='请重新登录后再试。'||message==='Sign in again to continue.';
  const en=message.startsWith('Sign in');
  return <p role="status">{message}{signIn&&<> <a target="_blank" rel="noreferrer"
    href={'/'+(en?'en':'zh')+'/login?returnTo='+encodeURIComponent(window.location.pathname)}>
    {en?'Sign in in a new tab, then retry here.':'在新标签页登录，再回到这里重试。'}</a></>}</p>;
}
