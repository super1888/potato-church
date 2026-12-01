// Run with the server's maintenance connection and a separately appointed human administrator.
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {operatorDatabaseUrl} from './operator-db';
import {pool,validId} from '../src/server/db';
import {readBudgetForAdmin,updateBudgetForAdmin} from '../src/server/ai-budget-admin';
import {isObject,WorkError} from '../src/server/works';

async function run() {
  const actor=process.env.POTATO_ADMIN_ID??'';
  if(!validId(actor)) throw new Error('Configure POTATO_ADMIN_ID.');
  const local=!process.env.DATABASE_URL;
  process.env.DATABASE_URL=operatorDatabaseUrl();
  if(local) {
    process.env.POTATO_MODE='local';
    process.env.POTATO_SECRET??=readFileSync(join(process.env.POTATO_LOCAL_DIR||'.local/museum','app.secret'),'utf8');
  }
  const [action,revision,key,file,...extra]=process.argv.slice(2);
  if(action==='show' && !revision) {
    console.log(JSON.stringify(await readBudgetForAdmin(actor),null,2));
    return;
  }
  if(!(action==='disable' || action==='set') || !key || !/^[1-9][0-9]*$/.test(revision) ||
     (action==='set')!==Boolean(file) || extra.length) throw new Error('Invalid command.');
  const fields:unknown=file?JSON.parse(readFileSync(file,'utf8')):{enabled:false};
  if(!isObject(fields) || Object.hasOwn(fields,'expectedRevision')) throw new Error('Invalid command.');
  const result=await updateBudgetForAdmin(actor,key,{...fields,expectedRevision:Number(revision)});
  console.log(JSON.stringify({status:result.status,operationId:result.operationId,revision:result.data?.revision,code:result.code}));
  if(result.status!==200) process.exitCode=1;
}
run().catch(error=>{
  console.error(error instanceof WorkError?error.code:
    error instanceof Error&&['Configure POTATO_ADMIN_ID.','Invalid command.'].includes(error.message)?error.message:
    'Budget command failed. Check the role, JSON file and database connection.');
  process.exitCode=1;
}).finally(()=>{if(process.env.DATABASE_URL) return pool().end();});
