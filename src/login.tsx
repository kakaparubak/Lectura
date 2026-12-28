import { createContext, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import './login.css';
import { signedOutMode } from './login-mode';

export type DemoUser = { email: string; role: 'lecturer' | 'student' };
export const DemoSession = createContext<{ user: DemoUser; signOut: () => Promise<void>; expire: () => void } | null>(null);
export const COOKIE_SESSION = 'lectura-cookie-session';

type State = 'loading' | 'offline' | 'legacy' | 'signed-out' | DemoUser;

export function SignInGate({ legacy, workspace, hasGoogleSession, googleConfigured }: { legacy: ReactNode; workspace: (user: DemoUser) => ReactNode; hasGoogleSession?: () => Promise<boolean>; googleConfigured?: boolean }) {
  const [state, setState] = useState<State>('loading');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/auth/session', { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]) }).then(async response => {
      const next = response.status === 404 ? 'legacy' : response.status === 401 ? await signedOutMode(hasGoogleSession) : response.ok ? await response.json() as DemoUser : 'offline';
      if (!controller.signal.aborted) setState(next);
    }).catch(() => { if (!controller.signal.aborted) setState('offline'); });
    return () => controller.abort();
  }, [attempt, hasGoogleSession]);

  async function signOut() {
    const response = await fetch('/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw Error('Could not sign out. Try again.');
    setState('signed-out');
  }
  if (typeof state === 'object') return <DemoSession.Provider value={{ user: state, signOut, expire: () => setState('signed-out') }}>{workspace(state)}</DemoSession.Provider>;
  if (state === 'legacy') return legacy;
  return <main className="login-page">
    <div className="login-visual" aria-hidden="true" />
    <section className="login-content" aria-labelledby="login-title">
      <h1 id="login-title">Welcome back.</h1>
      <p className="login-intro">Your learning journey continues here.</p>
      {state === 'signed-out' ? <><LoginForm onSuccess={setState} /><button className="login-guest" type="button" onClick={() => setState('legacy')}>Continue as Guest</button>{googleConfigured && <button className="login-guest" type="button" onClick={() => setState('legacy')}>Other sign-in options</button>}</> : state === 'offline' ? <div className="login-form"><p role="alert">Could not reach Lectura. Try again.</p><button className="login-submit" type="button" onClick={() => { setState('loading'); retry(value => value + 1); }}>Retry</button></div> : <p role="status">Checking your session…</p>}
    </section>
  </main>;
}

function LoginForm({ onSuccess }: { onSuccess: (user: DemoUser) => void }) {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: form.get('email'), password: form.get('password') }), signal: AbortSignal.timeout(8000) });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw Error(result?.error ?? 'Could not reach Lectura.');
      onSuccess(result as DemoUser);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not sign in.'); }
    finally { setBusy(false); }
  }
  return <form className="login-form" onSubmit={submit}>
    <div><label htmlFor="campus-email">Campus Email</label><input id="campus-email" type="email" name="email" autoComplete="username" placeholder="Enter your campus email" required maxLength={254} /></div>
    <div>
      <label htmlFor="login-password">Password</label>
      <div className="login-password"><input id="login-password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" placeholder="Enter your password" required maxLength={256} />
        <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible(v => !v)}><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M2 12s3.7-6 10-6 10 6 10 6-3.7 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="2.5"/>{visible && <path d="m4 3 16 18"/>}</svg></button>
      </div>
    </div>
    <div className="login-bottom">
      {error && <p role="alert">{error}</p>}
      <button type="submit" className="login-submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
      <p className="login-hint">Use the demo account provided by the Lectura team.</p>
    </div>
  </form>;
}