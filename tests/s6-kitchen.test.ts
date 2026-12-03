import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {promisify} from 'node:util';
import {mutateCommunity} from '../src/server/community';
import {getReferencedVersion} from '../src/server/community-read';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createDuo} from '../src/server/grants';
import {kitchenClaim,kitchenVote,withdrawKitchenWish} from '../src/server/kitchen';
import {readClaim,readKitchenWishes,readRecipeOrigin,readRecipeWish,readReproductions} from '../src/server/kitchen-read';
import {publicRecord,withdrawnSingle} from '../src/server/public-record';
import {getOperation,getWork,mutateWork} from '../src/server/works';

const author=randomUUID(),cook=randomUUID(),secondCook=randomUUID();
before(async()=>{
  requireLocalDatabase();
  for(const account of [author,cook,secondCook]) await pool().query('insert into auth.users(id,email) values($1,$2)',[account,account+'@example.test']);
});
after(()=>pool().end());

function recipe(name='捏褶薯泥') {
  return {kind:'personal_recipe',locale:'zh',credit:'厨房作者',displayConsent:true,
    recipe:{name,minutes:25,servings:2,ingredients:[{name:'洋芋',amount:'  一把半 / 2 oz  '}],
      steps:['刷净洋芋。','压成带颗粒的薯泥，再捏出褶。'],result:'外皮微脆，里面还热。'}};
}
function publish(actor:string,body:Record<string,unknown>,key:string=randomUUID()) {
  return mutateWork(actor,key,{kind:'publish',body});
}
async function original() {
  const result=await publish(author,{locale:'zh',subject:'包饺子',reason:'褶形相似',conclusion:'土豆也能包出褶',credit:'原作者',displayConsent:true});
  assert.equal(result.status,201);
  return result.data!;
}

test('the normal publish and version intents validate each amount and step and keep old ingredient units readable',async()=>{
  const missing=recipe();
  missing.recipe.ingredients[0].amount=' ';
  const key=randomUUID();
  const first=await publish(cook,missing,key);
  assert.equal(first.code,'RECIPE_AMOUNT_REQUIRED');
  assert.deepEqual(first.fields,{item:1});
  assert.deepEqual(await publish(cook,missing,key),first);
  const incomplete=recipe();incomplete.recipe.steps[1]='';
  const failure=await publish(cook,incomplete);
  assert.equal(failure.code,'RECIPE_STEP_REQUIRED');
  assert.deepEqual(failure.fields,{item:2});
  assert.equal((await publish(cook,{...recipe(),stampCode:'sourced_fact'})).code,'UNKNOWN_FIELD');
  const payload=recipe(),edition=await publish(cook,payload);
  assert.equal(edition.status,201);
  assert.equal(edition.data?.stampCode,'personal_recipe');
  assert.deepEqual(edition.data?.recipe?.ingredientAmounts,payload.recipe.ingredients);
  const workId=edition.data!.id,versionId=edition.data!.versionId!;
  const revision={...recipe('捏褶薯泥第二版'),expectedRevision:edition.data!.revision};
  assert.equal((await mutateCommunity(secondCook,randomUUID(),'version',workId,revision)).status,403);
  const saved=await mutateCommunity(cook,randomUUID(),'version',workId,revision);
  assert.equal(saved.status,201);
  assert.notEqual(saved.data?.versionId,versionId);
  assert.equal((await getWork(workId))?.recipe?.name,revision.recipe.name);
  const original=await getReferencedVersion(workId,versionId);
  assert.deepEqual(original?.recipe?.ingredientAmounts,payload.recipe.ingredients);
  assert.equal(original?.recipe?.result,payload.recipe.result);
  await pool().query("update public.works set state='private' where id=$1",[workId]);
  assert.equal(await publicRecord(workId),null);
  assert.equal(await getReferencedVersion(workId,versionId),null);
});

