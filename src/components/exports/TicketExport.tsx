'use client';

import {useEffect,useRef,useState} from 'react';
import {useCommunityWrite,WriteMessage,type Locale} from '../community/write';
import css from '../community/paper.module.css';
import styles from './tickets.module.css';

export type BlockOption={id:string;label:string};
export type TicketPart={
  versionId:string;label:string;enabled:boolean;requires?:string[];blocks?:BlockOption[];
  speaker?:'mine'|'other';canGrant?:boolean;grantRevision?:number|null;granted?:boolean;
};
type TicketReceipt={sourceUrl:string;pages:{n:number;url:string;range:string}[]};

export function TicketExport({workId,useObjectId,revision,actor,locale,kind,parts,isPublic,photos=[]}:{
  workId:string;useObjectId:string;revision:number;actor:string;locale:Locale;
  kind:'single'|'duo'|'shrine';parts:TicketPart[];isPublic:boolean;
  photos?:{id:string;versionId:string}[];
}) {
  const en=locale==='en';
  const [selection,setSelection]=useState<string[]>([]);
  const [selectedPhotos,setSelectedPhotos]=useState<string[]>([]);
  const [excerpt,setExcerpt]=useState(false);
  const [omittedBlocks,setOmittedBlocks]=useState<string[]>([]);
  const [receipt,setReceipt]=useState<TicketReceipt|null>(null);
  const resultStatus=useRef<HTMLDivElement>(null);
  useEffect(()=>{if(receipt) resultStatus.current?.focus();},[receipt]);
  const [downloadStatus,setDownloadStatus]=useState('');
  const [downloading,setDownloading]=useState(false);
  const {busy,message,write}=useCommunityWrite(locale,actor);
  const selected=parts.filter(p=>p.enabled&&selection.includes(p.versionId));
  const hasBoth=kind!=='duo'||(selected.some(p=>p.speaker==='mine')&&selected.some(p=>p.speaker==='other'));
  const eligible=selected.length>0&&hasBoth&&selected.every(p=>
    (p.requires??[]).every(id=>selection.includes(id))&&(!excerpt||!p.blocks?.length||p.blocks.some(b=>!omittedBlocks.includes(b.id))));
  const source='/'+locale+'/works/'+workId;

  function clearPreview() {
    setReceipt(null);
    setDownloadStatus('');
  }
  function toggle(part:TicketPart,checked:boolean) {
    clearPreview();
    if(checked) {
      setSelection(current=>[...new Set([...current,part.versionId,...(part.requires??[])])]);
    } else {
      setSelection(current=>current.filter(id=>id!==part.versionId&&!parts.some(p=>p.versionId===id&&p.requires?.includes(part.versionId))));
    }
  }
  async function changeGrant(part:TicketPart) {
    const headers:Record<string,string>=part.grantRevision==null?{'If-None-Match':'*'}:{'If-Match':'"'+part.grantRevision+'"'};
    clearPreview();
    if(await write('/grants/'+part.versionId+'/'+useObjectId+'/export',{state:part.granted?'withdrawn':'granted'},'PUT',headers)) {
      window.location.reload();
    }
  }
  async function generate() {
    if(!eligible) return;
    clearPreview();
    const someBlocksOmitted=excerpt&&selected.some(p=>p.blocks?.some(b=>omittedBlocks.includes(b.id)));
    const blockIds=someBlocksOmitted?selected.flatMap(p=>
      p.blocks?.filter(b=>!omittedBlocks.includes(b.id)).map(b=>b.id)??[]):undefined;
    const mediaIds=photos.filter(photo=>selectedPhotos.includes(photo.id)&&selected.some(part=>part.versionId===photo.versionId)).map(photo=>photo.id);
    const result=await write<TicketReceipt>('/exports',{
      useObjectId,workId,expectedRevision:revision,locale,sentenceVersionIds:selected.map(p=>p.versionId),
      template:'museum-ticket',excerpt,...(blockIds?{blockIds}:{}),...(mediaIds.length?{mediaIds}:{}),
    });
    if(result) setReceipt(result);
  }
  async function download(n:number,url:string) {
    setDownloading(true);
    setDownloadStatus('');
    try {
      const response=await fetch(url,{cache:'no-store'});
      if(!response.ok) {
        setReceipt(null);
        const failure=response.status===410?await response.json().catch(()=>null):null;
        setDownloadStatus(failure?.error?.code==='EXPORT_EXPIRED'?
          (en?'These ticket images have expired. Generate a new preview.':'票根图片已过期，请重新生成预览。'):
          (en?'Download unavailable. Reload to check the source and its permissions.':'目前无法下载。请刷新页面核对来源与授权。'));
        return;
      }
      const href=URL.createObjectURL(await response.blob());
      const link=document.createElement('a');
      link.href=href;link.download='potato-'+workId+'-'+n+'.png';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(href),1000);
      setDownloadStatus(en?'Download started for page '+n+'.':'已开始下载第 '+n+' 张。');
    } catch {
      setDownloadStatus(en?'Download interrupted. Try this page again.':'下载中断，请重试这一张。');
    } finally {setDownloading(false);}
  }
  return <section className={css.section}><h2>{en?'Export ticket cards':'导出票根'}</h2>
    <fieldset className={css.panel+' '+styles.selection} disabled={busy||downloading}><legend>{en?'Choose complete passages':'选择完整导出片段'}</legend>
      {kind==='duo'&&<p>{en?'Choose a connected line from each author. An inscription includes its original lines.':'请从两位作者各选至少一句相互关联的接话。勾选题跋会一并选中它引用的原句。'}</p>}
      {kind==='shrine'&&<p>{en?'A translation or daily response includes its original question. An independent recipe or sourced answer can be exported on its own.':'导出黑话翻译或日常回应会带上原提问。独立荐菜或有源科普可单独导出。'}</p>}
      {parts.map(p=><div key={p.versionId} className={styles.part}>
        <label className={css.check}><input type="checkbox" disabled={!p.enabled} checked={selection.includes(p.versionId)}
          onChange={e=>toggle(p,e.target.checked)}/><span>{p.label}</span></label>
        {!p.enabled&&<span className={styles.note}>{en?'Export permission required for this passage and its sources.':'本片段或所依赖的来源仍需导出许可。'}</span>}
        {p.canGrant&&<button className={styles.grant} type="button" onClick={()=>changeGrant(p)} aria-label={(p.granted?
          (en?'Withdraw export permission for ':'撤回导出许可 · '):(en?'Allow export of ':'允许导出 · '))+p.label}>
          {p.granted?(en?'Withdraw export permission':'撤回导出许可'):(en?'Allow export':'允许导出')}</button>}
      </div>)}
      {photos.map((photo,index)=>{
        const eligible=selected.some(part=>part.versionId===photo.versionId),checked=selectedPhotos.includes(photo.id);
        return <label key={photo.id} className={css.check}>
          <input type="checkbox" disabled={!eligible||!checked&&selectedPhotos.length>=8} checked={eligible&&checked} onChange={e=>{
            setSelectedPhotos(e.target.checked?[...selectedPhotos,photo.id]:selectedPhotos.filter(id=>id!==photo.id));clearPreview();
          }}/>{en?'Include finished dish photo ':'带上成品照 '}{index+1}
        </label>;
      })}
      <label className={css.check+' '+styles.excerpt}><input type="checkbox" checked={excerpt} onChange={e=>{
        setExcerpt(e.target.checked);clearPreview();
      }}/><span>{en?'Mark as an excerpt':'标明「节选」'}</span></label>
      {excerpt&&selected.filter(p=>p.blocks?.length).map(p=><fieldset key={p.versionId} className={styles.blocks}>
        <legend>{p.label} · {en?'Complete passages to include':'保留完整片段'}</legend>
        {p.blocks?.map(block=><label key={block.id} className={css.check}><input type="checkbox" checked={!omittedBlocks.includes(block.id)}
          onChange={e=>{setOmittedBlocks(e.target.checked?omittedBlocks.filter(id=>id!==block.id):[...omittedBlocks,block.id]);clearPreview();}}/>
          <span>{block.label}</span></label>)}
      </fieldset>)}
      <button type="button" className={css.primary} disabled={!eligible} onClick={generate}>{busy?(en?'Processing…':'正在处理…'):
        (en?'Generate ticket preview':'生成票根预览')}</button>
    </fieldset>
    <WriteMessage message={message}/>
    <p><a href={source}>{en?'Source page':'票根来源页'}</a>{!isPublic&&' · '+(en?'Private. Readers can open this link after you publish.':'当前私有，主动公开后其他人才能查看。')}</p>
    <p className={styles.note}>{en?'Withdrawing permission stops downloads here. Social previews follow each platform’s cache rules. Screenshots and downloaded copies remain with their holders.':
      '撤回授权后，本站停止相应下载。社交平台按各自规则刷新缓存预览，截图和已下载副本由持有人保管。'}</p>
    <div ref={resultStatus} tabIndex={-1} role="status">{receipt&&(en?receipt.pages.length+' ticket page(s) ready.':'已生成 '+receipt.pages.length+' 张票根。')}{' '}{downloadStatus}</div>
    {receipt&&<ol className={styles.pages}>{receipt.pages.map(page=><li key={page.n}>
      <img width="1200" height="1600" src={page.url} alt={(en?'Ticket preview ':'票根预览 ')+page.n+'/'+receipt.pages.length}
        onError={()=>setDownloadStatus(en?'Preview unavailable. Check permissions and generate a new preview.':'预览暂不可用，请核对授权后重新生成。')}/>
      <p><strong>{en?'Page ':'第 '}{page.n}/{receipt.pages.length}{en?'':' 张'}</strong> · {page.range}</p>
      <button type="button" disabled={downloading} onClick={()=>download(page.n,page.url)}>
        {en?'Download page '+page.n:'下载第 '+page.n+' 张'}</button>
    </li>)}</ol>}
  </section>;
}
