import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {after,before,test} from 'node:test';
import sharp from 'sharp';
import {GET as cleanup} from '../app/api/v1/maintenance/exports/route';
import {mutateCommunity} from '../src/server/community';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createExport,readExport,readExportPage} from '../src/server/exports';
import {setGrant} from '../src/server/grants';
import {grantPhoto,PhotoQuotaError,photoOptions,purgeAbandonedPhotos,readPhoto,uploadPhoto,withdrawPhoto} from '../src/server/photos';
import {localPhotoPath,photoStorage} from '../src/server/photo-storage';
import {getOperation,getWork,mutateWork} from '../src/server/works';
import {renderTickets} from '../src/server/ticket-render';
import {photoWithLocation} from './fixtures/s6-photo';

const owner=randomUUID(),outsider=randomUUID();
before(async()=>{
  requireLocalDatabase();
  for(const actor of [owner,outsider]) await pool().query('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
});
after(()=>pool().end());

const recipe={kind:'personal_recipe',locale:'zh',credit:'厨房作者',displayConsent:true,
  recipe:{name:'薯泥实做',minutes:20,servings:3,ingredients:[{name:'洋芋',amount:'2 勺'}],steps:['洗净后煮软。','用木勺压成泥。'],result:'成品湿润。'}};

async function work(publisher=owner) {
  const saved=await mutateWork(publisher,randomUUID(),{kind:'publish',body:recipe});
  assert.equal(saved.status,201);
  return {id:saved.data!.id,version:saved.data!.versionId!,object:saved.data!.useObjectId!,revision:saved.data!.revision!};
}
function submit(actor:string,id:string,versionId:string,bytes:Buffer,signal?:AbortSignal,key:string=randomUUID()) {
  return uploadPhoto(actor,key,id,versionId,new Request('http://127.0.0.1/api/v1/media',{
    method:'POST',body:new Uint8Array(bytes),headers:{'Content-Type':'image/jpeg'},signal,
  }));
}
const createHeaders=new Headers({'If-None-Match':'*'});
const revisionHeaders=(version:number)=>new Headers({'If-Match':String(version)});
async function edition(target:Awaited<ReturnType<typeof work>>,mediaIds?:string[]) {
  const {rows:[use]}=await pool().query('select revision from public.use_objects where id=$1',[target.object]);
  return {workId:target.id,useObjectId:target.object,expectedRevision:use.revision,locale:'zh',template:'museum-ticket',
    sentenceVersionIds:[target.version],...(mediaIds?{mediaIds}:{})};
}

test('private photo rejects non-owners, forgery, byte and pixel excess and isolates an interrupted upload',async()=>{
  const host=await work(),valid=await photoWithLocation();
  await assert.rejects(submit(outsider,host.id,host.version,valid),{status:404});
  assert.equal((await submit(owner,host.id,host.version,Buffer.from('<html>This is not a camera image</html>'))).code,'PHOTO_FORMAT_UNSUPPORTED');
  await assert.rejects(submit(owner,host.id,host.version,Buffer.alloc(4*1024*1024+1)),{status:422,code:'PHOTO_TOO_LARGE'});
  const oversized=await sharp({create:{width:4500,height:4500,channels:3,background:'red'}}).png().toBuffer();
  assert.ok(oversized.length<4*1024*1024);
  assert.equal((await submit(owner,host.id,host.version,oversized)).code,'PHOTO_PIXEL_LIMIT');
  const interrupted=new AbortController();interrupted.abort();
  const key=randomUUID();
  await assert.rejects(submit(owner,host.id,host.version,valid,interrupted.signal,key),{status:503,code:'PHOTO_PROCESSING_INTERRUPTED'});
  const {rows:[abandoned]}=await pool().query<{id:string;upload_id:string;object_key:string}>(`select id,upload_id,object_key from public.recipe_media
    where work_id=$1 order by created_at desc limit 1`,[host.id]);
  await assert.rejects(stat(localPhotoPath(abandoned.object_key)),{code:'ENOENT'});
  await assert.rejects(readPhoto(abandoned.id,owner,true,false),{status:404});
  // Simulate a process lost just after the private put and before committing a ready manifest.
  await photoStorage().put(abandoned.object_key,Buffer.from('orphaned sanitized bytes'));
  await pool().query("update public.recipe_media set state='processing',created_at=clock_timestamp()-interval '3 minutes' where id=$1",[abandoned.id]);
  await pool().query("update public.operation_intents set lease_until=clock_timestamp()-interval '1 second' where id=$1",[abandoned.upload_id]);
  assert.equal(await purgeAbandonedPhotos(),1);
  await assert.rejects(stat(localPhotoPath(abandoned.object_key)),{code:'ENOENT'});
  const retried=await submit(owner,host.id,host.version,valid,undefined,key);
  assert.equal(retried.status,201);
  assert.notEqual(retried.data?.id,abandoned.id);
});

test('orientation and EXIF are removed before private storage, and a withdrawn photo invalidates its ticket',async()=>{
  const host=await work(),raw=await photoWithLocation(),key=randomUUID();
  const before=await sharp(raw).metadata();
  assert.equal(before.orientation,6);
  assert.ok(before.exif?.includes(Buffer.from([0x25,0x88]))||before.exif?.includes(Buffer.from([0x88,0x25])));
  const uploaded=await submit(owner,host.id,host.version,raw,undefined,key);
  assert.equal(uploaded.status,201);
  const id=uploaded.data!.id;
  assert.equal((await submit(owner,host.id,host.version,raw,undefined,key)).data?.id,id);
  await assert.rejects(readPhoto(id,null,false,false),{status:404});
  await assert.rejects(readPhoto(id,outsider,true,false),{status:404});
  const privateView=await readPhoto(id,owner,true,false);
  const after=await sharp(privateView.bytes!).metadata();
  assert.deepEqual([after.width,after.height,after.format],[160,240,'jpeg']);
  for(const tag of ['exif','orientation','icc','iptc','xmp'] as const) assert.equal(after[tag],undefined);
  const {rows:[blob]}=await pool().query('select object_key,byte_length from public.recipe_media where id=$1',[id]);
  assert.deepEqual(await readFile(localPhotoPath(blob.object_key)),privateView.bytes!);
  assert.equal(blob.byte_length,privateView.bytes!.length);

  assert.equal((await grantPhoto(owner,randomUUID(),id,'export',{state:'granted'},createHeaders)).code,'PHOTO_REVIEW_REQUIRED');
  assert.equal((await grantPhoto(owner,randomUUID(),id,'export',{state:'granted',contentChecked:true},createHeaders)).status,200);
  assert.equal((await setGrant(owner,randomUUID(),host.version,host.object,'export',{state:'granted'},createHeaders)).status,200);
  const request=await edition(host,[id]),exportKey=randomUUID();
  const ticket=await createExport(owner,exportKey,request);
  assert.equal(ticket.status,201);
  await assert.rejects(readPhoto(id,null,false,true),{status:404});
  assert.equal((await photoOptions(host.id,host.version,null)).length,0);
  const print=await readExport(owner,ticket.data!.id);
  const page=print!.pages.find(page=>page.range.includes('成品照'));
  assert.ok(page);
  const printed=(await readExportPage(owner,ticket.data!.id,page.n))?.png;
  assert.ok(printed);
  const pixels=await sharp(printed!).raw().toBuffer();
  let red=0;
  for(let i=0;i<pixels.length;i+=3) if(pixels[i]>160&&pixels[i+1]<75&&pixels[i+2]<80) red++;
  assert.ok(red>10_000,'photo pixels were rendered into the ticket');

  assert.equal((await grantPhoto(owner,randomUUID(),id,'display',{state:'granted',contentChecked:true},createHeaders)).status,200);
  assert.equal((await readPhoto(id,null,false,true)).size,privateView.size);
  assert.equal((await photoOptions(host.id,host.version,null))[0].exportable,false);
  assert.equal((await grantPhoto(owner,randomUUID(),id,'display',{state:'withdrawn'},revisionHeaders(1))).status,200);
  await assert.rejects(readPhoto(id,null,false,false),{status:404});
  assert.ok((await readExportPage(owner,ticket.data!.id,1))?.png);
  assert.equal((await grantPhoto(owner,randomUUID(),id,'display',{state:'granted',contentChecked:true},revisionHeaders(2))).status,200);

  const drawn=Promise.withResolvers<void>(),resume=Promise.withResolvers<void>();
  const racing=createExport(owner,randomUUID(),await edition(host,[id]),new Headers(),async input=>{
    const pages=await renderTickets(input);
    drawn.resolve();
    await resume.promise;
    return pages;
  });
  await Promise.race([drawn.promise,racing.then(()=>{throw new Error('Photo renderer was never reached');})]);
  try {assert.equal((await withdrawPhoto(owner,randomUUID(),id,{},revisionHeaders(1))).status,200);}
  finally {resume.resolve();}
  const stopped=await racing;
  assert.equal(stopped.status,410);
  assert.equal((await pool().query('select 1 from public.ticket_exports where id=$1',[stopped.operationId])).rowCount,0);
  await assert.rejects(readPhoto(id,owner,true,false),{status:404});
  await assert.rejects(readPhoto(id,null,false,true),{status:404});
  await assert.rejects(stat(localPhotoPath(blob.object_key)),{code:'ENOENT'});
  assert.equal((await getOperation(owner,uploaded.operationId)).status,410);
  assert.equal((await photoOptions(host.id,host.version,null)).length,0);
  assert.equal(await readExportPage(owner,ticket.data!.id,1),null);
  assert.equal((await getOperation(owner,ticket.operationId)).status,410);
  assert.equal((await createExport(owner,exportKey,request)).status,410);
  assert.ok((await pool().query('select png from public.ticket_export_pages where export_id=$1',[ticket.operationId])).rows.every(page=>page.png===null));
  assert.equal((await getWork(host.id))?.recipe?.result,recipe.recipe.result);
  assert.equal((await createExport(owner,randomUUID(),await edition(host))).status,201);
});

test('the hosted adapter checks bucket privacy and uses server-only authenticated Storage routes',async t=>{
  const environment={POTATO_MODE:'supabase',SUPABASE_URL:'https://storage-test.example',POTATO_MEDIA_BUCKET:'kitchen-photos',
    SUPABASE_STORAGE_SERVICE_KEY:'synthetic-storage-service-key'};
  const previous=Object.entries(environment).map(([key])=>[key,process.env[key]] as const);
  t.after(()=>{for(const [key,value] of previous) if(value===undefined) delete process.env[key]; else process.env[key]=value;});
  Object.assign(process.env,environment);
  const calls:{path:string;method:string}[]=[];
  let isPublic=true;
  const bytes=Buffer.from('sanitized dummy jpeg'),key=randomUUID();
  t.mock.method(globalThis,'fetch',async (input:URL,options:RequestInit)=>{
    assert.equal(input.origin,environment.SUPABASE_URL);
    const headers=new Headers(options.headers);
    assert.equal(headers.get('authorization'),'Bearer '+environment.SUPABASE_STORAGE_SERVICE_KEY);
    assert.equal(headers.get('apikey'),environment.SUPABASE_STORAGE_SERVICE_KEY);
    assert.equal(options.redirect,'error');
    calls.push({path:input.pathname,method:options.method??'GET'});
    if(input.pathname.includes('/bucket/')) return Response.json({public:isPublic});
    if(options.method==='POST') assert.deepEqual(Buffer.from(options.body as Uint8Array),bytes);
    if(options.method==='DELETE') assert.deepEqual(JSON.parse(String(options.body)),{prefixes:[key+'.jpg']});
    return new Response(new Uint8Array(bytes));
  });
  const store=photoStorage();
  await assert.rejects(store.put(key,bytes),{status:503,code:'PHOTO_STORAGE_UNAVAILABLE'});
  assert.equal(calls.length,1);
  isPublic=false;
  await store.put(key,bytes);
  assert.deepEqual(await store.get(key),bytes);
  await store.remove(key);
  assert.deepEqual(calls.slice(2),[
    {path:'/storage/v1/object/kitchen-photos/'+key+'.jpg',method:'POST'},
    {path:'/storage/v1/object/authenticated/kitchen-photos/'+key+'.jpg',method:'GET'},
    {path:'/storage/v1/object/kitchen-photos',method:'DELETE'},
  ]);
});

test('a new recipe version leaves the old text addressable and stops old public photo and ticket URLs',async()=>{
  const host=await work();
  const uploaded=await submit(owner,host.id,host.version,await photoWithLocation());
  const photo=uploaded.data!.id;
  for(const purpose of ['display','export']) assert.equal((await grantPhoto(owner,randomUUID(),photo,purpose,
    {state:'granted',contentChecked:true},createHeaders)).status,200);
  await setGrant(owner,randomUUID(),host.version,host.object,'export',{state:'granted'},createHeaders);
  const ticket=await createExport(owner,randomUUID(),await edition(host,[photo]));
  assert.equal(ticket.status,201);
  const revised=await mutateCommunity(owner,randomUUID(),'version',host.id,{...recipe,expectedRevision:host.revision,
    recipe:{...recipe.recipe,name:'薯泥新版'}});
  assert.equal(revised.status,201);
  await assert.rejects(readPhoto(photo,null,false,false),{status:404});
  assert.equal(await readExportPage(owner,ticket.data!.id,1),null);
  assert.ok((await readPhoto(photo,owner,true,false)).bytes);
  const {rows:[old]}=await pool().query(`select object_key,private_until-clock_timestamp() between
    interval '719 hours' and interval '720 hours' as deadline from public.recipe_media where id=$1`,[photo]);
  assert.equal(old.deadline,true);
  await pool().query("update public.recipe_media set private_until=clock_timestamp()-interval '1 second' where id=$1",[photo]);
  await assert.rejects(readPhoto(photo,owner,true,false),{status:404});
  assert.equal((await getOperation(owner,uploaded.operationId)).status,410);
  assert.ok((await stat(localPhotoPath(old.object_key))).isFile());
  await purgeAbandonedPhotos();
  await assert.rejects(stat(localPhotoPath(old.object_key)),{code:'ENOENT'});
});

test('six photos fit a version, concurrent uploads reserve the last slot once, and withdrawal frees it',async()=>{
  const host=await work(),bytes=await photoWithLocation();
  const first=await Promise.all(Array.from({length:5},()=>submit(owner,host.id,host.version,bytes)));
  assert.ok(first.every(receipt=>receipt.status===201));
  const keys=[randomUUID(),randomUUID()];
  const race=await Promise.all(keys.map(key=>submit(owner,host.id,host.version,bytes,undefined,key)));
  assert.equal(race.filter(receipt=>receipt.status===201).length,1);
  assert.equal(race.filter(receipt=>receipt.status===409&&receipt.code==='PHOTO_VERSION_LIMIT').length,1);
  const winner=race.findIndex(result=>result.status===201);
  assert.equal((await submit(owner,host.id,host.version,bytes,undefined,keys[winner])).data?.id,race[winner].data?.id);
  assert.equal((await submit(owner,host.id,host.version,bytes)).code,'PHOTO_VERSION_LIMIT');
  assert.equal((await pool().query("select 1 from public.recipe_media where work_id=$1 and state='ready'",[host.id])).rowCount,6);
  assert.equal((await withdrawPhoto(owner,randomUUID(),first[0].data!.id,{},revisionHeaders(1))).status,200);
  assert.equal((await submit(owner,host.id,host.version,bytes)).status,201);
  assert.equal((await pool().query("select 1 from public.recipe_media where work_id=$1 and state='ready'",[host.id])).rowCount,6);
});

test('the thirtieth UTC upload attempt counts even on failure and concurrent attempts across works cannot exceed it',async()=>{
  const actor=randomUUID();
  await pool().query('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
  const [first,second]=await Promise.all([work(actor),work(actor)]);
  const raw=await photoWithLocation(),key=randomUUID();
  const uploaded=await submit(actor,first.id,first.version,raw,undefined,key);
  assert.equal(uploaded.status,201);
  const tooLarge=(target:typeof first)=>uploadPhoto(actor,randomUUID(),target.id,target.version,new Request('http://127.0.0.1/api/v1/media',{
    method:'POST',body:'oversized',headers:{'Content-Length':String(4*1024*1024+1)},
  }));
  for(let i=0;i<28;i++) await assert.rejects(tooLarge(first),{status:422,code:'PHOTO_TOO_LARGE'});
  const race=await Promise.allSettled([tooLarge(first),tooLarge(second)]);
  assert.equal(race.filter(result=>result.status==='rejected'&&result.reason.code==='PHOTO_TOO_LARGE').length,1);
  const limited=race.find(result=>result.status==='rejected'&&result.reason instanceof PhotoQuotaError);
  assert.ok(limited?.status==='rejected');
  assert.deepEqual([limited.reason.status,limited.reason.code],[429,'PHOTO_DAILY_LIMIT']);
  const {rows:[daily]}=await pool().query(`select attempts,((utc_day+1)::timestamp at time zone 'UTC') as reset
    from public.recipe_media_attempt_days where account_id=$1`,[actor]);
  assert.equal(daily.attempts,30);
  assert.equal(limited.reason.resetAt.toISOString(),daily.reset.toISOString());
  assert.match(limited.reason.resetAt.toISOString(),/T00:00:00\.000Z$/);
  assert.deepEqual(await submit(actor,first.id,first.version,raw,undefined,key),uploaded);
  await assert.rejects(submit(actor,second.id,second.version,raw),{status:429,code:'PHOTO_DAILY_LIMIT'});
  assert.equal((await pool().query('select 1 from public.recipe_media where work_id=$1',[second.id])).rowCount,0);
  await pool().query('update public.recipe_media_attempt_days set utc_day=utc_day-1 where account_id=$1',[actor]);
  assert.equal((await submit(actor,second.id,second.version,raw)).status,201);
});

test('failed storage deletion keeps the withdrawal committed and the authenticated maintenance route retries it',async t=>{
  const host=await work();
  const uploaded=await submit(owner,host.id,host.version,await photoWithLocation());
  const id=uploaded.data!.id;
  const {rows:[media]}=await pool().query('select object_key from public.recipe_media where id=$1',[id]);
  const path=localPhotoPath(media.object_key);
  const failure=t.mock.method(photoStorage(),'remove',async()=>{throw new Error('Simulated private storage outage');});
  const key=randomUUID();
  const withdrawn=await withdrawPhoto(owner,key,id,{},revisionHeaders(1));
  assert.equal(withdrawn.status,200);
  assert.equal(failure.mock.callCount(),1);
  assert.ok((await stat(path)).isFile());
  assert.equal((await pool().query('select 1 from public.recipe_media_deletions where object_key=$1',[media.object_key])).rowCount,1);
  await assert.rejects(readPhoto(id,owner,true,false),{status:404});
  failure.mock.restore();
  const oldSecret=process.env.CRON_SECRET;
  process.env.CRON_SECRET=randomUUID();
  t.after(()=>{if(oldSecret===undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET=oldSecret;});
  const url='http://127.0.0.1/api/v1/maintenance/exports';
  assert.equal((await cleanup(new Request(url,{headers:{Authorization:'Bearer wrong'}}))).status,404);
  assert.ok((await stat(path)).isFile());
  const cleaned=await cleanup(new Request(url,{headers:{Authorization:'Bearer '+process.env.CRON_SECRET}}));
  assert.equal(cleaned.status,200);
  assert.ok((await cleaned.json()).data.purgedMedia>=1);
  await assert.rejects(stat(path),{code:'ENOENT'});
  assert.equal((await pool().query('select 1 from public.recipe_media_deletions where object_key=$1',[media.object_key])).rowCount,0);
  assert.deepEqual(await withdrawPhoto(owner,key,id,{},revisionHeaders(1)),withdrawn);
});

test('withdrawing the work removes current and historical files after committing',async()=>{
  const host=await work(),raw=await photoWithLocation();
  assert.equal((await submit(owner,host.id,host.version,raw)).status,201);
  const newer=await mutateCommunity(owner,randomUUID(),'version',host.id,{...recipe,expectedRevision:host.revision,
    recipe:{...recipe.recipe,name:'第二版同时有成品照'}});
  assert.equal((await submit(owner,host.id,newer.data!.versionId!,raw)).status,201);
  const {rows:media}=await pool().query('select id,object_key from public.recipe_media where work_id=$1',[host.id]);
  assert.equal(media.length,2);
  assert.equal((await mutateWork(owner,randomUUID(),{kind:'withdraw',id:host.id,revision:newer.data!.revision!})).status,200);
  for(const photo of media) {
    await assert.rejects(stat(localPhotoPath(photo.object_key)),{code:'ENOENT'});
    await assert.rejects(readPhoto(photo.id,owner,true,false),{status:404});
  }
});

test('account and work data deletion preserve a durable deletion key across database cascades',async()=>{
  const bytes=await photoWithLocation();
  for(const deleteAccount of [false,true]) {
    const actor=randomUUID();
    await pool().query('insert into auth.users(id,email) values($1,$2)',[actor,actor+'@example.test']);
    const host=await work(actor);
    const upload=await submit(actor,host.id,host.version,bytes);
    assert.equal(upload.status,201);
    const {rows:[media]}=await pool().query('select id,object_key from public.recipe_media where id=$1',[upload.data!.id]);
    const db=await pool().connect();
    try {
      await db.query('begin');
      if(deleteAccount) await db.query('delete from public.operation_intents where account_id=$1',[actor]);
      else await db.query('delete from public.operation_intents where result_work_id=$1',[host.id]);
      await db.query("update public.works set state='private',current_version_id=null where id=$1",[host.id]);
      await db.query('delete from public.sentence_grants where use_object_id=$1',[host.object]);
      await db.query('delete from public.work_parts where container_version_id=$1',[host.version]);
      await db.query('delete from public.content_versions where work_id=$1',[host.id]);
      await db.query('delete from public.use_objects where id=$1',[host.object]);
      await db.query('delete from public.works where id=$1',[host.id]);
      if(deleteAccount) {
        await db.query('delete from public.accounts where id=$1',[actor]);
        await db.query('delete from auth.users where id=$1',[actor]);
      }
      await db.query('commit');
    } catch(error) {
      await db.query('rollback');
      throw error;
    } finally {db.release();}
    assert.equal((await pool().query('select 1 from public.recipe_media where id=$1',[media.id])).rowCount,0);
    assert.equal((await pool().query('select 1 from public.recipe_media_deletions where object_key=$1',[media.object_key])).rowCount,1);
    await purgeAbandonedPhotos();
    await assert.rejects(stat(localPhotoPath(media.object_key)),{code:'ENOENT'});
    assert.equal((await pool().query('select 1 from public.recipe_media_deletions where object_key=$1',[media.object_key])).rowCount,0);
    await assert.rejects(readPhoto(media.id,actor,true,false),{status:404});
  }
});

test('an upload that finishes after a cascade and cleanup registers its late object again',async t=>{
  const host=await work(),raw=await photoWithLocation(),storage=photoStorage();
  const write=storage.put;
  const waiting=Promise.withResolvers<string>(),resume=Promise.withResolvers<void>();
  t.mock.method(storage,'put',async(key:string,bytes:Buffer,signal?:AbortSignal)=>{
    waiting.resolve(key);
    await resume.promise;
    await write(key,bytes,signal);
  });
  const uploading=submit(owner,host.id,host.version,raw);
  const rejected=assert.rejects(uploading,{status:404});
  let objectKey:string;
  try {
    objectKey=await Promise.race([waiting.promise,uploading.then(()=>{throw new Error('No upload was reserved');})]);
    await pool().query(`delete from public.operation_intents where id=(select upload_id from public.recipe_media where object_key=$1)`,
      [objectKey]);
    const {rows:[queued]}=await pool().query('select delete_after>clock_timestamp() as delayed from public.recipe_media_deletions where object_key=$1',[objectKey]);
    assert.equal(queued.delayed,true);
    await pool().query("update public.recipe_media_deletions set delete_after=clock_timestamp()-interval '1 second' where object_key=$1",[objectKey]);
    await purgeAbandonedPhotos();
    assert.equal((await pool().query('select 1 from public.recipe_media_deletions where object_key=$1',[objectKey])).rowCount,0);
  } finally {resume.resolve();}
  await rejected;
  assert.ok((await stat(localPhotoPath(objectKey))).isFile());
  assert.equal((await pool().query('select 1 from public.recipe_media_deletions where object_key=$1',[objectKey])).rowCount,1);
  await purgeAbandonedPhotos();
  await assert.rejects(stat(localPhotoPath(objectKey)),{code:'ENOENT'});
});
