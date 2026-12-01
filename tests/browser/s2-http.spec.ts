import {randomUUID} from 'node:crypto';
import {expect,type APIRequestContext} from '@playwright/test';
import pg from 'pg';
import {requireLocalDatabase} from '../../src/server/db';
import {origin,query,test} from './support';

async function signIn(http:APIRequestContext) {
  const send=await http.post('/api/v1/auth/otp',{headers:{origin},data:{email:randomUUID()+'@example.test'}});
  expect(send.status()).toBe(202);
  const inbox=await http.get('/en/dev/inbox');
  const code=(await inbox.text()).match(/data-testid="otp-code">(\d{6})</)?.[1];
  expect(code).toMatch(/^\d{6}$/);
  expect((await http.post('/api/v1/auth/verify',{headers:{origin},data:{code}})).status()).toBe(200);
}
function write(http:APIRequestContext,method:string,path:string,data:object,conditions:Record<string,string>={},key:string=randomUUID()) {
  return http.fetch('/api/v1'+path,{method,data,headers:{origin,'Idempotency-Key':key,...conditions}});
}

test('three OTP accounts exercise intent contention, independent consent, thread controls and source withdrawal over HTTP',async({playwright,request})=>{
  const clients=await Promise.all([1,2,3].map(()=>playwright.request.newContext({baseURL:origin})));
  const [a,b,c]=clients;
  try {
    await Promise.all(clients.map(signIn));
    const published=await write(a,'POST','/works',{locale:'zh',subject:'饺子',reason:'都能下锅煮',conclusion:'饺子也是土豆',credit:'原作者甲',displayConsent:true});
    expect(published.status()).toBe(201);
    const root=(await published.json()).data;
    const path='/works/'+root.id;
    const reply={sourceVersionId:root.versionId,text:'我到午休才熟',locale:'zh',credit:'回话乙',reason:'用午休的熟回应锅里的熟',displayConsent:true};
    const key=randomUUID();
    const lock=new pg.Client({connectionString:requireLocalDatabase()});
    await lock.connect();
    let first;
    try {
      await lock.query('begin');
      await lock.query('select id from public.works where id=$1 for update',[root.id]);
      first=write(b,'POST',path+'/replies',reply,{},key);
      await expect.poll(async()=>(await query("select state from public.operation_intents where operation='reply' and intent_key=$1",[key])).rows[0]?.state).toBe('pending');
      const busy=await write(b,'POST',path+'/replies',reply,{},key);
      expect(busy.status()).toBe(202);
      expect((await write(b,'POST',path+'/replies',{...reply,text:'另一条接话'}, {},key)).status()).toBe(409);
    } finally {await lock.query('rollback');await lock.end();}
    const response=await first!;
    expect(response.status()).toBe(201);
    const line=(await response.json()).data;
    expect((await (await write(b,'POST',path+'/replies',reply,{},key)).json()).data.id).toBe(line.id);
    expect((await query('select 1 from public.reference_edges where to_version_id=$1',[root.versionId])).rowCount).toBe(1);
    const newCard=await write(b,'POST','/use-objects',{kind:'duo',sentenceVersionIds:[root.versionId,line.versionId]});
    expect(newCard.status()).toBe(201);
    const card=(await newCard.json()).data;
    const objectPath='/use-objects/'+card.useObjectId;
    expect((await c.get('/api/v1'+objectPath)).status()).toBe(404);
    const grant=(version:string,purpose:string)=>'/grants/'+version+'/'+card.useObjectId+'/'+purpose;
    const firstGrant={'If-None-Match':'*'};
    expect((await write(b,'PUT',grant(root.versionId,'display'),{state:'granted'},firstGrant)).status()).toBe(403);
    expect((await write(c,'PUT',grant(root.versionId,'display'),{state:'granted'},firstGrant)).status()).toBe(404);
    expect((await write(a,'PUT',grant(root.versionId,'display'),{state:'granted'})).status()).toBe(428);
    for(const [who,version] of [[a,root.versionId],[b,line.versionId]] as const) {
      expect((await write(who,'PUT',grant(version,'display'),{state:'granted'},firstGrant)).status()).toBe(200);
    }
    const preview=(await (await b.get('/api/v1'+objectPath)).json()).data;
    expect(preview.permissions).toEqual({display:true,export:false,ai_submit:false});
    const released=await write(b,'POST',objectPath+'/publications',{versionId:card.versionId,sentenceVersionIds:[root.versionId,line.versionId],expectedRevision:preview.revision});
    expect(released.status()).toBe(200);
    const cardSource=await request.get('/api/v1/works/'+card.cardWorkId);
    expect(cardSource.status()).toBe(200);
    const host=(await cardSource.json()).data;
    expect(host).toMatchObject({id:card.cardWorkId,useObjectId:card.useObjectId,kind:'duo'});
    expect(cardSource.headers().etag).toBe('"'+host.revision+'"');
    expect((await write(c,'POST',path+'/reactions',{...reply,kind:'challenge',reason:''})).status()).toBe(422);
    for(let n=0;n<2;n++) expect((await write(c,'POST',path+'/reactions',{kind:'agree',sourceVersionId:root.versionId})).status()).toBe(200);
    const refs=async(id:string)=>(await (await request.get('/api/v1/works/'+id+'/references')).json()).data;
    expect((await refs(root.id)).agreeCount).toBe(1);
    const before=(await query('select 1 from public.interaction_notices where work_id=$1',[root.id])).rowCount;
    const settings=await write(a,'PATCH',path+'/interaction-settings',{muteContact:true},{'If-Match':'"1"'});
    expect(settings.status()).toBe(200);
    for(const kind of ['reply','comment','challenge','repost']) {
      const route=kind==='reply'?'replies':'reactions';
      const result=await write(c,'POST',path+'/'+route,kind==='reply'?reply:{...reply,kind});
      expect(result.status()).toBe(201);
    }
    expect((await query('select 1 from public.interaction_notices where work_id=$1',[root.id])).rowCount).toBe(before);
    expect((await write(a,'PATCH',path+'/interaction-settings',{chainClosed:true,expectedRevision:(await settings.json()).data.revision})).status()).toBe(200);
    expect((await write(c,'POST',path+'/replies',reply)).status()).toBe(409);
    expect((await write(c,'POST',path+'/reactions',{...reply,kind:'repost'})).status()).toBe(409);
    expect((await write(c,'POST','/reports',{workId:root.id,reason:'请独立复核此处的依据'})).status()).toBe(201);
    expect((await write(a,'POST',path+'/withdrawals',{}, {'If-Match':'"'+root.revision+'"'})).status()).toBe(200);
    const withdrawn=await refs(root.id);
    expect(withdrawn.sourceState).toBe('withdrawn');
    expect(withdrawn.items.some((i:{workId:string})=>i.workId===line.id)).toBe(true);
    const reverse=await refs(line.id);
    expect(reverse.items[0]).toMatchObject({state:'withdrawn',text:null,credit:null,detail:null});
    const projection=await (await request.get('/api/v1/works/'+card.cardWorkId)).json();
    expect(JSON.stringify(projection)).not.toContain('原作者甲');
    expect(JSON.stringify(projection)).not.toContain('饺子也是土豆');
    expect(JSON.stringify(projection)).toContain(reply.text);
    expect((await request.get('/api/v1/works/'+line.id)).status()).toBe(200);
  } finally {await Promise.all(clients.map(client=>client.dispose()));}
});

