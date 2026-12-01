'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from './api';
import { blankDraft, draftKey, fields, limits, readDraft, recoveryKey, writeDraftRevision, type DraftWrite, type Account, type Draft, type Field, type Locale } from './draft';
import css from './studio.module.css';
import { studioText } from './messages';

export function Composer({ locale, initialAccount }: {locale: Locale; initialAccount: Account | null}) {
  const t = studioText(locale);
  const [draft, setDraft] = useState(() => blankDraft(locale));
  const [account, setAccount] = useState(initialAccount);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [ready, setReady] = useState(false);
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState('');
  const [errorField, setErrorField] = useState<Field | 'displayConsent' | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [conflicted, setConflicted] = useState(false);
  const [publishedId, setPublishedId] = useState<string | null>(null);
  const base = useRef<string | null>(null);
  const writer = useRef('');
  const conflict = useRef(false);
  const activeWrites = useRef(0);
  const flushing = useRef<Promise<unknown>>(Promise.resolve());
  const form = useRef<HTMLFormElement>(null);
  const lock = useRef(false);
  const claimed = !draft.ownerId || draft.ownerId === account?.id;
  useEffect(() => {
    writer.current = crypto.randomUUID();
    function restoreDevice() {
      base.current = localStorage.getItem(draftKey);
      const restored = readDraft(base.current, locale);
      if (!restored.id) restored.id = crypto.randomUUID();
      if (!fields.some(field => restored[field])) restored.locale = locale;
      setDraft(restored);
      setConsent(false);
    }
    try {
      restoreDevice();
      const backup = sessionStorage.getItem(recoveryKey);
      if (backup) {
        setDraft(readDraft(backup, locale));
        conflict.current = true;
        setConflicted(true);
      }
      if (!navigator.locks) setStorageAvailable(false);
    } catch { setStorageAvailable(false); }
    // Follow newer device revisions only while this tab has no unfinished edit or request.
    function fromOtherTab(event: StorageEvent) {
      if (event.key !== draftKey || activeWrites.current || lock.current || conflict.current) return;
      try { restoreDevice(); } catch { setStorageAvailable(false); }
    }
    function finishNavigation(event: MouseEvent) {
      if (!activeWrites.current || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
      if (!anchor || (anchor.target && anchor.target !== '_self') || anchor.origin !== location.origin) return;
      event.preventDefault();
      void flushing.current.then(() => location.assign(anchor.href));
    }
    window.addEventListener('storage', fromOtherTab);
    document.addEventListener('click', finishNavigation, true);
    setReady(true);
    return () => {
      window.removeEventListener('storage', fromOtherTab);
      document.removeEventListener('click', finishNavigation, true);
    };
  }, [locale]);
  function noteConflict(recovery: Draft) {
    conflict.current = true;
    setConflicted(true); setConsent(false);
    try { sessionStorage.setItem(recoveryKey, JSON.stringify(recovery)); } catch { /* The form still contains the recovery copy. */ }
  }
  function save(next: Draft, expected?: string | null, recovery = next): Promise<DraftWrite> {
    async function commit(): Promise<DraftWrite> {
      activeWrites.current++;
      try {
        if (conflict.current) { noteConflict(recovery); return { kind: 'conflict' }; }
        if (!navigator.locks) { setStorageAvailable(false); return { kind: 'memory' }; }
        return await navigator.locks.request(draftKey, () => {
          const result = writeDraftRevision(localStorage, expected === undefined ? base.current : expected, next, writer.current);
          if (result.kind === 'saved') { base.current = result.raw; setStorageAvailable(true); }
          else noteConflict(recovery);
          return result;
        });
      } catch { setStorageAvailable(false); return { kind: 'memory' }; }
      finally { activeWrites.current--; }
    }
    const promise = commit();
    flushing.current = promise;
    return promise;
  }
  function edit(next: Draft) {
    setDraft(next);
    void save(next);
    setConsent(false); setErrorField(null); setMessage('');
  }
  function change(field: Field, value: string) {
    edit({ ...draft, [field]: value, ownerId: draft.ownerId || account?.id || null, intent: null, statusUrl: null });
  }
  function loadLatest() {
    try {
      base.current = localStorage.getItem(draftKey);
      sessionStorage.removeItem(recoveryKey);
      const restored = readDraft(base.current, locale);
      if (!restored.id) restored.id = crypto.randomUUID();
      setDraft(restored);
      conflict.current = false; setConflicted(false); setConsent(false);
      setPublishedId(null); setErrorField(null); setMessage('');
    } catch { setStorageAvailable(false); }
  }
  async function clear(expected?: string | null) {
    const empty = { ...blankDraft(locale), id: crypto.randomUUID() };
    const result = await save(empty, expected, draft);
    setConfirmClear(false);
    if (result.kind !== 'conflict') {
      setDraft(empty); setConsent(false); setErrorField(null); setMessage('');
    }
    return result;
  }
  async function done(id: string, expected?: string | null) {
    const result = await clear(expected);
    if (result.kind === 'conflict') {
      setPublishedId(id); setMessage(t('publishedOtherDraft')); return;
    }
    window.location.assign('/' + locale + '/works/' + encodeURIComponent(id));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!ready || lock.current || conflict.current || (account && !claimed)) return;
    const missing = fields.find(field => !draft[field].trim());
    if (missing) {
      setErrorField(missing);
      setMessage(t('missingField', {field: t(missing).toLocaleLowerCase(locale)}));
      (form.current?.elements.namedItem(missing) as HTMLElement)?.focus();
      return;
    }
    if (!account) {
      const result = await save(draft);
      if (result.kind === 'saved') window.location.assign('/' + draft.locale + '/login');
      else if (result.kind === 'memory') setMessage(t('keepPage'));
      return;
    }
    if (!consent) {
      setErrorField('displayConsent'); setMessage(t('confirmGrant'));
      (form.current?.elements.namedItem('displayConsent') as HTMLElement)?.focus();
      return;
    }
    const next = { ...draft, intent: draft.intent || crypto.randomUUID(), ownerId: account.id };
    setDraft(next); lock.current = true; setBusy(true); setMessage('');
    try {
      const saved = await save(next);
      if (saved.kind === 'conflict') return;
      const submittedRevision = saved.kind === 'saved' ? saved.raw : base.current;
      if (next.statusUrl) {
        const status = await api(next.statusUrl);
        if (status.response.ok && status.reply.data?.state === 'succeeded' && status.reply.data.result?.id) {
          await done(status.reply.data.result.id, submittedRevision); return;
        }
      }
      const body = { locale: draft.locale, subject: draft.subject, reason: draft.reason, conclusion: draft.conclusion, credit: draft.credit, displayConsent: true };
      const result = await api('/api/v1/works', body, next.intent, account.id);
      if (result.response.status === 401) {
        setAccount(null); setConsent(false); setMessage(t('signInAgain')); return;
      }
      if (result.response.status === 409 && result.reply.error?.code === 'ACCOUNT_CHANGED') {
        setConsent(false); setAccount(null); setMessage(t('accountChanged'));
        const session = await api('/api/v1/auth/session');
        if (session.reply.data?.id && session.reply.data.email) setAccount({ id: session.reply.data.id, email: session.reply.data.email });
        return;
      }
      if (result.response.status === 202) {
        const pendingDraft = { ...next, statusUrl: result.reply.statusUrl || null };
        const savedPending = await save(pendingDraft, submittedRevision);
        if (savedPending.kind !== 'conflict') { setDraft(pendingDraft); setMessage(t('publicationPending')); }
      } else if (result.response.ok && result.reply.data?.id) await done(result.reply.data.id, submittedRevision);
      else if (result.response.status === 409) setMessage(t('differentIntent'));
      else if (result.response.status === 403) setMessage(t('publicationUnavailable'));
      else setMessage(t('unconfirmed'));
    } catch { setMessage(t('retryAfterLoss')); }
    finally { lock.current = false; setBusy(false); }
  }
  return <div className={css.studio}>
    <div className={css.pageTitle}><a className={css.back} href={'/' + locale}>{t('backAtlas')}</a>
      <h1>{t('writeTheory')}</h1>
      <p>{t('writeHint')}</p></div>
    <div className={css.columns}><form method="post" action="/api/v1/works" noValidate ref={form} onSubmit={submit} className={css.editor} aria-label={t('editor')}>
      <div className={css.formTop}><h2>{t('yourDraft')}</h2><span>{storageAvailable ? (t('savedHere')) : (t('onlyHere'))}</span></div>
      {!storageAvailable && <p role="alert">{t('storageUnavailable')}</p>}
      {conflicted && <div role="alert"><p>{t('draftConflict')}</p>
        <button type="button" onClick={loadLatest}>{t('loadLatest')}</button>
        {publishedId && <a href={'/' + locale + '/works/' + encodeURIComponent(publishedId)}>{t('viewPublished')}</a>}</div>}
      <div className={css.fields}>{fields.map(field => <label key={field} htmlFor={'draft-' + field}>
        {t(field)}
        {field === 'reason' || field === 'conclusion' ? <textarea id={'draft-' + field} name={field} value={draft[field]}
          rows={field === 'reason' ? 3 : 2} placeholder={t(`${field}Example`)} maxLength={limits[field]} required disabled={!ready || busy || (!!account && !claimed)}
          aria-invalid={errorField === field} aria-describedby={errorField === field ? 'compose-status' : undefined} onChange={e => change(field, e.target.value)}/>
          : <input id={'draft-' + field} name={field} value={draft[field]} placeholder={t(`${field}Example`)} maxLength={limits[field]} required disabled={!ready || busy || (!!account && !claimed)}
          aria-invalid={errorField === field} aria-describedby={errorField === field ? 'compose-status' : undefined} onChange={e => change(field, e.target.value)}/>}
      </label>)}</div>
      {account && <p className={css.account}>{t('signedInAs')} · {account.email}</p>}
      {account && !claimed && <button type="button" disabled={conflicted || busy} onClick={() => edit({...draft, ownerId: account.id, intent: null, statusUrl: null})}>
        {t('claimDraft')}</button>}
      {account && claimed && <label className={css.check}><input name="displayConsent" type="checkbox" checked={consent} disabled={busy}
        aria-invalid={errorField === 'displayConsent'} onChange={e => { setConsent(e.target.checked); setErrorField(null); }}/>
        {t('displayPermission')}</label>}
      <a className={css.rights} href={'/' + locale + '/rights'}>{t('rights')}</a>
      <p className={css.status} id="compose-status" role="status">{message}</p>
      <div className={css.actions}><button className={css.primary} type="submit" disabled={busy || !ready || conflicted || (!!account && !claimed)}>
        {busy ? (t('publishing')) : account ? (t('publish')) : (t('signInToPublish'))}</button>
      {!confirmClear ? <button type="button" onClick={() => setConfirmClear(true)} disabled={busy}>{t('clearDevice')}</button>
        : <><button type="button" onClick={() => void clear()}>{t('clearConfirm')}</button><button type="button" onClick={() => setConfirmClear(false)}>{t('cancel')}</button></>}</div>
      {!storageAvailable && !account && <div className={css.actions}><a href={'/' + locale + '/login'} target="_blank" rel="noreferrer">{t('signInNewTab')}</a>
        <button type="button" onClick={async () => { try { const {reply} = await api('/api/v1/auth/session'); if (reply.data?.id && reply.data.email) setAccount({ id: reply.data.id, email: reply.data.email }); } catch { setMessage(t('sessionUnavailable')); } }}>{t('signedInContinue')}</button></div>}
    </form>
    <aside className={css.proof} aria-label={t('preview')}>
      <div className={css.sheet}><div className={css.cardHeader}><span>{t('stamp')}</span><span>{t('proof')}</span></div>
        <h2>{draft.subject || (t('subjectPlaceholder'))}</h2>
        <p>{draft.reason || (t('previewReason'))}</p>
        <p className={css.conclusion}>{draft.conclusion || (t('previewConclusion'))}</p>
        <div className={css.ticket}><small>{t('author')}</small><strong>{draft.credit || '—'}</strong></div>
      </div>
    </aside></div>
  </div>;
}
