import type {PoolClient} from 'pg';
import {pool,validId} from './db';
import {claimIntent,outcome,WorkError,type Intent,type Locale,type WorkOutcome} from './works';
import {intentDigest} from './s2-intents';
import {readInscriptionInputs,storeInscription} from './ai-card';
import {boundedCompletion,completeInscription,prepareCompletion,privateDetail,providerTimeoutMs,type ProviderResult} from './ai-provider';
import {readShrineInput,storeShrineAnswer,type ShrineMode} from './shrine';
import {MissingConditions,planShrine,shrineAnswer,shrineMessages} from './shrine-generation';
import type {BudgetConfig} from './ai-budget-admin';

type Job = {mode:'duo_inscription'|ShrineMode;locale:Locale;useObjectId:string;sentenceVersionIds:string[]};
type InputGrants = {versionId:string;grantRevision:number}[];
type Reservation = {
  operation_id:string; account_id:string; day:string; config_revision:number; model_id:string;
  reserved_tokens:string; reserved_cost_micros:string; input_price:string; output_price:string;
  max_input_tokens:number; max_output_tokens:number; input_grants:InputGrants;
};
type Options = {transport?:typeof fetch;beforeDispatch?:()=>Promise<void>;schedule?:(task:()=>Promise<void>)=>void};

function parseJob(body:Record<string,unknown>):Job {
  const {mode,locale,useObjectId,sentenceVersionIds}=body;
  if (Object.keys(body).some(k=>!['mode','locale','useObjectId','sentenceVersionIds'].includes(k)) ||
    !['duo_inscription','response','translation','recipe','fact'].includes(String(mode)) || (locale!=='zh' && locale!=='en') || typeof useObjectId!=='string' ||
    !validId(useObjectId) || !Array.isArray(sentenceVersionIds) || (mode==='duo_inscription'?sentenceVersionIds.length<2:sentenceVersionIds.length!==1) ||
    !sentenceVersionIds.every(id=>typeof id==='string' && validId(id)) ||
    new Set(sentenceVersionIds.map(id=>id.toLowerCase())).size!==sentenceVersionIds.length) throw new WorkError(422,'INVALID_AI_REQUEST');
  return {mode:mode as Job['mode'],locale,useObjectId:useObjectId.toLowerCase(),sentenceVersionIds:sentenceVersionIds.map(id=>id.toLowerCase())};
}
async function transaction<T>(fn:(db:PoolClient)=>Promise<T>):Promise<T> {
  const db=await pool().connect();
  try {
    await db.query('begin');
    const result=await fn(db);
    await db.query('commit');
    return result;
  } catch(error) {
    await db.query('rollback').catch(()=>{});
    throw error;
  } finally {db.release();}
}
const cost=(input:number,output:number,inputPrice:string,outputPrice:string)=>
  (BigInt(input)*BigInt(inputPrice)+BigInt(output)*BigInt(outputPrice)+999999n)/1000000n;
async function config(db:PoolClient) {
  const {rows:[c]}=await db.query<BudgetConfig>('select * from public.ai_budget_config where singleton for share');
  if (!c?.enabled || !c.model_id || !c.account_daily_limit || !c.max_input_tokens || !c.max_output_tokens ||
    [c.site_token_limit,c.site_cost_limit_micros,c.input_price_micros_per_million,c.output_price_micros_per_million].some(n=>BigInt(n)<=0n))
    throw new WorkError(503,'AI_BUDGET_CLOSED');
  return c;
}
const snapshot=(lines:InputGrants)=>lines.map(({versionId,grantRevision})=>({versionId,grantRevision}));
const held=async(db:PoolClient,id:string)=>(await db.query<Reservation>(
  'select *,budget_day::text as day from public.ai_reservations where operation_id=$1',[id])).rows[0];

