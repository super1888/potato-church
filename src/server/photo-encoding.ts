import {spawn} from 'node:child_process';
import {join} from 'node:path';
import {WorkError} from './works';

export const maxPhotoBytes=4*1024*1024;
export type EncodedPhoto={bytes:Buffer;width:number;height:number};

export async function boundedBytes(body:ReadableStream<Uint8Array>|null,limit:number) {
  if(!body) return Buffer.alloc(0);
  const reader=body.getReader();
  const chunks:Uint8Array[]=[];
  let length=0;
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done) break;
      length+=value.length;
      if(length>limit) {
        await reader.cancel().catch(()=>{});
        throw new WorkError(422,'PHOTO_TOO_LARGE');
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks,length);
  } finally {reader.releaseLock();}
}

export function encodePhoto(original:Buffer,signal?:AbortSignal):Promise<EncodedPhoto> {
  return new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,[join(process.cwd(),'src/server/photo-worker.cjs')],{
      stdio:['pipe','pipe','ignore'],windowsHide:true,signal,
      env:{NODE_ENV:'production',PATH:process.env.PATH,SystemRoot:process.env.SystemRoot,
        LD_LIBRARY_PATH:process.env.LD_LIBRARY_PATH,VIPS_CONCURRENCY:'1'},
    });
    let length=0;
    const chunks:Buffer[]=[];
    const timeout=setTimeout(()=>child.kill('SIGKILL'),8000);
    child.stdout.on('data',(data:Buffer)=>{
      length+=data.length;
      if(length>maxPhotoBytes+8) child.kill('SIGKILL');
      else chunks.push(data);
    });
    child.stdin.on('error',()=>{});
    child.once('error',()=>{clearTimeout(timeout);reject(new WorkError(503,'PHOTO_PROCESSING_INTERRUPTED'));});
    child.once('close',code=>{
      clearTimeout(timeout);
      if(code===0&&length>8&&length<=maxPhotoBytes+8) {
        const output=Buffer.concat(chunks,length);
        resolve({bytes:output.subarray(8),width:output.readUInt32BE(0),height:output.readUInt32BE(4)});
        return;
      }
      if(code===2||code===3||code===4) {
        reject(new WorkError(422,code===2?'PHOTO_FORMAT_UNSUPPORTED':code===3?'PHOTO_PIXEL_LIMIT':'PHOTO_INVALID'));
      } else reject(new WorkError(503,'PHOTO_PROCESSING_INTERRUPTED'));
    });
    child.stdin.end(original);
  });
}
