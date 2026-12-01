import {health} from '@/src/server/db';
export const runtime = 'nodejs';
export const preferredRegion = 'sin1';
export const dynamic = 'force-dynamic';
export async function GET() {
  const started = performance.now();
  const result = await health();
  const record = {...result, checkedAt:new Date().toISOString(), durationMs:Math.round(performance.now()-started)};
  // Runtime logs also collect failed probes when PostgreSQL cannot record them.
  console.info(JSON.stringify({event:'database_health', ...record}));
  return Response.json(record, {status:result.status==='ok'?200:503, headers:{'Cache-Control':'no-store'}});
}
