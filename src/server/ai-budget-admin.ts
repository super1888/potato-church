import {pool} from './db';
import {grantPrecondition} from './grants';
import {runIntent} from './s2-intents';
import {WorkError} from './works';

const numericLimits = {
  account_daily_limit: '2147483647', site_token_limit: '9223372036854775807',
  site_cost_limit_micros: '9223372036854775807', input_price_micros_per_million: '9223372036854775807',
  output_price_micros_per_million: '9223372036854775807', max_input_tokens: '2147483647', max_output_tokens: '2147483647',
};
export type BudgetConfig = {
  revision:number; enabled:boolean; model_id:string;
  account_daily_limit:number; max_input_tokens:number; max_output_tokens:number;
  site_token_limit:string; site_cost_limit_micros:string;
  input_price_micros_per_million:string; output_price_micros_per_million:string;
};
const columns=['revision','enabled','model_id',...Object.keys(numericLimits)].join(',');
const authorized='exists(select 1 from public.ai_budget_admins where account_id=$1)';
export async function readBudgetForAdmin(actor:string):Promise<BudgetConfig> {
  const {rows}=await pool().query<BudgetConfig>(`select ${columns} from public.ai_budget_config
    where singleton and ${authorized}`,[actor]);
  if(!rows[0]) throw new WorkError(403,'BUDGET_ADMIN_REQUIRED');
  return rows[0];
}

function normalize(key:string,value:unknown):string|boolean {
  if(key==='enabled' && typeof value==='boolean') return value;
  if(key==='model_id' && typeof value==='string' && value.length<=256 && !/[\s\p{C}]/u.test(value)) return value;
  if(Object.hasOwn(numericLimits,key)) {
    // JSON numbers above 2^53 cannot be parsed losslessly. Accept decimal strings through bigint's full range.
    const digits=typeof value==='number'&&Number.isSafeInteger(value)?String(value):value;
    const limit=numericLimits[key as keyof typeof numericLimits];
    if(typeof digits==='string' && /^(0|[1-9][0-9]*)$/.test(digits) &&
      (digits.length<limit.length || (digits.length===limit.length && digits<=limit))) return digits;
  }
  throw new WorkError(422,'INVALID_BUDGET_FIELD');
}

export async function updateBudgetForAdmin(actor:string,key:string|null,body:Record<string,unknown>,headers=new Headers()) {
  await readBudgetForAdmin(actor); // Also guards replay after revocation of an appointment.
  const {expectedRevision,...fields}=body;
  const revision=grantPrecondition(headers,expectedRevision);
  if(revision==='create') throw new WorkError(400,'INVALID_VERSION');
  const changes=Object.entries(fields).map(([name,value])=>[name,normalize(name,value)] as const);
  if(!changes.length) throw new WorkError(422,'EMPTY_BUDGET_UPDATE');
  return runIntent(actor,key,'ai_budget_update',{revision,fields:Object.fromEntries(changes)},async db=>{
    // Only column names admitted by normalize() reach SQL. Compare the revision and recheck the appointment
    // in the same statement that acquires the config lock shared with call reservations.
    const setters=changes.map(([name],i)=>name+'=$'+(i+3));
    const updated=await db.query<{revision:number}>(`update public.ai_budget_config
      set ${setters.join(',')}, revision=revision+1 where singleton and revision=$2 and ${authorized}
      returning revision`,[actor,revision,...changes.map(([,value])=>value)]);
    if(!updated.rowCount) {
      const role=await db.query<{allowed:boolean}>(`select ${authorized} as allowed`,[actor]);
      if(!role.rows[0].allowed) throw new WorkError(403,'BUDGET_ADMIN_REQUIRED');
      throw new WorkError(412,'VERSION_CHANGED');
    }
    return {status:200,data:{id:'ai-budget',revision:updated.rows[0].revision}};
  });
}
