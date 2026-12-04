import {personalRecipe,type PersonalRecipe} from './recipe';
import {isOfficialByline} from './official-ai';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { pool, validId } from './db';
import { readInscriptionResult } from './ai-card';
import { getShrineByWork, readShrineResult } from './shrine';
import { getDuoByWork, getGrantResult } from './grant-reads';
import type { LocalFact } from './local-facts';
export { validId } from './db';

export type Locale = 'zh' | 'en';
export type Work = {
  id: string; ownerId: string; revision: number; versionId: string; useObjectId: string;
  originalVersionId: string; originalLocale: Locale; originalCredit: string;
  locale: Locale; stampCode: string; isAi: boolean; contentKind: string;
  subject: string; reason: string; conclusion: string; credit: string; recipe?:PersonalRecipe; fact?:LocalFact;
};
export type Submission = Pick<Work, 'locale' | 'subject' | 'reason' | 'conclusion' | 'credit'> & {
  displayConsent: true;
};

type ErrorFields=Record<string,string|number|boolean>;

export class WorkError extends Error {
  constructor(readonly status: number, readonly code: string, readonly fields?:ErrorFields, readonly resetAt?:Date) { super(code); }
}
export function isObject(input: unknown): input is Record<string, unknown> {
  return input !== null && typeof input === 'object' && !Array.isArray(input);
}
export function parseSubmission(input: unknown): Submission {
  if (!isObject(input)) throw new WorkError(400, 'INVALID_BODY');
  const allowed = ['locale', 'subject', 'reason', 'conclusion', 'credit', 'displayConsent'];
  if (Object.keys(input).some(k => !allowed.includes(k))) throw new WorkError(422, 'UNKNOWN_FIELD');
  if (input.locale !== 'zh' && input.locale !== 'en') throw new WorkError(422, 'INVALID_LOCALE');
  if (input.displayConsent !== true) throw new WorkError(422, 'DISPLAY_CONSENT_REQUIRED');
  const field = (name: string, max: number) => {
    const value = input[name];
    if (typeof value !== 'string' || !value.trim() || value.length > max || value.includes('\0')) {
      throw new WorkError(422, 'INVALID_' + name.toUpperCase());
    }
    return value.trim();
  };
  const credit=field('credit',120);
  if (isOfficialByline(credit)) throw new WorkError(422,'RESERVED_BYLINE');
  return { locale: input.locale, subject: field('subject', 500), reason: field('reason', 4000),
    conclusion: field('conclusion', 2000), credit, displayConsent: true };
}

function signature(value: string): string {
  const secret = process.env.POTATO_SECRET;
  if (!secret) throw new Error('POTATO_SECRET is not configured.');
  return createHmac('sha256', secret).update(value).digest('hex');
}

// Both the original and the selected translation need a live display grant.
const publicWork = `
  select w.id, w.owner_id as "ownerId", w.revision, u.id as "useObjectId",
    orig.id as "originalVersionId", orig.locale as "originalLocale", orig.credit as "originalCredit",
    shown.id as "versionId", shown.locale, shown.stamp_code as "stampCode", shown.is_ai as "isAi", shown.content_kind as "contentKind",
    coalesce(shown.body->>'subject', shown.body->>'text') as subject, coalesce(shown.body->>'reason', '') as reason,
    coalesce(shown.body->>'conclusion', shown.body->>'text', shown.body#>>'{recipe,name}',shown.body#>>'{fact,title}') as conclusion, shown.credit
  from public.works w
  join public.use_objects u on u.host_work_id = w.id and u.kind = 'single'
  join public.content_versions orig on orig.id = w.current_version_id
  join public.sentence_grants og on og.sentence_version_id = orig.id and og.use_object_id = u.id
    and og.purpose = 'display' and og.state = 'granted'
  join lateral (
    select v.* from public.content_versions v
    join public.work_parts item on item.container_version_id=v.id and item.position=1 and item.sentence_version_id=v.id
    join public.sentence_grants g on g.sentence_version_id = v.id and g.use_object_id = u.id
      and g.purpose = 'display' and g.state = 'granted'
    where v.id = orig.id or (v.source_version_id = orig.id and v.locale = $1)
    order by (v.id = orig.id) asc, v.seq desc limit 1
  ) shown on true
  where w.state = 'published' and orig.author_kind = 'human' and shown.stamp_code=orig.stamp_code`;

