export type Locale = 'zh' | 'en';
export type Account = { id: string; email: string };
export type Field = 'subject' | 'reason' | 'conclusion' | 'credit';
export type Draft = {
  schema: 1; id: string; revision: number; writer: string; locale: Locale; subject: string; reason: string; conclusion: string; credit: string;
  ownerId: string | null; intent: string | null; statusUrl: string | null;
};
export const draftKey = 'potato:compose:v1';
export const fields: Field[] = ['subject', 'reason', 'conclusion', 'credit'];
export const limits: Record<Field, number> = { subject: 500, reason: 4000, conclusion: 2000, credit: 120 };
export function blankDraft(locale: Locale): Draft {
  return { schema: 1, id: '', revision: 0, writer: '', locale, subject: '', reason: '', conclusion: '', credit: '', ownerId: null, intent: null, statusUrl: null };
}
export function readDraft(raw: string | null, locale: Locale): Draft {
  const fresh = blankDraft(locale);
  if (!raw) return fresh;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return fresh; }
  if (!value || typeof value !== 'object') return fresh;
  const data = value as Partial<Draft>;
  if (data.schema !== 1 || (data.locale !== 'en' && data.locale !== 'zh')) return fresh;
  for (const field of fields) if (typeof data[field] !== 'string') return fresh;
  return {
    ...fresh, revision: Number.isSafeInteger(data.revision) && data.revision! >= 0 ? data.revision! : 0,
    writer: typeof data.writer === 'string' ? data.writer : '', locale: data.locale, id: typeof data.id === 'string' ? data.id : '',
    subject: data.subject!, reason: data.reason!, conclusion: data.conclusion!, credit: data.credit!,
    ownerId: typeof data.ownerId === 'string' ? data.ownerId : null, intent: typeof data.intent === 'string' ? data.intent : null,
    statusUrl: typeof data.statusUrl === 'string' && /^\/api\/v1\/operations\/[\w-]+$/.test(data.statusUrl) ? data.statusUrl : null,
  };
}

export const recoveryKey = 'potato:compose:tab-recovery:v1';
type Store = Pick<Storage, 'getItem' | 'setItem'>;
export type DraftWrite = { kind: 'saved'; raw: string } | { kind: 'conflict' } | { kind: 'memory' };

// Caller holds the same-origin exclusive Web Lock. A blank revision clears the content
// while keeping the generation distinguishable from every earlier empty device slot.
export function writeDraftRevision(store: Store, expected: string | null, next: Draft, writer: string): DraftWrite {
  if (store.getItem(draftKey) !== expected) return { kind: 'conflict' };
  const revision = readDraft(expected, next.locale).revision + 1;
  const raw = JSON.stringify({ ...next, revision, writer });
  store.setItem(draftKey, raw);
  return { kind: 'saved', raw };
}
