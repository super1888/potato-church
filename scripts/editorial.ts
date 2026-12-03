// Run under an authorized maintenance connection. Public sessions cannot open this CLI.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {operatorDatabaseUrl} from './operator-db';
import {pool} from '../src/server/db';
import {validId, WorkError} from '../src/server/works';
import type {PoolClient} from 'pg';
import {runIntent} from '../src/server/s2-intents';

// A ruled-out proposal is a durable rejection. Connection and transaction failures
// still propagate so the same intent can recover without recording a false verdict.
async function editorialQuery(db:PoolClient,sql:string,params:string[]) {
  try { return await db.query(sql,params); }
  catch (error) {
    const statuses:Record<string,number>={INVALID_DECISION:422,INTENT_MISMATCH:409,
      ALREADY_DECIDED:409,WORK_NOT_PUBLIC:409,VERSION_CHANGED:412,WORK_NOT_FOUND:404};
    if (error instanceof Error && Object.hasOwn(statuses,error.message)) {
      throw new WorkError(statuses[error.message],error.message);
    }
    if ((error as NodeJS.ErrnoException)?.code==='P0002') throw new WorkError(404,'CASE_NOT_FOUND');
    throw error;
  }
}
async function run() {
  const local = !process.env.DATABASE_URL;
  const actor = process.env.POTATO_EDITOR_ID || (local ? '51e10000-0000-4000-9000-000000000001' : '');
  if (!validId(actor)) throw new Error('Configure POTATO_EDITOR_ID.');
  process.env.DATABASE_URL = operatorDatabaseUrl();
  if (local) {
    process.env.POTATO_MODE='local';
    process.env.POTATO_SECRET ??= readFileSync(join(process.env.POTATO_LOCAL_DIR||'.local/museum','app.secret'),'utf8');
  }
  const [action,...args]=process.argv.slice(2);
  if (action==='queue') {
    console.table((await pool().query(`select id,operation,work_id,version_id,reason,wish_report_id
      from public.editorial_cases where state='pending_independent_review' order by id`)).rows);
    console.table((await pool().query(`select r.id,r.work_id,r.reason,r.state,r.wish_id,q.dish,q.source_version_id
      from public.reports r left join public.kitchen_wishes q on q.id=r.wish_id order by r.id`)).rows);
    return;
  }
  let result;
  if (action==='resolve') {
    const [caseId,verdict,key]=args;
    if (args.length!==3 || !validId(caseId) || !validId(key) || !['approved','dismissed'].includes(verdict)) throw Error('Invalid review arguments');
    result=await runIntent(actor,key,'editorial_resolve',{caseId,verdict},async db=>{
      await editorialQuery(db,'select public.resolve_s2_editorial($1,$2,$3)',[actor,caseId,verdict]);
      return {status:200,data:{id:caseId}};
    });
  } else if(action==='wish-takedown') {
    const [reportId,key,reason]=args;
    if(args.length!==3||![reportId,key].every(validId)||!reason?.trim()||reason.trim().length>1500) throw Error('Invalid proposal arguments');
    result=await runIntent(actor,key,'editorial_request',{action,reportId,reason},async db=>{
      const row=await editorialQuery(db,'select public.request_kitchen_wish_review($1,$2,$3,$4) as id',[actor,key,reportId,reason]);
      return {status:201,data:{id:row.rows[0].id}};
    });
  } else {
    const [workId,versionId,key,reason]=args;
    if (!['feature','rewrite','takedown'].includes(action)||args.length!==4||![workId,versionId,key].every(validId)||!reason?.trim()||reason.trim().length>1500) throw Error('Invalid proposal arguments');
    result=await runIntent(actor,key,'editorial_request',{action,workId,versionId,reason},async db=>{
      const row=await editorialQuery(db,'select public.decide_s1_editorial($1,$2,$3,$4,$5,$6) as id',[actor,action,key,workId,versionId,reason]);
      return {status:201,data:{id:row.rows[0].id}};
    });
  }
  if (!result.data) {
    console.log('Operation:',result.operationId,result.status,result.code??'pending');
    if (result.status>=400) process.exitCode=1;
    return;
  }
  const state=await pool().query('select state from public.editorial_cases where id=$1',[result.data.id]);
  console.log('Review:',result.data.id,state.rows[0]?.state??'approved');
}
run().catch(e=>{
  const safe=/^(Configure POTATO_EDITOR_ID|Invalid (proposal|review) arguments|INVALID_DECISION|INTENT_MISMATCH|ALREADY_DECIDED|WORK_NOT_PUBLIC|VERSION_CHANGED|WORK_NOT_FOUND)$/;
  console.error(e instanceof Error&&safe.test(e.message)?e.message:'Editorial operation failed. Check the case, role and database.');
  process.exitCode=1;
}).finally(()=>{ if(process.env.DATABASE_URL) return pool().end(); });