export async function getWork(id: string, locale?: string): Promise<Work | null> {
  if (!validId(id)) return null;
  const result = await pool().query<Work & {recipeBody:unknown;factBody:LocalFact|null}>(`
    select p.*, case when p."stampCode"='personal_recipe' then v.body->'recipe' end as "recipeBody",
      case when p."stampCode"='sourced_fact' then v.body->'fact' end as "factBody"
    from (${publicWork} and w.id=$2 and orig.stamp_code in ('fiction','personal_recipe','sourced_fact')) p
    join public.content_versions v on v.id=p."versionId"`, [locale ?? null, id]);
  if (!result.rows.length) return null;
  const {recipeBody,factBody,...work}=result.rows[0];
  if (work.stampCode==='personal_recipe') {
    const recipe=personalRecipe(recipeBody);
    return recipe?{...work,subject:work.subject??'',recipe}:null;
  }
  if(work.stampCode==='sourced_fact') {
    const approval=await pool().query('select 1 from public.local_fact_editions where version_id=$1 and approved_at is not null',[work.versionId]);
    return factBody&&approval.rowCount?{...work,subject:work.subject??'',fact:factBody}:null;
  }
  return work;
}

export async function getFeaturedWorks(locale?: string): Promise<Work[]> {
  const result = await pool().query<Work>(publicWork + `
    and orig.stamp_code='fiction' and exists (select 1 from public.rank_evidence e where e.canonical_work_id = w.id
                and e.source_kind = 'featured' and e.status = 'accepted' and e.source_version_id = orig.id)
    order by w.id limit 50`, [locale ?? null]);
  return result.rows;
}

type Cursor = { locale: string; last: string; id: string; expiry: number };
function readCursor(token: string, locale: string): Cursor {
  try {
    const [payload, mac, extra] = token.split('.');
    if (extra !== undefined || mac?.length !== 64 || !payload || payload.length > 1000) throw Error();
    const actual = Buffer.from(mac);
    const expected = Buffer.from(signature('page:' + payload));
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) throw Error();
    const cursor = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (cursor.locale !== locale || !validId(cursor.id) || typeof cursor.last !== 'string' ||
        !Number.isFinite(cursor.expiry) || cursor.expiry <= Date.now()) throw Error();
    return cursor;
  } catch { throw new WorkError(400, 'INVALID_CURSOR'); }
}

export async function listWorks(locale: string, limit: number, token?: string) {
  if (locale && locale !== 'en' && locale !== 'zh') throw new WorkError(400, 'INVALID_LOCALE');
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new WorkError(400, 'INVALID_LIMIT');
  const cursor = token ? readCursor(token, locale) : null;
  // The row-value boundary keeps new publications ahead of subsequent pages. Preserve PG microseconds.
  const result = await pool().query<Work & { orderedAt: string }>(`
    select p.*, to_char(w.published_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as "orderedAt"
    from (${publicWork} and orig.stamp_code='fiction') p join public.works w on w.id = p.id
    where $2::timestamptz is null or (w.published_at, w.id) < ($2, $3::uuid)
    order by w.published_at desc, w.id desc limit $4`, [locale || null, cursor?.last, cursor?.id, limit + 1]);
  const rows = result.rows.slice(0, limit);
  let nextCursor: string | null = null;
  if (result.rows.length > limit) {
    const last = rows[rows.length - 1];
    const payload = Buffer.from(JSON.stringify({ last: last.orderedAt, id: last.id, locale,
      expiry: cursor?.expiry ?? Date.now() + 86400000 })).toString('base64url');
    nextCursor = payload + '.' + signature('page:' + payload);
  }
  return { items: rows.map(({ orderedAt: _time, ...work }) => work), nextCursor };
}

