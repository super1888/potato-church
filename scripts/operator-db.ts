import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { requireLocalDatabase } from '../src/server/db';

export function operatorDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.POTATO_MODE === 'local'
    ? requireLocalDatabase() : process.env.DATABASE_URL;
  const dir = resolve(process.env.POTATO_LOCAL_DIR || '.local/museum');
  const password = readFileSync(join(dir, 'db.secret'), 'utf8');
  const port = Number(readFileSync(join(dir, 'db.port'), 'utf8'));
  return 'postgresql://museum:' + encodeURIComponent(password) + '@127.0.0.1:' + port + '/postgres';
}
