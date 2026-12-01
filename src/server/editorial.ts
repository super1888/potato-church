import { pool } from './db';

export type EditorialNotice = { id: string; workId: string; versionId: string; reason: string };

// Read only the signed-in author's moderation notices. Public work reads never include this table.
export async function authorNotices(accountId: string): Promise<EditorialNotice[]> {
  const { rows } = await pool().query<EditorialNotice>(`
    select d.id, d.work_id as "workId", d.version_id as "versionId", d.reason
    from public.editorial_decisions d join public.works w on w.id=d.work_id
    where w.owner_id=$1 and d.operation='takedown' order by d.decided_at desc, d.id desc`, [accountId]);
  return rows;
}