class DailyLimit extends WorkError {
  constructor(readonly resetAt:Date) {super(429,'AI_ACCOUNT_LIMIT');}
}
async function failed(db:PoolClient,id:string,error:WorkError) {
  return (await db.query<Intent>(`update public.operation_intents set state='failed',http_status=$2,error_code=$3,
    reset_at=$4,missing_fields=$5 where id=$1 returning *`,[id,error.status,error.code,error instanceof DailyLimit?error.resetAt:null,
      error instanceof MissingConditions?error.missing:null])).rows[0];
}
async function lockIntent(db:PoolClient,id:string) {
  return (await db.query<Intent>('select *,lease_until<=clock_timestamp() as lease_expired from public.operation_intents where id=$1 for update',[id])).rows[0];
}
async function materials(db:PoolClient,actor:string,job:Job) {
  if(job.mode==='duo_inscription') {
    const lines=await readInscriptionInputs(db,actor,job.useObjectId,job.sentenceVersionIds);
    return {lines,plan:null};
  }
  const input=await readShrineInput(db,actor,job.useObjectId,job.sentenceVersionIds[0]);
  if(input.mode!==job.mode) throw new WorkError(422,'INVALID_AI_REQUEST');
  const plan=await planShrine(db,input,job.locale);
  for(const field of plan.mode==='recipe'?[plan.conditions.ingredients,plan.conditions.equipment]:
    plan.mode==='response'||plan.mode==='translation'?[plan.question]:[]) {
    if(privateDetail(field)) throw new WorkError(422,'AI_INPUT_PRIVATE');
  }
  return {lines:[input],plan};
}
function prompt(material:Awaited<ReturnType<typeof materials>>,locale:Locale,model:string,maxInput:number,maxOutput:number) {
  return material.plan ? boundedCompletion(shrineMessages(material.plan,locale),model,maxInput,maxOutput)
    : prepareCompletion(locale,material.lines,model,maxInput,maxOutput);
}

async function reserve(db:PoolClient,intent:Intent,job:Job) {
  if (await held(db,intent.id)) return; // Recover a committed, still-undispatched reservation after a lease takeover.
  const material=await materials(db,intent.account_id,job);
  const c=await config(db);
  prompt(material,job.locale,c.model_id,c.max_input_tokens,c.max_output_tokens);
  const {rows:[{day}]}=await db.query<{day:string}>("select (clock_timestamp() at time zone 'UTC')::date::text as day");
  await db.query(`insert into public.account_ai_day(account_id,budget_day) values($1,$2) on conflict do nothing`,
    [intent.account_id,day]);
  const {rows:[account]}=await db.query<{used:number;reserved:number}>(`select used,reserved from public.account_ai_day
    where account_id=$1 and budget_day=$2 for update`,[intent.account_id,day]);
  if (account.used+account.reserved>=c.account_daily_limit) {
    const midnight=new Date(day+'T00:00:00Z');
    throw new DailyLimit(new Date(midnight.getTime()+86400000));
  }

  await db.query('insert into public.site_ai_day(budget_day) values($1) on conflict do nothing',[day]);
  const {rows:[site]}=await db.query('select * from public.site_ai_day where budget_day=$1 for update',[day]);
  const tokens=BigInt(c.max_input_tokens)+BigInt(c.max_output_tokens);
  const micros=cost(c.max_input_tokens,c.max_output_tokens,c.input_price_micros_per_million,c.output_price_micros_per_million);
  if (BigInt(site.used_tokens)+BigInt(site.reserved_tokens)+tokens>BigInt(c.site_token_limit) ||
    BigInt(site.used_cost_micros)+BigInt(site.reserved_cost_micros)+micros>BigInt(c.site_cost_limit_micros))
    throw new WorkError(503,'AI_SITE_LIMIT');

  await db.query('update public.account_ai_day set reserved=reserved+1 where account_id=$1 and budget_day=$2',[intent.account_id,day]);
  await db.query(`update public.site_ai_day set reserved_tokens=reserved_tokens+$2,reserved_cost_micros=reserved_cost_micros+$3
    where budget_day=$1`,[day,tokens,micros]);
  await db.query(`insert into public.ai_reservations(operation_id,account_id,budget_day,state,config_revision,model_id,
    max_input_tokens,max_output_tokens,input_price,output_price,reserved_tokens,reserved_cost_micros,input_grants)
    values($1,$2,$3,'reserved',$4,$5,$6,$7,$8,$9,$10,$11,$12)`,[intent.id,intent.account_id,day,c.revision,c.model_id,
    c.max_input_tokens,c.max_output_tokens,c.input_price_micros_per_million,c.output_price_micros_per_million,
    tokens,micros,JSON.stringify(snapshot(material.lines))]);
}

