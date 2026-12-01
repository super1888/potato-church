// Use a separately controlled maintenance PostgreSQL connection. The Web role only reads this catalog.
import {operatorDatabaseUrl} from './operator-db';
import pg from 'pg';

async function run() {
  const [action,id,...extra]=process.argv.slice(2);
  if(extra.length || !(action==='list'&&!id || (action==='retire'||action==='restore')&&id))
    throw new Error('Usage: shrine-sources.ts list | retire SOURCE_ID | restore SOURCE_ID');
  const db=new pg.Client({connectionString:operatorDatabaseUrl()});
  await db.connect();
  try {
    if(action==='list') {
      console.table((await db.query('select id,topic,locale,title,url,active from public.authoritative_sources order by id')).rows);
    } else {
      const result=await db.query('update public.authoritative_sources set active=$2 where id=$1 returning id,active',[id,action==='restore']);
      if(!result.rowCount) throw new Error('Unknown source id');
      console.log(result.rows[0]);
    }
  } finally {await db.end();}
}
run().catch(error=>{console.error(error instanceof Error?error.message:'Source catalog unavailable');process.exitCode=1;});
