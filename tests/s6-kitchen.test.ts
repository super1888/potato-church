import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {after,before,test} from 'node:test';
import {mutateCommunity} from '../src/server/community';
import {getReferencedVersion} from '../src/server/community-read';
import {pool,requireLocalDatabase} from '../src/server/db';
import {createDuo} from '../src/server/grants';
import {kitchenClaim,kitchenVote} from '../src/server/kitchen';
import {kitchenSource,readKitchenWishes,readRecipeOrigin,readRecipeWish,readReproductions} from '../src/server/kitchen-read';
import {publicRecord,withdrawnSingle} from '../src/server/public-record';
import {getWork,mutateWork} from '../src/server/works';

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
  const source=await kitchenSource(pool(),root.id,root.versionId!);
  assert.equal((await readKitchenWishes(source!,cook))[0].votes,1);
  await kitchenVote(secondCook,randomUUID(),root.id,{wishId});
  assert.equal((await readKitchenWishes(source!,cook))[0].votes,2);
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
  const [wish]=await readKitchenWishes(source!,cook);
  assert.equal(wish.fulfilled,true);
  assert.deepEqual(wish.recipes.map(item=>item.workId),[accepted.data!.id]);
});
