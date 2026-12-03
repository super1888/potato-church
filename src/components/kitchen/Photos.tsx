'use client';

import {useState,type FormEvent} from 'react';
import {useRouter} from 'next/navigation';
import type {PhotoOption} from '@/src/server/photos';
import {useCommunityWrite,WriteMessage,type Locale} from '../community/write';
import css from '../community/paper.module.css';
import styles from './kitchen.module.css';

export function Photos({workId,versionId,photos,actor,locale}:{workId:string;versionId:string;photos:PhotoOption[];actor:string|null;locale:Locale}) {
  const en=locale==='en';
  const [file,setFile]=useState<File|null>(null),[checked,setChecked]=useState<string[]>([]);
  const [notice,setNotice]=useState('');
  const router=useRouter();
  const {write,busy,message}=useCommunityWrite(locale,actor??'',({code,resetAt})=>{
    if(code==='PHOTO_DAILY_LIMIT'&&resetAt) {
      const reset=new Date(resetAt).toLocaleString(en?'en':'zh-CN');
      return en?`Daily photo upload limit reached. Try again after ${reset}.`:`今日照片上传次数已用完，请于 ${reset} 后重试。`;
    }
    const copy:Record<string,[string,string]>={
      PHOTO_TOO_LARGE:['请选择 4 MiB 以内的照片。','Choose a photo no larger than 4 MiB.'],
      PHOTO_PIXEL_LIMIT:['照片像素超限，请缩小后再上传。','Reduce the pixel dimensions and upload again.'],
      PHOTO_FORMAT_UNSUPPORTED:['请选择单张 JPEG、PNG 或 WebP 照片。','Choose a single JPEG, PNG or WebP photo.'],
      PHOTO_INVALID:['照片无法完整解码，请重新保存或选择另一张。','The photo could not be decoded. Save it again or choose another.'],
      PHOTO_PROCESSING_INTERRUPTED:['照片处理已中断，请重试。','Photo processing was interrupted. Please retry.'],
      PHOTO_STORAGE_UNAVAILABLE:['照片存储暂不可用，请稍后重试。','Photo storage is temporarily unavailable. Try again later.'],
      PHOTO_VERSION_LIMIT:['这个版本的成品照已达上限，撤回一张后可继续上传。','This version has reached its photo limit. Withdraw a photo to upload another.'],
    };
    return copy[code??'']?.[en?1:0];
  });
  if(!actor&&!photos.length) return null;
  async function upload(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!file) return;
    const form=event.currentTarget;
    setNotice('');
    const result=await write('/media?workId='+workId+'&versionId='+versionId,file);
    if(result) {
      setFile(null);form.reset();router.refresh();
      setNotice(en?'Photo ready for private review.':'成品照已处理，请在私有预览中检查画面。');
    }
  }
  async function change(photo:PhotoOption,purpose:'display'|'export') {
    const granting=purpose==='display'?!photo.shown:!photo.exportable;
    const revision=photo[purpose],headers:Record<string,string>=revision===null?{'If-None-Match':'*'}:{'If-Match':'"'+revision+'"'};
    setNotice('');
    if(await write('/media/'+photo.id+'/grants/'+purpose,{state:granting?'granted':'withdrawn',contentChecked:checked.includes(photo.id)},'PUT',headers)) router.refresh();
  }
  async function withdraw(photo:PhotoOption) {
    setNotice('');
    if(await write('/media/'+photo.id+'/withdrawals',{},'POST',{'If-Match':'"'+photo.revision+'"'})) {
      setNotice(en?'Photo withdrawn.':'成品照已撤回。');
      router.refresh();
    }
  }
  return <section className={css.section}><h2>{en?'Finished dish photos':'成品照'}</h2>
    {actor&&<form className={css.stack} onSubmit={upload}>
      <label className={css.field}>{en?'Choose a finished dish photo':'选择成品照片'}<input type="file" accept="image/jpeg,image/png,image/webp"
        onChange={event=>setFile(event.target.files?.[0]??null)}/></label>
      <button type="submit" disabled={!file||busy}>{en?'Upload photo':'上传成品照'}</button>
    </form>}
    <ul className={styles.photos}>{photos.map((photo,i)=><li className={css.panel} key={photo.id}>
      <img className={styles.photo} width="320" height="240" loading="lazy" src={'/api/v1/media/'+photo.id+(actor?'?preview=1':'')}
        alt={(en?'Finished dish photo ':'成品照 ')+(i+1)}/>
      {actor&&<>
        <label className={css.check}><input type="checkbox" checked={checked.includes(photo.id)}
          onChange={e=>setChecked(e.target.checked?[...checked,photo.id]:checked.filter(id=>id!==photo.id))}/>
          {en?'I checked this image for addresses, recognizable faces and other private details, and have permission to share it.':
            '我已检查画面中的门牌、人脸和其他个人信息，并取得所需的展示许可。'}</label>
        <div className={css.row}>
          <button type="button" disabled={busy||!photo.shown&&!checked.includes(photo.id)} onClick={()=>change(photo,'display')}>
            {photo.shown?(en?'Revoke photo display':'撤回照片展示'):(en?'Allow photo display':'授权照片展示')}</button>
          <button type="button" disabled={busy||!photo.exportable&&!checked.includes(photo.id)} onClick={()=>change(photo,'export')}>
            {photo.exportable?(en?'Revoke photo export':'撤回照片导出'):(en?'Allow photo export':'授权照片导出')}</button>
          <button type="button" disabled={busy} onClick={()=>withdraw(photo)}>{en?'Withdraw photo':'撤回成品照'}</button>
        </div>
      </>}
    </li>)}</ul>
    <WriteMessage message={notice||message}/>
  </section>;
}