type Action = { kind: 'publish'; body: Record<string, unknown> } | { kind: 'withdraw'; id: string; revision: number | null };
export type Intent = {
  export_request?:import('./export-inputs').Selection;
  id: string; account_id: string; operation: string; digest: string;
  envelope_fields?:ErrorFields|null; lease_expired?:boolean; state: 'pending' | 'dispatching' | 'reconciling' | 'succeeded' | 'failed'; reset_at:Date|null; missing_fields?:string[]|null; execution_generation: number;
  http_status: number | null; error_code: string | null; result_work_id: string | null; result_ref: WorkOutcome['data'] | null;
};
export type WorkOutcome = {
  status: number; operationId: string;
  data?: Partial<Work> & {
    id:string; workId?:string; cardWorkId?:string; state?:string; sharePath?:string;
    mode?:string; purpose?:string; objectRevision?:number; workRevision?:number; permissions?:Record<string,boolean>;
    disputeIds?:string[]; disputeSkipped?:'quota'; disputeResetAt?:string; relatedClosed?:number;
  };
  fields?:ErrorFields; code?: string; resetAt?:string; missingFields?:string[];
};

function receiptState(intent:Intent) {
  if (intent.state==='dispatching') return intent.lease_expired ? 'reconciling' : 'pending';
  return intent.state;
}

export async function outcome(intent: Intent): Promise<WorkOutcome> {
  const operationId = intent.id;
  const state=receiptState(intent);
  if(intent.operation==='export'&&intent.export_request&&state!=='succeeded') {
    const {exportRequestFailure}=await import('./exports');
    const current=await exportRequestFailure(intent.account_id,intent.export_request);
    if(current&&(state==='pending'||current.status===410||current.status===404||intent.error_code==='EXPORT_ENVELOPE')) {
      return {status:current.status,code:current.code,operationId};
    }
  }
  if (state === 'pending') return intent.operation==='ai_request'
    ? {status:202,operationId,data:{id:operationId,state:'pending'}} : {status:202,operationId};
  if (state === 'reconciling') return {status:202,operationId,data:{id:operationId,state:'reconciling'}};
  if (intent.state === 'failed') return {status:intent.http_status!,operationId,code:intent.error_code!,
    ...(intent.envelope_fields?{fields:intent.envelope_fields}:{}),
    ...(intent.missing_fields ? {missingFields:intent.missing_fields} : {}),
    ...(intent.reset_at ? {resetAt:intent.reset_at.toISOString()} : {})};
  const ref = intent.result_ref;
  if((intent.operation==='publish'||intent.operation==='version')&&ref?.stampCode==='sourced_fact') {
    const {readFactSubmission}=await import('./local-facts');
    const current=await readFactSubmission(intent.account_id,ref);
    return current?{status:intent.http_status!,operationId,data:current}:{status:410,operationId,code:'WORK_WITHDRAWN'};
  }
  if((intent.operation==='kitchen_vote'||intent.operation==='kitchen_claim')&&ref) {
    const {readKitchenReceipt}=await import('./kitchen');
    const current=await readKitchenReceipt(intent.account_id,intent.operation,ref);
    return current?{status:intent.http_status!,operationId,data:current}:{status:410,operationId,code:'WORK_WITHDRAWN'};
  }
  if(['photo_upload','photo_grant','photo_withdraw'].includes(intent.operation)&&ref) {
    const {readPhotoReceipt}=await import('./photos');
    const current=await readPhotoReceipt(intent.account_id,intent.operation,ref);
    return current?{status:intent.http_status!,operationId,data:current}:{status:410,operationId,code:'WORK_WITHDRAWN'};
  }
  if (intent.operation==='export' && ref) {
    const {readExport}=await import('./exports');
    try {
      const ticket=await readExport(intent.account_id,ref.id);
      return ticket ? {status:201,operationId,data:ticket} : {status:410,operationId,code:'WORK_WITHDRAWN'};
    } catch(error) {
      if(error instanceof WorkError&&error.code==='EXPORT_EXPIRED') return {status:410,operationId,code:error.code};
      throw error;
    }
  }
  if (intent.operation==='ai_request' && ref?.useObjectId) {
    const data=ref.mode && ref.mode!=='duo_inscription'
      ? await readShrineResult(intent.account_id,ref.useObjectId,ref.id)
      : await readInscriptionResult(intent.account_id,ref.useObjectId,ref.id);
    return data ? {status:201,operationId,data} : {status:410,operationId,code:'WORK_WITHDRAWN'};
  }
  if (intent.operation === 'set_grant' && ref) {
    const data = await getGrantResult(intent.account_id,ref.id);
    return data ? {status:200,operationId,data} : {status:404,operationId,code:'NOT_FOUND'};
  }
  if (intent.operation==='publish_shrine' && ref) {
    const shrine=await getShrineByWork(ref.id);
    return shrine?{status:200,operationId,data:{id:ref.id,workId:ref.id,useObjectId:shrine.id,
      versionId:shrine.versionId,revision:shrine.revision,workRevision:shrine.workRevision,sharePath:ref.sharePath}}:
      {status:410,operationId,code:'WORK_WITHDRAWN'};
  }
  if (intent.operation === 'publish_duo' && ref) {
    const card = await getDuoByWork(ref.id,null);
    if (!card) return {status:410,operationId,code:'WORK_WITHDRAWN'};
    // The publication endpoint's precondition follows the use object. Work withdrawal uses the host revision.
    return {status:200,operationId,data:{
      id:card.cardWorkId,workId:card.cardWorkId,cardWorkId:card.cardWorkId,useObjectId:card.id,
      versionId:card.versionId,revision:card.revision,objectRevision:card.revision,
      workRevision:card.workRevision,permissions:card.permissions,sharePath:ref.sharePath,
    }};
  }
  const authoredWork = intent.operation==='reply' || intent.operation==='version' ||
    (intent.operation==='reaction' && intent.http_status===201);
  if (ref && !authoredWork) return {status:intent.http_status!,operationId,data:ref};
  if (intent.operation === 'rights') return {status:201, operationId, data:{id:operationId,state:'received'}};
  if (intent.operation === 'withdraw') {
    const id = intent.result_work_id!;
    const {rows} = await pool().query<{state:string; revision:number}>('select state, revision from public.works where id=$1', [id]);
    return { status: 200, operationId, data: { id, state: rows[0].state, revision: rows[0].revision } };
  }
  const data = await getWork(ref?.id ?? intent.result_work_id!);
  if(intent.operation==='publish'&&intent.result_work_id&&(!data||data.fact)) {
    const {readFirstFactSubmission}=await import('./local-facts');
    const submission=await readFirstFactSubmission(intent.account_id,intent.result_work_id);
    if(submission) return {status:201,operationId,data:submission};
  }
  if (!data) return { status: 410, operationId, code: 'WORK_WITHDRAWN' };
  return { status: 201, operationId, data: { ...data, ...(authoredWork ? {workId:data.id} : {}), sharePath: '/' + data.originalLocale + '/works/' + data.id } };
}

