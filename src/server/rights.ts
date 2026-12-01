import {createHmac} from 'node:crypto';
import {pool} from './db';
import {validId} from './works';
export async function lodgeRequest(account:string, key:string, kind:string, decisionId?:string) {
  if (!['access','withdraw','delete','editorial_review'].includes(kind) || !validId(key)) return {status:422};
  const review = kind === 'editorial_review';
  if (review && (!decisionId || !validId(decisionId))) return {status:422};
  if (!review && decisionId) return {status:422};
  if (review) {
    const eligible = await pool().query(`select 1 from public.editorial_decisions d join public.works w on d.work_id=w.id
      where d.id=$1 and w.owner_id=$2 and d.operation='takedown'`, [decisionId,account]);
    if (!eligible.rowCount) return {status:404};
  }
  const secret=process.env.POTATO_SECRET;
  if (!secret) throw new Error('Missing server secret');
  const digest=createHmac('sha256',secret).update('rights:'+kind+(review?':'+decisionId:'')).digest('hex');
  const receipt=await pool().query<{id:string}>(`
    insert into public.operation_intents(account_id,operation,intent_key,digest,state,http_status,rights_kind,rights_received_at,rights_editorial_decision_id)
    values ($1,'rights',$2,$3,'succeeded',201,$4,now(),$5)
    on conflict(account_id,operation,intent_key) do update set intent_key=excluded.intent_key
      where operation_intents.digest=excluded.digest returning id`,[account,key,digest,kind,decisionId || null]);
  return receipt.rowCount ? {status:201,id:receipt.rows[0].id} : {status:409};
}

export async function hasReceipt(account:string, receipt:string) {
  if (!validId(receipt)) return false;
  const result=await pool().query("select 1 from public.operation_intents where operation='rights' and account_id=$1 and id=$2",[account,receipt]);
  return Boolean(result.rowCount);
}
