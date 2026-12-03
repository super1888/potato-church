import {randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {kitchenSource,readClaim,type ReproductionKind} from './kitchen-read';
import {kitchenLimit} from './kitchen-limits';
import {parsePersonalRecipe} from './recipe';
import {runIntent} from './s2-intents';
import {appendSingleVersion} from './single-version';
import {isObject,WorkError} from './works';

type Body=Record<string,unknown>;
type Relation={workId:string;versionId:string;kind:ReproductionKind;reason:string};

function id(value:unknown,code='INVALID_SOURCE') {
  if(typeof value!=='string'||!validId(value)) throw new WorkError(422,code);
  return value.toLowerCase();
}
function only(body:Body,fields:string[]) {
  if(Object.keys(body).some(key=>!fields.includes(key))) throw new WorkError(422,'UNKNOWN_FIELD');
}
function relation(value:unknown):Relation|undefined {
  if(value===undefined) return;
  if(!isObject(value)) throw new WorkError(422,'INVALID_SOURCE');
  only(value,['workId','versionId','kind','reason']);
  if(value.kind!=='reproduction'&&value.kind!=='adaptation') throw new WorkError(422,'INVALID_REPRODUCTION_KIND');
  if(typeof value.reason!=='string'||!value.reason.trim()||value.reason.length>4000||value.reason.includes('\0'))
    throw new WorkError(422,'REPRODUCTION_REASON_REQUIRED');
  return {workId:id(value.workId),versionId:id(value.versionId),kind:value.kind,reason:value.reason};
}

export async function lockKitchenHosts(db:PoolClient,workIds:string[]) {
  const expected=[...new Set(workIds.map(workId=>workId.toLowerCase()))];
  if(!expected.every(validId)) throw new WorkError(404,'NOT_FOUND');
  const locked=await db.query('select id from public.works where id=any($1) order by id for update',[expected]);
  if(locked.rowCount!==expected.length) throw new WorkError(404,'NOT_FOUND');
}
async function requireSource(db:Pick<PoolClient,'query'>,workId:string,versionId:string,needsOpen:boolean) {
  const source=await kitchenSource(db,workId,versionId);
  if(!source) throw new WorkError(404,'NOT_FOUND');
  if(needsOpen&&source.closed) throw new WorkError(409,'CHAIN_CLOSED');
  return source;
}
async function attach(db:PoolClient,actor:string,versionId:string,source:Relation) {
  await db.query(`insert into public.reference_edges(from_version_id,to_version_id,kind,detail,author_id)
    values($1,$2,$3,$4,$5)`,[versionId,source.versionId,source.kind,source.reason,actor]);
}

export async function publishRecipe(db:PoolClient,actor:string,body:Body) {
  only(body,['kind','locale','credit','displayConsent','recipe','source','claimId']);
  const {locale,credit,recipe}=parsePersonalRecipe(body);
  const source=relation(body.source);
  const claimId=body.claimId===undefined?null:id(body.claimId,'INVALID_CLAIM');
  if(claimId&&!source) throw new WorkError(422,'INVALID_SOURCE');
  if(source) {
    await lockKitchenHosts(db,[source.workId]);
    await requireSource(db,source.workId,source.versionId,true);
  }
  if(claimId) {
    const {rows:[claim]}=await db.query<{recipe_work_id:string|null;source_work_id:string;source_version_id:string;state:string}>(`
      select c.recipe_work_id,q.source_work_id,q.source_version_id,q.state from public.kitchen_claims c
      join public.kitchen_wishes q on q.id=c.wish_id where c.id=$1 and c.account_id=$2 for update of c`,[claimId,actor]);
    if(!claim) throw new WorkError(404,'NOT_FOUND');
    if(claim.recipe_work_id) throw new WorkError(409,'CLAIM_ALREADY_FULFILLED');
    if(claim.source_work_id!==source!.workId||claim.source_version_id!==source!.versionId) throw new WorkError(422,'INVALID_SOURCE');
    if(claim.state!=='active') throw new WorkError(410,'WISH_WITHDRAWN');
  }
  const workId=randomUUID();
  await db.query('insert into public.works(id,owner_id) values($1,$2)',[workId,actor]);
  const {rows:[object]}=await db.query<{id:string}>(`insert into public.use_objects(host_work_id,owner_id,kind)
    values($1,$2,'single') returning id`,[workId,actor]);
  const result=await appendSingleVersion(db,workId,object.id,actor,'original',locale,credit,{recipe},'personal_recipe');
  if(source) await attach(db,actor,result.versionId,source);
  if(claimId) await db.query('update public.kitchen_claims set recipe_work_id=$2,recipe_version_id=$3 where id=$1',
    [claimId,workId,result.versionId]);
  return workId;
}

export function recipeSourceWork(body:Body) {
  const source=body.source;
  return body.kind==='personal_recipe'&&isObject(source)&&typeof source.workId==='string'&&validId(source.workId)
    ? source.workId.toLowerCase():null;
}

export async function reviseRecipe(db:PoolClient,actor:string,workId:string,objectId:string,previousVersion:string,body:Body) {
  only(body,['kind','locale','credit','displayConsent','recipe','source']);
  if(body.kind!=='personal_recipe') throw new WorkError(422,'RECIPE_REQUIRED');
  const {locale,credit,recipe}=parsePersonalRecipe(body);
  const source=relation(body.source);
  if(source) {
    if(source.workId===workId) throw new WorkError(422,'INVALID_SOURCE');
    await requireSource(db,source.workId,source.versionId,true);
  }
  const revised=await appendSingleVersion(db,workId,objectId,actor,'original',locale,credit,{recipe},'personal_recipe');
  if(source) await attach(db,actor,revised.versionId,source);
  else await db.query(`insert into public.reference_edges(from_version_id,to_version_id,kind,detail,author_id)
    select $1,to_version_id,kind,detail,author_id from public.reference_edges
    where from_version_id=$2 and state='active' and kind in ('reproduction','adaptation')`,[revised.versionId,previousVersion]);
  return revised;
}

export function kitchenVote(actor:string,key:string|null,workId:string,body:Body) {
  return runIntent(actor,key,'kitchen_vote',{workId,body},async db=>{
    await lockKitchenHosts(db,[workId]);
    let wishId:string;
    if(body.wishId===undefined) {
      only(body,['sourceVersionId','dish']);
      const versionId=id(body.sourceVersionId);
      const source=await requireSource(db,workId,versionId,false);
      if(typeof body.dish!=='string'||!body.dish.trim()||body.dish.length>160||body.dish.includes('\0'))
        throw new WorkError(422,'DISH_REQUIRED');
      const dish=body.dish.trim();
      const {rows:[existing]}=await db.query<{id:string;state:string}>(`select id,state from public.kitchen_wishes
        where source_version_id=$1 and dish=$2`,[versionId,dish]);
      if(existing) {
        if(existing.state!=='active') throw new WorkError(410,'WISH_WITHDRAWN');
        wishId=existing.id;
      } else {
        if(source.closed) throw new WorkError(409,'CHAIN_CLOSED');
        const {rows:[{used}]}=await db.query<{used:number}>(`select count(*)::int as used from public.kitchen_wishes
          where source_work_id=$1 and creator_id=$2`,[workId,actor]);
        if(used>=kitchenLimit('POTATO_WISHES_PER_WORK',3)) throw new WorkError(429,'WISH_CREATION_LIMIT');
        const {rows:[wish]}=await db.query<{id:string}>(`insert into public.kitchen_wishes(source_work_id,source_version_id,dish,creator_id)
          values($1,$2,$3,$4) returning id`,[workId,versionId,dish,actor]);
        wishId=wish.id;
      }
    } else {
      only(body,['wishId']);
      wishId=id(body.wishId,'INVALID_WISH');
      await requireVisibleWish(db,workId,wishId);
    }
    await db.query('insert into public.kitchen_votes(wish_id,account_id) values($1,$2) on conflict do nothing',[wishId,actor]);
    return {status:200,data:{id:wishId,workId}};
  });
}

async function getWish(db:Pick<PoolClient,'query'>,workId:string,wishId:string) {
  const {rows:[wish]}=await db.query<{source_version_id:string;dish:string;state:string;creator_id:string|null}>(
    'select source_version_id,dish,state,creator_id from public.kitchen_wishes where id=$1 and source_work_id=$2',[wishId,workId]);
  if(!wish) throw new WorkError(404,'NOT_FOUND');
  return wish;
}

export async function requireVisibleWish(db:Pick<PoolClient,'query'>,workId:string,wishId:string,needsOpen=false) {
  const wish=await getWish(db,workId,wishId);
  if(wish.state!=='active') throw new WorkError(404,'NOT_FOUND');
  await requireSource(db,workId,wish.source_version_id,needsOpen);
  return wish;
}

export function withdrawKitchenWish(actor:string,key:string|null,workId:string,body:Body) {
  return runIntent(actor,key,'kitchen_wish_withdraw',{workId,body},async db=>{
    only(body,['wishId']);
    const wishId=id(body.wishId,'INVALID_WISH');
    await lockKitchenHosts(db,[workId]);
    const wish=await getWish(db,workId,wishId);
    if(wish.creator_id!==actor) {
      await requireVisibleWish(db,workId,wishId);
      throw new WorkError(403,'OWNER_REQUIRED');
    }
    await db.query("update public.kitchen_wishes set state='withdrawn' where id=$1 and state='active'",[wishId]);
    return {status:200,data:{id:wishId,workId,state:wish.state==='moderated'?'moderated':'withdrawn'}};
  });
}

export function kitchenClaim(actor:string,key:string|null,workId:string,body:Body) {
  return runIntent(actor,key,'kitchen_claim',{workId,body},async db=>{
    only(body,['wishId']);
    const wishId=id(body.wishId,'INVALID_WISH');
    await lockKitchenHosts(db,[workId]);
    await requireVisibleWish(db,workId,wishId,true);
    const {rows:[claim]}=await db.query<{id:string}>(`insert into public.kitchen_claims(wish_id,account_id)
      values($1,$2) on conflict(wish_id,account_id) do update set wish_id=excluded.wish_id returning id`,[wishId,actor]);
    return {status:201,data:{id:claim.id,workId}};
  });
}

export async function readKitchenReceipt(actor:string,operation:string,ref:{id:string;workId?:string}) {
  if(operation==='kitchen_claim') {
    const claim=await readClaim(actor,ref.id);
    return claim?.state==='available'?{id:claim.id,workId:claim.workId,wishId:claim.wishId,fulfilled:!!claim.fulfilledWorkId}:null;
  }
  if(!ref.workId) return null;
  const db=pool(),workId=ref.workId;
  try {
    const wish=await requireVisibleWish(db,workId,ref.id);
    const {rows:[count]}=await db.query<{votes:number}>('select count(*)::int as votes from public.kitchen_votes where wish_id=$1',[ref.id]);
    return {id:ref.id,workId,dish:wish.dish,votes:count.votes};
  } catch(error) {
    if(error instanceof WorkError&&error.status===404) return null;
    throw error;
  }
}