export async function getOperation(account: string, id: string) {
  if (!validId(id)) throw new WorkError(404, 'NOT_FOUND');
  const { rows } = await pool().query<Intent & { retryable: boolean }>(`
    select *, lease_until<=clock_timestamp() as lease_expired,
      state='pending' and lease_until<=clock_timestamp() as retryable
    from public.operation_intents where id=$1 and account_id=$2`, [id, account]);
  if (!rows[0]) throw new WorkError(404, 'NOT_FOUND');
  const current = await outcome(rows[0]);
  return { operationId: id, operation: rows[0].operation, state: receiptState(rows[0]), status: current.status, result: current.data, code: current.code, fields:current.fields, resetAt:current.resetAt, missingFields:current.missingFields, retryable: rows[0].retryable };
}

async function applyAction(client: PoolClient, account: string, action: Action): Promise<string> {
  if (action.kind === 'publish') {
    await client.query('insert into public.accounts(id) values ($1) on conflict (id) do nothing', [account]);
    if(action.body.kind==='personal_recipe') {
      const {publishRecipe}=await import('./kitchen');
      return publishRecipe(client,account,action.body);
    }
    const {locale, subject, reason, conclusion, credit} = parseSubmission(action.body);
    const id = randomUUID();
    await client.query('select public.create_s1_work($1,$2,$3,$4,$5,$6,$7)', [id, account, locale, subject, reason, conclusion, credit]);
    return id;
  }
  const { rows } = await client.query('select state, revision from public.works where id=$1 and owner_id=$2 for update', [action.id, account]);
  if (!rows[0]) throw new WorkError(404, 'NOT_FOUND');
  if (action.revision === null) throw new WorkError(428, 'VERSION_REQUIRED');
  if (action.revision !== rows[0].revision) throw new WorkError(412, 'VERSION_CHANGED');
  if (!['published', 'moderated'].includes(rows[0].state)) throw new WorkError(409, 'STATE_CONFLICT');
  await client.query(`update public.sentence_grants g set state='withdrawn', revision=g.revision+1
    from public.use_objects u where u.host_work_id=$1 and u.kind='single' and u.id=g.use_object_id
      and g.speaker_id=$2 and g.purpose='display' and g.state='granted'`, [action.id,account]);
  await client.query("update public.works set state='withdrawn', revision=revision+1 where id=$1", [action.id]);
  return action.id;
}

