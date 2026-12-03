import {Client} from 'pg';
import {operatorDatabaseUrl} from './operator-db';

async function main() {
  const mode=process.argv[2];
  if(process.argv.length!==3||mode!=='audit'&&mode!=='backfill') throw new Error('Use contributions:audit or contributions:backfill.');
  const db=new Client({connectionString:operatorDatabaseUrl()});
  await db.connect();
  try {
    if(mode==='audit') {
      await db.query('begin read only');
      const {rows}=await db.query('select category,items from public.s7_audit() order by category');
      await db.query('commit');
      console.table(rows);
      return;
    }
    let candidates=0,evidence=0;
    for(;;) {
      const {rows:[batch]}=await db.query<{candidates:number;evidence:number}>('select * from public.s7_backfill_batch(100)');
      candidates+=batch.candidates;
      evidence+=batch.evidence;
      if(!batch.candidates&&!batch.evidence) break;
    }
    console.log(JSON.stringify({candidates,evidence}));
  } finally {await db.end();}
}
main().catch(error=>{
  console.error(error instanceof Error?error.message:'Contribution maintenance failed.');
  process.exitCode=1;
});
