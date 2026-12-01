// Run only on the maintainer's machine or an authorized server. Never expose this as a browser route.
import pg from 'pg';
import { operatorDatabaseUrl } from './operator-db';

async function run() {
  const [action, workId, versionId, intent, reason, ...extras] = process.argv.slice(2);
  const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
  if (!['feature','takedown'].includes(action) || ![workId,versionId,intent].every(id => uuid.test(id || ''))
      || !reason?.trim() || reason.trim().length > 1500 || extras.length) {
    throw new Error('Usage: node --import tsx scripts/editorial.ts feature|takedown WORK_ID VERSION_ID INTENT_UUID "REASON"');
  }
  const editor = process.env.POTATO_EDITOR_ID || (!process.env.DATABASE_URL ? '51e10000-0000-4000-9000-000000000001' : '');
  if (!uuid.test(editor)) throw new Error('Configure POTATO_EDITOR_ID for an authorized editorial account.');
  const db = new pg.Client({connectionString:operatorDatabaseUrl()});
  await db.connect();
  try {
    const result = await db.query('select public.decide_s1_editorial($1,$2,$3,$4,$5,$6) as decision',
      [editor,action,intent,workId,versionId,reason]);
    console.log('Decision:', result.rows[0].decision);
  } finally { await db.end(); }
}
run().catch(error => {
  const safe = /^(INVALID_DECISION|INTENT_MISMATCH|WORK_NOT_FOUND|VERSION_CHANGED|WORK_NOT_PUBLIC|INDEPENDENT_EDITOR_REQUIRED|ALREADY_DECIDED|Usage:|Configure POTATO_EDITOR_ID)/;
  console.error(error instanceof Error && safe.test(error.message) ? error.message : 'Editorial action failed. Check the authorized database, editor account and migration.');
  process.exitCode = 1;
});
