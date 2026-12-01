import { pool } from './db';

export type EditorialNotice = { id: string; workId: string; versionId: string; reason: string; operation:'rewrite'|'takedown' };

// Read only the signed-in author's moderation notices. Public work reads never include this table.
export async function authorNotices(accountId: string): Promise<EditorialNotice[]> {
  const { rows } = await pool().query<EditorialNotice>(`
    select d.id, d.work_id as "workId", d.version_id as "versionId", d.reason, d.operation
    from public.editorial_notice_recipients r join public.editorial_decisions d on d.id=r.decision_id
    where r.account_id=$1 order by d.decided_at desc, d.id desc`, [accountId]);
  return rows;
}
