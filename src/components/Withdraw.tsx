'use client';
import {useRef,useState} from 'react';
export function Withdraw({id,revision,locale}:{id:string,revision:number,locale:'zh'|'en'}) {
  const key=useRef('');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const en=locale==='en';
  async function withdraw() {
    setBusy(true);
    try {
      key.current ||= crypto.randomUUID();
      const response=await fetch('/api/v1/works/'+id+'/withdrawals',{
        method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key.current,'If-Match':'"'+revision+'"'},
        body:'{}'
      });
      if(response.status===200){location.replace('/'+locale+'?withdrawn=1');return;}
      if(response.status===412){setStatus(en?'This version changed. Reload to review it.':'作品版本有变，请刷新核对。');return;}
      setStatus(response.status===202?(en?'Processing. Check again.':'正在处理，请再查一次。'):(en?'Unable to withdraw. Please retry.':'未能撤回，请重试。'));
    } catch {setStatus(en?'Connection lost. Retry the same request.':'连接中断，可安全重试。');}
    finally {setBusy(false);}
  }
  return <div><button type="button" disabled={busy} onClick={()=>confirm?withdraw():setConfirm(true)}>{confirm?(en?'Confirm withdrawal':'确认撤回'):(en?'Withdraw public display':'撤回公开展示')}</button>
    {confirm&&<button type="button" disabled={busy} onClick={()=>setConfirm(false)}>{en?'Cancel':'取消'}</button>}
    <p role="status">{status}</p></div>;
}
