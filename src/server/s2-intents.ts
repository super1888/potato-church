import {createHmac} from 'node:crypto';
import type {PoolClient} from 'pg';
import {executeIntent, isObject, type WorkOutcome} from './works';

// Use ordered object entries for the digest. JSON arrays retain their order and type.
function canonical(value:unknown):unknown {
  if (Array.isArray(value)) return ['array', value.map(canonical)];
  if (isObject(value)) return ['object', Object.keys(value).sort().map(key => [key,canonical(value[key])])];
  return value;
}

export function intentDigest(operation:string,input:unknown) {
  const secret=process.env.POTATO_SECRET;
  if (!secret) throw new Error('POTATO_SECRET is not configured.');
  return createHmac('sha256',secret).update(JSON.stringify([operation,canonical(input)])).digest('hex');
}

export async function runIntent(account:string, key:string|null, operation:string, input:unknown,
  apply:(db:PoolClient)=>Promise<{status:200|201;data:{id:string;[field:string]:unknown}}>):Promise<WorkOutcome> {
  const digest=intentDigest(operation,input);
  return executeIntent(account,key,operation,digest,async db => {
    await db.query('insert into public.accounts(id) values($1) on conflict do nothing',[account]);
    const {status,data}=await apply(db);
    return {status,ref:data};
  });
}
