// Read-only operator handoff. No HTTP endpoint exposes other users' requests.
import pg from 'pg';
import {operatorDatabaseUrl} from './operator-db';
async function run() {
  const db=new pg.Client({connectionString:operatorDatabaseUrl()});
  await db.connect();
  try {
    const result=await db.query(`select id as receipt, account_id, rights_kind, rights_editorial_decision_id as decision, rights_received_at
      from public.operation_intents where operation='rights' and rights_closed_at is null order by rights_received_at`);
    console.table(result.rows);
  } finally {await db.end();}
}
run().catch(()=>{console.error('Cannot read the operator inbox. Start the local archive or configure an authorized DATABASE_URL.');process.exitCode=1;});