function publicationFingerprint(body: Record<string, unknown>): unknown[] {
  const fields = ['locale', 'subject', 'reason', 'conclusion', 'credit', 'displayConsent'];
  const values = fields.map(field => {
    const value = body[field];
    return typeof value === 'string' && field !== 'locale' ? value.trim() : value;
  });
  const extras = Object.keys(body).filter(key => !fields.includes(key)).sort().map(key => [key, body[key]]);
  return ['publish', ...values, ...extras];
}

export async function mutateWork(account: string, key: string | null, action: Action): Promise<WorkOutcome> {
  if (!key || !/^[A-Za-z0-9_.:-]{1,128}$/.test(key)) throw new WorkError(400, 'INVALID_INTENT_KEY');
  let recipe=false;
  if (action.kind === 'withdraw') {
    if (!validId(action.id)) throw new WorkError(404, 'NOT_FOUND');
    const {rows:[target]} = await pool().query<{owned:boolean;kind:string|null;public_duo:boolean;recipe:boolean}>(`
      select w.owner_id=$2 as owned,u.kind,w.state='published' and p.use_object_id is not null as public_duo,
        coalesce(v.stamp_code='personal_recipe',false) as recipe
      from public.works w left join public.use_objects u on u.host_work_id=w.id
      left join public.content_versions v on v.id=w.current_version_id
      left join public.publications p on u.kind='duo' and p.use_object_id=u.id
      where w.id=$1`, [action.id, account]);
    if (!target?.owned) {
      if (target?.public_duo || (target?.kind==='single' && await getWork(action.id)) ||
          (target?.kind==='shrine' && await getShrineByWork(action.id))) throw new WorkError(403, 'OWNER_REQUIRED');
      throw new WorkError(404, 'NOT_FOUND');
    }
    recipe=target.recipe;
  }
  // Canonicalize only representation. Validate required fields after a matching intent has been resolved.
  const digest = action.kind==='publish'&&action.body.kind==='personal_recipe'
    ? (await import('./s2-intents')).intentDigest('publish_recipe',action.body)
    : signature(JSON.stringify(action.kind==='withdraw'?['withdraw',action.id,action.revision]:publicationFingerprint(action.body)));
  const result=await executeIntent(account, key, action.kind, digest, async client => {
    if(action.kind==='publish'&&action.body.kind==='sourced_fact') {
      await client.query('insert into public.accounts(id) values ($1) on conflict (id) do nothing',[account]);
      const {submitLocalFact}=await import('./local-facts');
      return {status:201,workId:(await submitLocalFact(client,account,action.body)).id};
    }
    return {status:action.kind==='publish'?201:200,workId:await applyAction(client,account,action)};
  });
  if(action.kind==='withdraw'&&recipe&&result.status===200) {
    const {deleteQueuedPhotos}=await import('./photos');
    await deleteQueuedPhotos({workId:action.id}).catch(()=>{console.error('Could not drain withdrawn recipe photos.');});
  }
  return result;
}

type IntentEffect = {status:200|201; workId?:string; ref?: {id:string; [field:string]:unknown}};

export function requireIntentKey(key:string|null): asserts key is string {
  if (!key || !/^[A-Za-z0-9_.:-]{1,128}$/.test(key)) throw new WorkError(400, 'INVALID_INTENT_KEY');
}

export async function intentByKey(db:Pick<PoolClient,'query'>,account:string,operation:string,key:string,digest:string) {
  const {rows:[previous]}=await db.query<Intent>(`select *,lease_until<=clock_timestamp() as lease_expired
    from public.operation_intents where account_id=$1 and operation=$2 and intent_key=$3`,[account,operation,key]);
  if(previous&&previous.digest!==digest) throw new WorkError(409,'INTENT_MISMATCH');
  return previous;
}