type Bill = Extract<ProviderResult,{kind:'completed'}>;
async function closeReservation(db:PoolClient,r:Reservation,bill?:Bill) {
  const input=bill?.input ?? 0,output=bill?.output ?? 0;
  const micros=cost(input,output,r.input_price,r.output_price);
  // Always address the original UTC day, including responses that cross midnight.
  await db.query(`update public.account_ai_day set reserved=reserved-1,used=used+$3 where account_id=$1 and budget_day=$2`,
    [r.account_id,r.day,bill ? 1 : 0]);
  await db.query(`update public.site_ai_day set reserved_tokens=reserved_tokens-$2,reserved_cost_micros=reserved_cost_micros-$3,
    used_tokens=used_tokens+$4,used_cost_micros=used_cost_micros+$5 where budget_day=$1`,
    [r.day,r.reserved_tokens,r.reserved_cost_micros,input+output,micros]);
  await db.query(`update public.ai_reservations set state=$2,actual_input=$3,actual_output=$4,actual_cost_micros=$5,provider_ref=$6
    where operation_id=$1`,[r.operation_id,bill?'settled':'released',bill?.input??null,bill?.output??null,bill?micros:null,bill?.reference??null]);
}

type NextDispatch = {receipt:Intent}|{request:ReturnType<typeof prepareCompletion>;reservation:Reservation;material:Awaited<ReturnType<typeof materials>>};
async function authorizeDispatch(db:PoolClient,claim:Intent,job:Job):Promise<NextDispatch> {
  const locked=await lockIntent(db,claim.id);
  if (locked.state!=='pending' || locked.execution_generation!==claim.execution_generation) return {receipt:locked};
  const r=await held(db,claim.id);
  try {
    const material=await materials(db,claim.account_id,job);
    const {lines}=material;
    const c=await config(db);
    if (c.revision!==r.config_revision) throw new WorkError(503,'AI_BUDGET_CHANGED');
    if (lines.some((line,i)=>line.versionId!==r.input_grants[i]?.versionId || line.grantRevision!==r.input_grants[i]?.grantRevision))
      throw new WorkError(409,'AI_CONSENT_CHANGED');
    const request=prompt(material,job.locale,r.model_id,r.max_input_tokens,r.max_output_tokens);
    // Commit this marker under the source/grant locks before crossing the provider boundary.
    // An expired lease, process death or lost response can never authorize a second dispatch.
    await db.query("update public.ai_reservations set state='dispatched' where operation_id=$1",[claim.id]);
    // The deadline covers the HTTP timeout and a short window for settlement. Past it the
    // read model conservatively reports reconciliation if the dispatching process disappeared.
    await db.query(`update public.operation_intents set state='dispatching',
      lease_until=clock_timestamp()+$2::int*interval '1 millisecond' where id=$1`,[claim.id,providerTimeoutMs+10_000]);
    return {request,reservation:r,material};
  } catch(error) {
    if (!(error instanceof WorkError)) throw error;
    await closeReservation(db,r);
    return {receipt:await failed(db,claim.id,error)};
  }
}