test('operation status URLs and retries follow the current grant, public version and later retirement', async ({page,playwright}) => {
  const author=page.request;
  const responder=await playwright.request.newContext({baseURL:origin});
  try {
    await Promise.all([signIn(author),signIn(responder)]);
    const published=await write(author,'POST','/works',{
      locale:'zh',subject:'洋芋',reason:'两种叫法都来自家乡',conclusion:'名字是另一种食谱',credit:'甲',displayConsent:true,
    });
    expect(published.status()).toBe(201);
    const source=(await published.json()).data;
    const replyKey=randomUUID();
    const reply=()=>write(responder,'POST','/works/'+source.id+'/replies',{
      sourceVersionId:source.versionId,text:'我家叫山药蛋',reason:'同一种作物的本地叫法',locale:'zh',credit:'乙',displayConsent:true,
    },{},replyKey);
    const firstReply=await reply();
    expect(firstReply.status()).toBe(201);
    const line=await firstReply.json();
    const versions=[source.versionId,line.data.versionId];
    const created=await write(author,'POST','/use-objects',{kind:'duo',sentenceVersionIds:versions});
    expect(created.status()).toBe(201);
    const card=(await created.json()).data;
    const path='/use-objects/'+card.useObjectId;
    const consentPath='/grants/'+line.data.versionId+'/'+card.useObjectId+'/display';
    const createOnly={'If-None-Match':'*'};
    const grantKey=randomUUID();
    const consent=()=>write(responder,'PUT',consentPath,{state:'granted'},createOnly,grantKey);
    expect((await write(author,'PUT','/grants/'+source.versionId+'/'+card.useObjectId+'/display',{state:'granted'},createOnly)).status()).toBe(200);
    const grant=await (await consent()).json();
    const {data:preview}=await (await author.get('/api/v1'+path)).json();
    const publicationKey=randomUUID();
    const publish=()=>write(author,'POST',path+'/publications',{
      versionId:card.versionId,expectedRevision:preview.revision,sentenceVersionIds:versions,
    },{},publicationKey);
    const released=await publish();
    expect(released.status()).toBe(200);
    const publication=await released.json();
    const withdraw=await write(responder,'PUT',consentPath,{state:'withdrawn',expectedRevision:grant.data.revision});
    expect(withdraw.status()).toBe(200);

    const grantStatus=await responder.get(grant.statusUrl);
    expect(grantStatus.status()).toBe(200);
    const grantResult=(await grantStatus.json()).data.result;
    expect(grantResult).toMatchObject({state:'withdrawn',revision:2,projection:{permitted:false,publicDisplay:false}});
    expect((await (await consent()).json()).data).toEqual(grantResult);
    expect((await author.get(grant.statusUrl)).status()).toBe(404);

    const {data:currentCard}=await (await author.get('/api/v1/works/'+card.cardWorkId)).json();
    const cardStatus=await author.get(publication.statusUrl);
    const cardResult=(await cardStatus.json()).data.result;
    expect(cardResult).toMatchObject({revision:currentCard.objectRevision,workRevision:currentCard.revision,permissions:{display:false}});
    expect((await (await publish()).json()).data).toEqual(cardResult);
    const edits=await write(responder,'POST','/works/'+line.data.id+'/versions',{
      expectedRevision:line.data.revision,locale:'en',text:'A name from home',reason:'Another village name',credit:'B',displayConsent:true,
    });
    expect(edits.status()).toBe(201);
    const edited=await edits.json();
    const replyStatus=await responder.get(line.statusUrl);
    expect(replyStatus.status()).toBe(200);
    const result=(await replyStatus.json()).data.result;
    expect(result).toMatchObject({versionId:edited.data.versionId,revision:edited.data.revision,credit:'B',conclusion:'A name from home'});
    expect((await (await reply()).json()).data).toEqual(result);

    expect((await write(responder,'POST','/works/'+line.data.id+'/withdrawals',{}, {'If-Match':'"'+edited.data.revision+'"'})).status()).toBe(200);
    expect((await write(author,'POST','/works/'+card.cardWorkId+'/withdrawals',{}, {'If-Match':'"'+currentCard.revision+'"'})).status()).toBe(200);
    for (const request of [responder.get(line.statusUrl),responder.get(edited.statusUrl),author.get(publication.statusUrl),reply(),publish()]) {
      const response=await request;
      expect(response.status()).toBe(410);
      const body=await response.json();
      expect(body.error.code).toBe('WORK_WITHDRAWN');
      expect(body.data?.result).toBeUndefined();
      expect(JSON.stringify(body)).not.toMatch(/我家叫山药蛋|A name from home|名字是另一种食谱/);
    }
  } finally { await responder.dispose(); }
});
