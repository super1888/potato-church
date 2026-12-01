/** Reserved system identity in migration 0011. Never establish a user session for it. */
export const officialAiId = '71d03000-0000-4000-9000-000000000001';

export function isOfficialByline(credit:string) {
  const name = credit.normalize('NFKC').trim().toLowerCase();
  return name==='土豆神' || name==='potato god' || name==='the potato god';
}