async function finish(db:PoolClient,r:Reservation,job:Job,result:ProviderResult, sent:Awaited<ReturnType<typeof materials>>):Promise<Intent> {
  const locked=await lockIntent(db,r.operation_id);
  if (locked.state!=='dispatching') return locked;
  const exceeded=result.kind==='completed' && (result.input>r.max_input_tokens || result.output>r.max_output_tokens);
  if (result.kind==='unknown' || exceeded) {
    // Metered evidence invalidates this specific model/price envelope. Keep the held maximum
    // for reconciliation and stop new calls, preserving any later administrator revision.
    if (exceeded) await db.query(`update public.ai_budget_config set enabled=false,revision=revision+1
      where singleton and enabled and model_id=$1 and revision=$2`,[r.model_id,r.config_revision]);
    if (result.reference) await db.query('update public.ai_reservations set provider_ref=$2 where operation_id=$1',[r.operation_id,result.reference]);
    return (await db.query<Intent>("update public.operation_intents set state='reconciling' where id=$1 returning *",[r.operation_id])).rows[0];
  }
  if (result.kind==='not_called') {
    await closeReservation(db,r);
    return failed(db,r.operation_id,new WorkError(503,'AI_UPSTREAM_UNAVAILABLE'));
  }

  let versionId:string|undefined;
  let error:WorkError|undefined;
  await db.query('savepoint ai_version');
  try {
    if (!result.text) throw new WorkError(422,'AI_OUTPUT_REJECTED');
    const {lines,plan}=await materials(db,r.account_id,job);
    if (lines.some((line,i)=>line.grantRevision!==r.input_grants[i]?.grantRevision || line.versionId!==r.input_grants[i]?.versionId))
      throw new WorkError(409,'AI_CONSENT_CHANGED');
    if(plan && sent.plan) {
      // A source edit or retirement while the model was running invalidates its selection.
      if(plan.mode==='fact' && JSON.stringify(plan)!==JSON.stringify(sent.plan)) throw new WorkError(422,'AI_SOURCE_UNAVAILABLE');
      const body=shrineAnswer(plan,result.text,job.locale);
      versionId=await storeShrineAnswer(db,job.useObjectId,job.locale,plan.mode,body,r.input_grants[0]);
    } else {
      versionId=await storeInscription(db,job.useObjectId,job.locale,result.text,r.input_grants);
    }
  } catch(cause) {
    if (!(cause instanceof WorkError)) throw cause;
    await db.query('rollback to savepoint ai_version');
    error=cause;
  }
  // The provider already performed the work even if consent changed or the output was unsuitable.
  await closeReservation(db,r,result);
  if (error) return failed(db,r.operation_id,error);
  return (await db.query<Intent>(`update public.operation_intents set state='succeeded',http_status=201,result_ref=$2
    where id=$1 returning *`,[r.operation_id,{id:versionId,useObjectId:job.useObjectId,mode:job.mode}])).rows[0];
}

export async function requestInscription(actor:string,key:string|null,body:Record<string,unknown>,options:Options={}):Promise<WorkOutcome> {
  const claimed=await claimIntent(actor,key,'ai_request',intentDigest('ai_request',body));
  if ('receipt' in claimed) return outcome(claimed.receipt);
  const {claim}=claimed;
  const prepared=await transaction(async db=>{
    const locked=await lockIntent(db,claim.id);
    if (locked.state!=='pending' || locked.execution_generation!==claim.execution_generation) return {receipt:locked};
    try {
      const job=parseJob(body);
      await reserve(db,locked,job);
      return {job};
    } catch(error) {
      if (!(error instanceof WorkError)) throw error;
      return {receipt:await failed(db,claim.id,error)};
    }
  });
  if (prepared.receipt) return outcome(prepared.receipt);
  const job=prepared.job!;
  async function dispatch() {
    await options.beforeDispatch?.();
    const next=await transaction(db=>authorizeDispatch(db,claim,job));
    if ('receipt' in next) return next.receipt;
    const result=await completeInscription(next.request,options.transport);
    return transaction(db=>finish(db,next.reservation,job,result,next.material));
  }
  if (options.schedule) {
    options.schedule(async()=>{await dispatch();});
    return {status:202,operationId:claim.id,data:{id:claim.id,state:'pending'}};
  }
  return outcome(await dispatch());
}