test('independent recipes pin exact sources, preserve unscored evidence, and survive source revision and withdrawal',async()=>{
  const root=await original();
  const relation={workId:root.id,versionId:root.versionId,kind:'reproduction',reason:'把原话提到的褶做了出来。'};
  const one=await publish(cook,{...recipe('土豆馅饺子'),source:relation});
  const two=await publish(secondCook,{...recipe(),source:{...relation,kind:'adaptation',reason:'用薯泥改做褶形。'}});
  assert.equal(one.status,201);
  assert.equal(two.status,201);
  assert.equal((await createDuo(cook,randomUUID(),{kind:'duo',sentenceVersionIds:[root.versionId,one.data!.versionId]})).code,
    'RELATED_SENTENCES_REQUIRED');
  const records=await readReproductions(root.id);
  assert.deepEqual(new Set(records.map(r=>r.title)),new Set(['土豆馅饺子','捏褶薯泥']));
  const {rows}=await pool().query(`select cook_id,source_author_id,source_version_id,recipe_version_id,different_author,ingredient_amounts,steps
    from public.kitchen_reproduction_evidence where source_work_id=$1`,[root.id]);
  assert.equal(rows.length,2);
  assert.ok(rows.every(row=>row.different_author&&row.source_author_id===author&&row.source_version_id===root.versionId&&row.steps.length===2));
  assert.equal((await pool().query('select 1 from public.rank_evidence where canonical_work_id=$1',[root.id])).rowCount,0);
  const changed=await mutateCommunity(author,randomUUID(),'version',root.id,{expectedRevision:root.revision,locale:'zh',
    subject:'新写法',reason:'描述另一种做法',conclusion:'只有褶相似',credit:'原作者',displayConsent:true});
  assert.equal(changed.status,201);
  const link=await readRecipeOrigin(one.data!.id,one.data!.versionId!);
  assert.equal(link?.state,'available');
  assert.ok(link?.state==='available'&&link.source.revised&&link.source.versionId===root.versionId);
  assert.ok((await readReproductions(root.id)).every(item=>item.sourceRevised));

  const withdrawal=await mutateWork(author,randomUUID(),{kind:'withdraw',id:root.id,revision:changed.data!.revision!});
  assert.equal(withdrawal.status,200);
  assert.ok(await withdrawnSingle(root.id));
  assert.equal(await publicRecord(root.id),null);
  assert.deepEqual(await readRecipeOrigin(one.data!.id,one.data!.versionId!),{state:'withdrawn'});
  assert.ok((await readReproductions(root.id)).every(item=>item.sourceWithdrawn&&item.detail===null&&item.sourceVersionId===null));
  assert.equal((await getWork(two.data!.id))?.recipe?.name,'捏褶薯泥');
});

test('parallel votes and claims deduplicate, and a claimed dish can be submitted exactly once',async()=>{
  const root=await original();
  const newWish={dish:'土豆馅饺子',sourceVersionId:root.versionId};
  const votes=await Promise.all([randomUUID(),randomUUID(),randomUUID()].map(key=>kitchenVote(cook,key,root.id,newWish)));
  const wishId=votes[0].data!.id;
  assert.ok(votes.every(vote=>vote.status===200&&vote.data?.id===wishId));
  const counts=async()=>(await readKitchenWishes(root.id,cook)).wishes[0];
  const firstWish=await counts();
  assert.equal(firstWish.state,'available');
  assert.equal(firstWish.votes,1);
  await kitchenVote(secondCook,randomUUID(),root.id,{wishId});
  const voted=await counts();
  assert.equal(voted.state,'available');
  assert.equal(voted.votes,2);
  const claims=await Promise.all([randomUUID(),randomUUID()].map(key=>kitchenClaim(cook,key,root.id,{wishId})));
  const claimId=claims[0].data!.id;
  assert.ok(claims.every(claim=>claim.status===201&&claim.data?.id===claimId));
  const planned={...recipe('土豆馅饺子'),claimId,source:{workId:root.id,versionId:root.versionId,kind:'reproduction',reason:'用土豆作馅并捏出褶。'}};
  assert.equal((await publish(secondCook,planned)).status,404);
  const key=randomUUID();
  const [first,second]=await Promise.all([publish(cook,planned,key),publish(cook,planned)]);
  const accepted=first.status===201?first:second;
  assert.equal(accepted.status,201);
  assert.equal((first.status===201?second:first).code,'CLAIM_ALREADY_FULFILLED');
  assert.equal((await readRecipeWish(accepted.data!.id))?.id,wishId);
  const wish=await counts();
  assert.equal(wish.state,'available');
  assert.equal(wish.fulfilled,true);
  assert.deepEqual(wish.recipes.map(item=>item.workId),[accepted.data!.id]);
});

