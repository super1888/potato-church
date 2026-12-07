'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api } from './api';
import type { Locale } from './draft';
import css from './studio.module.css';
import { studioText } from './messages';
import {prepareArrival} from '../potato/arrival';

type Props = { returnPath: string; locale: Locale; sentTo: string | null; nextSend: number; localInbox: boolean; google: boolean; github: boolean; callbackError: boolean };

export function LoginForm({ returnPath, locale, sentTo, nextSend, localInbox, google, github, callbackError }: Props) {
  const t = studioText(locale);
  const [email, setEmail] = useState(sentTo || '');
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const [sent, setSent] = useState(Boolean(sentTo));
  const [code, setCode] = useState('');
  const [message, setMessage] = useState(callbackError ? (t('providerInterrupted')) : '');
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(nextSend);
  const [seconds, setSeconds] = useState(nextSend > 0 ? 60 : 0);
  const lock = useRef(false);
  const codeField = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const tick = () => setSeconds(Math.max(0, Math.ceil((cooldown - Date.now()) / 1000)));
    tick();
    const interval = window.setInterval(tick, 1000);
    return () => clearInterval(interval);
  }, [cooldown]);
  useEffect(() => { if (sent) codeField.current?.focus(); }, [sent]);
  async function submit(mode: 'send' | 'verify') {
    if (lock.current) return;
    lock.current = true; setBusy(true); setMessage('');
    try {
      const { response, reply } = await api('/api/v1/auth/' + (mode === 'send' ? 'otp' : 'verify'), mode === 'send' ? { email } : { code });
      if (response.status === 429) {
        setCooldown(Date.now() + Number(response.headers.get('Retry-After') || 60) * 1000);
        setMessage(reply.error?.code === 'VERIFY_LIMIT'
          ? (t('codeLimit'))
          : (t('slowDown')));
      } else if (!response.ok) {
        setMessage(response.status >= 500
          ? (t('mailUnavailable'))
          : (t('codeInvalid')));
      } else if (mode === 'send') {
        setSent(true); setCode(''); setCooldown(Date.now() + (reply.data?.retryAfter || 60) * 1000);
        setMessage(t('enterCode'));
      } else {
        prepareArrival(returnPath);
        window.location.replace(returnPath);
      }
    } catch { setMessage(t('connectionLost')); }
    finally { lock.current = false; setBusy(false); }
  }
  function onSubmit(event: FormEvent) { event.preventDefault(); void submit(sent ? 'verify' : 'send'); }
  return <section className={css.login}>
    <a className={css.back} href={returnPath}>{returnPath.endsWith('/compose') ? (t('backDraft')) : (t('back'))}</a>
    <h1>{t('signIn')}</h1>
    <p>{t('signInHint')}</p>
    <form method="post" action={sent ? '/api/v1/auth/verify' : '/api/v1/auth/otp'} onSubmit={onSubmit} className={css.fields}>
      <label>{t('email')}<input name="email" type="email" autoComplete="email" value={email} required maxLength={254}
        onChange={e => setEmail(e.target.value)} readOnly={sent} disabled={!ready} /></label>
      {sent && <label>{t('code')}<input name="code" ref={codeField} autoComplete="one-time-code" inputMode="numeric"
        pattern="[0-9]{6}" maxLength={6} required value={code} disabled={!ready} onChange={e => setCode(e.target.value.replace(/\D/g, ''))}/></label>}
      <button className={css.primary} type="submit" disabled={!ready || busy || (!sent && seconds > 0)}>{busy ? (t('working')) : sent ? (t('verify')) : (t('send'))}</button>
      {sent && <div className={css.actions}><button type="button" disabled={busy || seconds > 0} onClick={() => void submit('send')}>{t('resend')}{seconds > 0 && ' (' + seconds + 's)'}</button>
        <button type="button" disabled={busy} onClick={() => { setSent(false); setCode(''); setCooldown(0); }}>{t('changeEmail')}</button></div>}
    </form>
    <p role="status" className={css.status}>{message}</p>
    {localInbox && sent && <p><a href={'/' + locale + '/dev/inbox'} target="_blank" rel="noreferrer">{t('localInbox')}</a></p>}
    <div className={css.oauth}><h2>{t('otherMethods')}</h2>
      <form action="/api/v1/auth/oauth" method="post" onSubmit={() => prepareArrival(returnPath)}><input type="hidden" name="locale" value={locale}/><input type="hidden" name="returnTo" value={returnPath}/>
        <button name="provider" value="google" disabled={!google}>Google</button>
        <button name="provider" value="github" disabled={!github}>GitHub</button>
      </form>
      {(!google || !github) && <small>{t('disabledProviders')}</small>}
    </div>
  </section>;
}