export async function lockExportQuota(db:PoolClient,account:string) {
  await db.query("select pg_advisory_xact_lock(hashtextextended('ticket-export:' || $1::uuid::text, 0))",[account]);
}

export async function claimIntent(account:string,key:string|null,operation:string,digest:string,leaseSeconds=10,
  db:Pick<PoolClient,'query'>=pool()):Promise<{claim:Intent}|{receipt:Intent}> {
  requireIntentKey(key);
  const identity = [account, operation, key];
  const inserted = await db.query<Intent>(`
    insert into public.operation_intents(account_id,operation,intent_key,digest,lease_until)
    values ($1,$2,$3,$4,clock_timestamp()+$5::integer*interval '1 second')
    on conflict (account_id,operation,intent_key) do nothing returning *`, [...identity,digest,leaseSeconds]);
  let claim = inserted.rows[0];
  if (!claim) {
    const previous=await intentByKey(db,account,operation,key,digest);
    if(!previous) throw new WorkError(404,'NOT_FOUND');
    if (previous.state !== 'pending') return {receipt:previous};
    const takeover = await db.query<Intent>(`with idle as (
      select id from public.operation_intents where id=$1 and state='pending' and lease_until<=clock_timestamp()
      for update skip locked
    ) update public.operation_intents i set execution_generation=i.execution_generation+1,
      lease_until=clock_timestamp()+$2::integer*interval '1 second' from idle where i.id=idle.id returning i.*`, [previous.id,leaseSeconds]);
    claim = takeover.rows[0];
    if (!claim) return {receipt:previous};
  }

  return {claim};
}

// The claim is visible before the business transaction begins. A failed business check
// rolls back its writes to the savepoint while retaining the idempotent rejection.
export async function executeIntent(account:string, key:string|null, operation:string, digest:string,
  apply:(client:PoolClient)=>Promise<IntentEffect>):Promise<WorkOutcome> {
  const result=await claimIntent(account,key,operation,digest);
  if ('receipt' in result) return outcome(result.receipt);
  return completeIntent(result.claim,apply);
}

export async function completeIntent(claim:Intent,apply:(client:PoolClient)=>Promise<IntentEffect>):Promise<WorkOutcome> {
  const client = await pool().connect();
  let completed: Intent;
  try {
    await client.query('begin');
    // Release of an expired export slot and completion of that claim serialize
    // on the account, even when the new request uses a different intent key.
    if(claim.operation==='export') await lockExportQuota(client,claim.account_id);
    // A replacement generation cannot pass this lock while business effects are still committing.
    const locked = (await client.query<Intent>(`select *,lease_until<=clock_timestamp() as lease_expired
      from public.operation_intents where id=$1 for update`, [claim.id])).rows[0];
    if(!locked) throw new WorkError(404,'NOT_FOUND');
    if (locked.state !== 'pending' || locked.execution_generation !== claim.execution_generation ||
      ((claim.operation==='export'||claim.operation==='photo_upload')&&locked.lease_expired)) {
      await client.query('rollback');
      return outcome(locked);
    }
    await client.query('savepoint operation_effect');
    let effect: IntentEffect | undefined;
    let failure: WorkError | undefined;
    try { effect = await apply(client); }
    catch (error) {
      if (!(error instanceof WorkError)) throw error;
      await client.query('rollback to savepoint operation_effect');
      failure = error;
    }
    // Touch optional metadata columns only when the failure has a value to save.
    const fields=failure?.fields;
    const resetAt=failure?.resetAt;
    completed = (await client.query<Intent>(`update public.operation_intents set state=$2, result_work_id=$3,
      http_status=$4, error_code=$5, result_ref=$6 ${fields?',envelope_fields=$7':''}
      ${resetAt?',reset_at=$'+(fields?8:7):''} where id=$1 returning *`, [claim.id,
      failure ? 'failed' : 'succeeded', effect?.workId ?? null, failure?.status ?? effect!.status,
      failure?.code ?? null, effect?.ref ?? null,...(fields?[fields]:[]),...(resetAt?[resetAt]:[])])).rows[0];
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  } finally { client.release(); }
  return outcome(completed);
}
