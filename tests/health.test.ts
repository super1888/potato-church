import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {GET} from '../app/api/v1/health/route';
import {pool, requireLocalDatabase} from '../src/server/db';

before(() => { requireLocalDatabase(); });
after(async () => { await pool().end(); });

test('a probe leaves a searchable record containing only operational fields', async t => {
  const log = t.mock.method(console, 'info', () => {});
  const response = await GET();
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.status, 'ok');
  assert.ok(Number.isFinite(Date.parse(result.checkedAt)));
  assert.ok(Number.isInteger(result.durationMs) && result.durationMs >= 0);
  assert.deepEqual(Object.keys(result).sort(), ['checkedAt','durationMs','status']);
  assert.deepEqual(JSON.parse(log.mock.calls[0].arguments[0]), {event:'database_health', ...result});
});

test('a busy connection pool records a connection timeout; an expired statement deadline records a query timeout', async t => {
  const log = t.mock.method(console, 'info', () => {});
  const held = await Promise.all(Array.from({length:5}, () => pool().connect()));
  try {
    const response = await GET();
    assert.equal(response.status, 503);
    const result = await response.json();
    assert.deepEqual([result.status, result.phase], ['timeout', 'connect']);
  } finally { held.forEach(client => client.release()); }

  // Exercise a real PostgreSQL statement timeout on the probe's next checked-out client.
  pool().once('acquire', client => {
    const query = client.query.bind(client);
    t.mock.method(client, 'query', async () => {
      await query("set statement_timeout = '20ms'");
      return query('select pg_sleep(1)');
    });
  });
  const response = await GET();
  assert.equal(response.status, 503);
  const result = await response.json();
  assert.deepEqual([result.status, result.phase], ['timeout', 'query']);
  assert.deepEqual(JSON.parse(log.mock.calls.at(-1)!.arguments[0]), {event:'database_health', ...result});
  assert.deepEqual(Object.keys(result).sort(), ['checkedAt','durationMs','phase','status']);
});

test('PostgreSQL operator cancellation is a query failure distinct from a statement deadline', async t => {
  t.mock.method(console, 'info', () => {});
  let postgresCode: string | undefined;
  pool().once('acquire', client => {
    const query = client.query.bind(client);
    // PostgreSQL delivers the same 57014 SQLSTATE when the backend receives a cancellation signal.
    t.mock.method(client, 'query', () =>
      query('select case when pg_cancel_backend(pg_backend_pid()) then pg_sleep(1) end').catch((error: unknown) => {
        postgresCode = (error as NodeJS.ErrnoException)?.code;
        throw error;
      }));
  });
  const response = await GET();
  assert.equal(response.status, 503);
  assert.equal(postgresCode, '57014');
  const result = await response.json();
  assert.deepEqual([result.status, result.phase], ['unavailable', 'query']);
});
