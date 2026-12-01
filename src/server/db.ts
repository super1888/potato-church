import { Pool, type PoolClient } from 'pg';

let databasePool: Pool | undefined;

export function validId(value: string) {
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

export function requireLocalDatabase(connectionString = process.env.DATABASE_URL): string {
  const error = new Error('Local development and tests require a loopback PostgreSQL URL.');
  if (process.env.POTATO_MODE !== 'local' || !connectionString) throw error;
  let url: URL;
  try { url = new URL(connectionString); } catch { throw error; }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname) ||
      [...url.searchParams.keys()].some(key => key !== 'sslmode')) throw error;
  return connectionString;
}

export function pool(): Pool {
  if (databasePool) return databasePool;
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is not configured.');
  if (process.env.POTATO_MODE === 'local') requireLocalDatabase(connectionString);
  databasePool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 2500,
    idleTimeoutMillis: 10000,
    statement_timeout: 5000,
    allowExitOnIdle: true,
  });
  // An idle remote connection may close during database pause or restart.
  databasePool.on('error', () => console.error('Idle database connection closed.'));
  return databasePool;
}

type ProbeResult = {status:'ok'} | {status:'timeout'|'unavailable'; phase:'connect'|'query'};

function probeFailure(error: unknown, phase: 'connect'|'query'): ProbeResult {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  // SQLSTATE 57014 also covers operator cancellation. Only a confirmed deadline counts as a timeout.
  const message = error instanceof Error ? error.message : '';
  const deadline = code === 'ETIMEDOUT' || (code === '57014' && /statement timeout/i.test(message)) ||
    /connection timeout|timeout exceeded when trying to connect|query read timeout/i.test(message);
  return {status: deadline ? 'timeout' : 'unavailable', phase};
}

export async function health(): Promise<ProbeResult> {
  let client: PoolClient;
  try { client = await pool().connect(); }
  catch (error) { return probeFailure(error, 'connect'); }

  let discard = false;
  try {
    // Bound the read even if the transport disappears before the server can answer.
    const probe = {text:'select 1', query_timeout:5500};
    await client.query(probe);
    return {status:'ok'};
  } catch (error) {
    discard = true;
    return probeFailure(error, 'query');
  } finally {
    client.release(discard);
  }
}
