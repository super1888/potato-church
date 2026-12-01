import pg from 'pg';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {specimens} from '../src/content/specimens';

export async function seed(connectionString: string, local: boolean) {
  const editor = local ? '51e10000-0000-4000-9000-000000000001' : process.env.POTATO_EDITOR_ID;
  if (!editor) throw new Error('Set POTATO_EDITOR_ID to the approved editorial auth.users ID.');
  const client = new pg.Client({connectionString});
  await client.connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(410126017)');
    if (local) await client.query('insert into auth.users(id,email) values($1,$2) on conflict(id) do nothing', [editor, 'museum-editor@example.invalid']);
    await client.query('insert into accounts(id) values($1) on conflict do nothing', [editor]);
    for (const item of specimens) {
      // A later run must never bring a withdrawn work back into public view.
      if ((await client.query('select id from works where id=$1', [item.id])).rowCount) continue;
      const args = (lang:'zh'|'en') => [item.id, editor, lang, item[lang].subject, item[lang].reason, item[lang].conclusion, item[lang].credit];
      const {rows:[{version}]} = await client.query('select public.create_s1_work($1,$2,$3,$4,$5,$6,$7) as version', args('zh'));
      await client.query('select public.create_s1_translation($1,$2,$3,$4,$5,$6,$7)', args('en'));
      await client.query(`insert into rank_evidence(canonical_work_id,source_kind,source_id,source_version_id,actor_id,reason)
        values ($1,'featured',$1,$2,$3,$4)`, [item.id,version,editor,'站方编辑精选：从可观察的共同点引出独立的新解释；虚构歪理。']);
    }
    await client.query('commit');
  } catch (e) { await client.query('rollback'); throw e; }
  finally { await client.end(); }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  seed(process.env.DATABASE_URL, false).catch(e => { console.error(e.message); process.exitCode = 1; });
}
