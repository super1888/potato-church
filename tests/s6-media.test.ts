import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,stat} from 'node:fs/promises';
import {after,before,test} from 'node:test';
import sharp from 'sharp';
import {mutateCommunity} from '../src/server/community';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createExport,readExport,readExportPage} from '../src/server/exports';
import {setGrant} from '../src/server/grants';
import {grantPhoto,photoOptions,purgeAbandonedPhotos,readPhoto,uploadPhoto,withdrawPhoto} from '../src/server/photos';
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

async function work() {
  const saved=await mutateWork(owner,randomUUID(),{kind:'publish',body:recipe});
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
});
