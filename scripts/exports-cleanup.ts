import pg from 'pg';
import {purgeExpiredExportPixels} from '../src/server/exports';
import {operatorDatabaseUrl} from './operator-db';

async function run() {
  const db=new pg.Client({connectionString:operatorDatabaseUrl()});
  await db.connect();
  try {
    console.log('Purged PNGs:',await purgeExpiredExportPixels(db));
  } finally {await db.end();}
}

run().catch(()=>{console.error('Could not purge expired export pixels. Check the maintenance connection and migration 0017.');process.exitCode=1;});