test('only the wish creator can withdraw text, retaining votes, claims and independently published recipes',async()=>{
  const root=await original();
  const proposed=await kitchenVote(cook,randomUUID(),root.id,{dish:'两碟洋芋',sourceVersionId:root.versionId});
  const wishId=proposed.data!.id;
  const {rows:[row]}=await pool().query('select creator_id from public.kitchen_wishes where id=$1',[wishId]);
  assert.equal(row.creator_id,cook);
  const claimed=await kitchenClaim(cook,randomUUID(),root.id,{wishId});
  const pending=await kitchenClaim(secondCook,randomUUID(),root.id,{wishId});
  const source={workId:root.id,versionId:root.versionId,kind:'reproduction',reason:'跟随原梗做出两碟。'};
  const completed=await publish(cook,{...recipe('已做的洋芋'),source,claimId:claimed.data!.id});
  assert.equal(completed.status,201);
  const removal={wishId},key=randomUUID();
  assert.equal((await withdrawKitchenWish(secondCook,randomUUID(),root.id,removal)).status,403);
  const withdrawn=await withdrawKitchenWish(cook,key,root.id,removal);
  assert.equal(withdrawn.status,200);
  assert.deepEqual(await withdrawKitchenWish(cook,key,root.id,removal),withdrawn);
  assert.deepEqual((await readKitchenWishes(root.id,null)).wishes,[{id:wishId,state:'withdrawn',
    recipes:[{workId:completed.data!.id,title:'已做的洋芋',credit:'厨房作者'}]}]);
  assert.deepEqual(await readRecipeWish(completed.data!.id),{id:wishId,state:'withdrawn'});
  assert.equal((await getWork(completed.data!.id))?.recipe?.name,'已做的洋芋');
  assert.equal((await readClaim(cook,claimed.data!.id))?.fulfilledWorkId,completed.data!.id);
  assert.deepEqual(await readClaim(secondCook,pending.data!.id),
    {id:pending.data!.id,wishId,fulfilledWorkId:null,state:'withdrawn'});
  assert.equal((await getOperation(cook,proposed.operationId)).status,410);
  assert.equal((await getOperation(secondCook,pending.operationId)).status,410);
  assert.equal((await kitchenVote(secondCook,randomUUID(),root.id,removal)).status,404);
  assert.equal((await kitchenClaim(author,randomUUID(),root.id,removal)).status,404);
  assert.equal((await publish(secondCook,{...recipe(),source,claimId:pending.data!.id})).code,'WISH_WITHDRAWN');
  assert.equal((await pool().query('select 1 from public.kitchen_votes where wish_id=$1',[wishId])).rowCount,1);
  assert.equal((await pool().query('select 1 from public.kitchen_claims where wish_id=$1',[wishId])).rowCount,2);
});

test('wish creation is capped per account and work across versions under concurrent writes',async()=>{
  const root=await original();
  const propose=(name:string,versionId=root.versionId)=>kitchenVote(cook,randomUUID(),root.id,{dish:name,sourceVersionId:versionId});
  const first=await propose('第一道菜');
  const second=await propose('第二道菜');
  assert.equal(first.status,200);
  assert.equal(second.status,200);
  const contested=await Promise.all(['并发甲','并发乙','并发丙'].map(name=>propose(name)));
  assert.equal(contested.filter(item=>item.status===200).length,1);
  assert.equal(contested.filter(item=>item.status===429&&item.code==='WISH_CREATION_LIMIT').length,2);
  assert.equal((await propose('第四道菜')).code,'WISH_CREATION_LIMIT');
  assert.equal((await withdrawKitchenWish(cook,randomUUID(),root.id,{wishId:first.data!.id})).status,200);
  const next=await mutateCommunity(author,randomUUID(),'version',root.id,{expectedRevision:root.revision,locale:'zh',
    subject:'新原题',reason:'保留原做法',conclusion:'如今多一个褶',credit:'原作者',displayConsent:true});
  assert.equal((await propose('新版仍是第四道',next.data!.versionId)).code,'WISH_CREATION_LIMIT');
  const peerWish=await kitchenVote(secondCook,randomUUID(),root.id,{dish:'另一人提议',sourceVersionId:next.data!.versionId});
  assert.equal(peerWish.status,200);
  assert.equal((await mutateCommunity(author,randomUUID(),'settings',root.id,{expectedRevision:1,chainClosed:true})).status,200);
  assert.equal((await kitchenVote(cook,randomUUID(),root.id,{wishId:peerWish.data!.id})).status,200);
  assert.equal((await propose('另一人提议',next.data!.versionId)).data?.id,peerWish.data!.id);
  assert.equal((await kitchenVote(secondCook,randomUUID(),root.id,{dish:'关闭后的新题',sourceVersionId:next.data!.versionId})).code,'CHAIN_CLOSED');
  assert.equal((await kitchenClaim(cook,randomUUID(),root.id,{wishId:peerWish.data!.id})).code,'CHAIN_CLOSED');
  assert.equal((await pool().query('select 1 from public.kitchen_wishes where source_work_id=$1 and creator_id=$2',[root.id,cook])).rowCount,3);
});

