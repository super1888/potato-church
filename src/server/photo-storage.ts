import {mkdir,readFile,unlink,writeFile} from 'node:fs/promises';
import {isAbsolute,join,relative,resolve} from 'node:path';
import {requireLocalDatabase,validId} from './db';
import {boundedBytes,maxPhotoBytes} from './photo-encoding';
import {WorkError} from './works';

function unavailable() {return new WorkError(503,'PHOTO_STORAGE_UNAVAILABLE');}

export function localPhotoPath(key:string) {
  requireLocalDatabase();
  const root=process.env.POTATO_MEDIA_DIR;
  if(!root||!isAbsolute(root)||!validId(key)) throw unavailable();
  const fromPublic=relative(resolve('public'),root);
  if(!fromPublic.startsWith('..')&&!isAbsolute(fromPublic)) throw unavailable();
  return join(root,key+'.jpg');
}

type Store={put:(key:string,payload:Buffer,signal?:AbortSignal)=>Promise<void>;
  get:(key:string,signal?:AbortSignal)=>Promise<Buffer>;remove:(key:string)=>Promise<void>};

const local:Store={
  async put(key,payload) {
    const path=localPhotoPath(key);
    await mkdir(resolve(path,'..'),{recursive:true,mode:0o700});
    await writeFile(path,payload,{flag:'wx',mode:0o600});
  },
  get:key=>readFile(localPhotoPath(key)),
  async remove(key) {
    await unlink(localPhotoPath(key)).catch(error=>{if(error.code!=='ENOENT') throw error;});
  },
};

function hosted():Store {
  const secret=process.env.SUPABASE_STORAGE_SERVICE_KEY;
  const bucket=process.env.POTATO_MEDIA_BUCKET??'kitchen-photos';
  if(!secret||!process.env.SUPABASE_URL||!/^[a-z0-9][a-z0-9-]{0,62}$/.test(bucket)) throw unavailable();
  const origin=new URL(process.env.SUPABASE_URL);
  if(origin.protocol!=='https:') throw unavailable();
  const base=new URL('/storage/v1/',origin);
  function objectName(key:string) {
    if(!validId(key)) throw unavailable();
    return key+'.jpg';
  }
  function request(path:string,init:RequestInit={},signal?:AbortSignal) {
    const timeout=AbortSignal.timeout(5000);
    return fetch(new URL(path,base),{
      ...init,cache:'no-store',redirect:'error',signal:signal?AbortSignal.any([signal,timeout]):timeout,
      headers:{apikey:secret!,Authorization:'Bearer '+secret,...init.headers},
    });
  }
  return {
    async put(key,payload,signal) {
      const config=await request('bucket/'+bucket,{},signal);
      if(!config.ok||(await config.json()).public!==false) throw unavailable();
      const result=await request('object/'+bucket+'/'+objectName(key),{method:'POST',
        headers:{'Content-Type':'image/jpeg','Cache-Control':'no-store','x-upsert':'false'},body:new Uint8Array(payload)},signal);
      if(!result.ok) throw unavailable();
    },
    async get(key,signal) {
      const result=await request('object/authenticated/'+bucket+'/'+objectName(key),{},signal);
      if(!result.ok) throw unavailable();
      return boundedBytes(result.body,maxPhotoBytes);
    },
    async remove(key) {
      const result=await request('object/'+bucket,{method:'DELETE',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({prefixes:[objectName(key)]})});
      if(!result.ok&&result.status!==404) throw unavailable();
    },
  };
}

export function photoStorage() {
  return process.env.POTATO_MODE==='local'?local:hosted();
}

export async function storedPhoto(key:string,signal?:AbortSignal) {
  try {return await photoStorage().get(key,signal);}
  catch {throw unavailable();}
}