test('wish reports share independent review and approval hides just the reported wish after revision',async()=>{
  const root=await original();
  const proposed=await kitchenVote(cook,randomUUID(),root.id,{dish:'需要复核的题面',sourceVersionId:root.versionId});
  const untouched=await kitchenVote(cook,randomUUID(),root.id,{dish:'邻近的正常题面',sourceVersionId:root.versionId});
  const body={workId:root.id,wishId:proposed.data!.id,reason:'题面需按现有规则复核'};
  const report=await mutateCommunity(secondCook,randomUUID(),'report',root.id,body);
  assert.equal(report.status,201);
  const otherWork=await original();
  assert.equal((await mutateCommunity(secondCook,randomUUID(),'report',otherWork.id,{...body,workId:otherWork.id})).status,404);
  const reviewer=randomUUID();
  await pool().query('insert into auth.users(id,email) values($1,$2)',[reviewer,reviewer+'@example.test']);
  await pool().query('insert into public.accounts(id) values($1)',[reviewer]);
  await pool().query('insert into public.editorial_reviewers(account_id) select unnest($1::uuid[])',[[author,cook,secondCook,reviewer]]);
  const editorial=promisify(execFile);
  const cli=(actor:string,...args:string[])=>editorial(process.execPath,['--import','tsx','scripts/editorial.ts',...args],
    {env:{...process.env,POTATO_EDITOR_ID:actor}});
  const proposalKey=randomUUID();
  const {stdout}=await cli(author,'wish-takedown',report.data!.id,proposalKey,'仅复核这条意愿题');
  assert.match(stdout,/pending_independent_review/);
  const review=stdout.match(/[0-9a-f-]{36}/)?.[0];
  assert.ok(review);
  assert.match((await cli(author,'queue')).stdout,new RegExp(review));
  assert.match((await cli(author,'wish-takedown',report.data!.id,proposalKey,'仅复核这条意愿题')).stdout,new RegExp(review));
  const resolve=async(actor:string)=>(await pool().query('select public.resolve_s2_editorial($1,$2,$3) as state',
    [actor,review,'approved'])).rows[0].state;
  for(const recused of [author,cook,secondCook]) assert.equal(await resolve(recused),'pending_independent_review');
  const changed=await mutateCommunity(author,randomUUID(),'version',root.id,{expectedRevision:root.revision,locale:'zh',
    subject:'修订后来源',reason:'补充一个说明',conclusion:'保留旧题的版号',credit:'原作者',displayConsent:true});
  assert.equal(changed.status,201);
  assert.match((await cli(reviewer,'resolve',review,'approved',randomUUID())).stdout,/approved/);
  const {wishes}=await readKitchenWishes(root.id,secondCook);
  assert.deepEqual(wishes.find(wish=>wish.id===proposed.data!.id),{id:proposed.data!.id,state:'withdrawn',recipes:[]});
  assert.equal(wishes.find(wish=>wish.id===untouched.data!.id)?.state,'available');
  assert.equal((await pool().query('select state from public.reports where id=$1',[report.data!.id])).rows[0].state,'reviewed');
  assert.equal((await getWork(root.id))?.versionId,changed.data?.versionId);
  assert.equal((await getOperation(cook,proposed.operationId)).status,410);
});
