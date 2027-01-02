import { useContext, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createClient } from '@supabase/supabase-js';
import type { Session as AuthSession } from '@supabase/supabase-js';
import type { Account } from '../server/session-identity';
import type { Session } from '../server/sessions';
import type { Connection, LiveSession } from './live-session';
import { requestSession as request, SessionError } from './session-api';
import { COOKIE_SESSION, DemoSession } from './login';
import { ChevronRight, Copy, Library, Plus, RefreshCw, Users, X } from 'lucide-react';
import { LectureSidebarPopovers } from './lecture-sidebar';
import type { LectureSidebarControl } from './lecture-sidebar';

export const accountSessionsEnabled = import.meta.env.VITE_LECTURA_ACCOUNT_SESSIONS === '1';
const authUrl = import.meta.env.VITE_SUPABASE_URL;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const auth = accountSessionsEnabled && authUrl && publishableKey
  ? createClient(authUrl, publishableKey, { auth: { flowType: 'pkce' } }).auth
  : undefined;

export const googleConfigured = !!auth;
export async function hasGoogleSession() {
  if (!auth) return false;
  const { data } = await auth.getSession();
  return !!data.session;
}

type GuestSession = { lecture: Session; token: string };
export type LecturePanelControl = { open: boolean; setOpen: (open: boolean) => void };

function inviteUrl(code: string) {
  const url = new URL(location.pathname, location.origin);
  url.searchParams.set('join', code);
  return url.href;
}

export function AccountLectures({ onSession, lecturerView = false, connection, closed, canLeave = () => true, panel, sidebar }: {
  onSession: (session?: LiveSession) => void; lecturerView?: boolean; connection?: Connection; closed?: { id: string; at: string };
  canLeave?: () => boolean;
  panel?: LecturePanelControl;
  sidebar?: LectureSidebarControl;
}) {
  const demo = useContext(DemoSession);
  const signedInEmail = demo?.user.email;
  const expireDemo = demo?.expire;
  const rawInvite = new URLSearchParams(location.search).get('join')?.trim().toUpperCase() ?? '';
  const invite = /^[A-Z2-9]{6}$/.test(rawInvite) ? rawInvite : '';
  const [localOpen, setLocalOpen] = useState(!!invite || !!demo);
  const [creating, setCreating] = useState(false);
  const open = panel?.open ?? localOpen;
  const setOpen = panel?.setOpen ?? setLocalOpen;
  const trigger = useRef<HTMLButtonElement>(null);
  const [authSession, setAuthSession] = useState<AuthSession | null>();
  const [roleChoice, setRoleChoice] = useState<'student' | 'lecturer'>(lecturerView ? 'lecturer' : 'student');
  const [account, setAccount] = useState<Account | null>();
  const [guest, setGuest] = useState<GuestSession>();
  const [items, setItems] = useState<Session[]>([]);
  const [selected, setSelected] = useState<Session>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sidebarError, setSidebarError] = useState('');
  const [message, setMessage] = useState('');
  const [author, setAuthor] = useState<string>();
  const token = demo ? COOKIE_SESSION : authSession?.access_token;
  const viewGeneration = useRef(0);
  const recentGuest = useRef<{ code: string; token: string } | undefined>(undefined);

  useEffect(() => {
    if (!auth || signedInEmail) { setAuthSession(null); return; }
    const { data } = auth.onAuthStateChange((event, session) => {
      setAuthSession(session);
      if (event === 'SIGNED_IN' || (event === 'INITIAL_SESSION' && session)) setLocalOpen(true);
    });
    return () => data.subscription.unsubscribe();
  }, [signedInEmail]);

  const userId = signedInEmail ?? authSession?.user.id;
  useEffect(() => {
    viewGeneration.current++;
    recentGuest.current = undefined;
    setAccount(undefined);
    setItems([]);
    setSelected(undefined);
    setCreating(false);
    setSidebarError('');
    setGuest(undefined);
    setAuthor(undefined);
    onSession(undefined);
  }, [userId, onSession]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    void request('/me', token).then(response => response.json()).then(async (profile: Account | null) => {
      if (!active) return;
      setAccount(profile);
      if (profile?.role === 'student' || (profile?.role === 'lecturer' && profile.approved)) {
        const history: Session[] = await (await request('/history', token)).json();
        if (active) setItems(history);
      }
    }).catch(cause => { if (active) { setAccount(undefined); setError(cause.message); if (cause instanceof SessionError && cause.status === 401) expireDemo?.(); } });
    return () => { active = false; };
  }, [token, expireDemo]);

  const activeId = guest?.lecture.id ?? selected?.id;
  const activeTitle = guest?.lecture.title ?? selected?.title;
  const activeToken = guest?.token ?? token;
  const activeRole = guest ? 'guest' : account?.role;
  useEffect(() => {
    onSession(activeId && activeToken && activeRole && activeRole !== 'admin'
      ? { id: activeId, token: activeToken, role: activeRole, title: activeTitle }
      : undefined);
  }, [activeId, activeTitle, activeToken, activeRole, onSession]);

  const closedId = closed?.id;
  const closedAt = closed?.at;
  const ended = !!selected && selected.id === closedId;
  useEffect(() => {
    if (!closedId || !closedAt) return;
    setItems(previous => previous.map(item => item.id === closedId ? { ...item, closed_at: closedAt, code: null } : item));
    setSelected(previous => previous?.id === closedId ? { ...previous, closed_at: closedAt, code: null } : previous);
  }, [closedId, closedAt]);

  async function run(action: () => Promise<void>, surface: 'panel' | 'sidebar' = 'panel') {
    setBusy(true); setError(''); setSidebarError(''); setMessage('');
    try { await action(); }
    catch (cause) {
      if (cause instanceof SessionError && cause.status === 401 && demo) demo.expire();
      else (surface === 'sidebar' ? setSidebarError : setError)(cause instanceof Error ? cause.message : 'Could not complete the request.');
    }
    finally { setBusy(false); }
  }

  async function signIn() {
    if (!auth) return;
    const redirect = new URL(location.href);
    if (lecturerView) redirect.searchParams.set('workspace', 'lecturer');
    redirect.hash = '';
    const result = await auth.signInWithOAuth({ provider: 'google', options: { redirectTo: redirect.href } });
    if (result.error) throw result.error;
  }

  async function openLecture(lecture: Session, credential: string) {
    const generation = viewGeneration.current;
    const current: Session = await (await request(`/${lecture.id}`, credential)).json();
    if (generation !== viewGeneration.current) return;
    setSelected(current);
    if (lecturerView) {
      setCreating(false);
      setOpen(false);
      sidebar?.setOpen('new-lecture', false);
      sidebar?.setOpen('history', false);
    }
  }

  async function refreshAccount() {
    const profile: Account | null = await (await request('/me', token)).json();
    setAccount(profile);
    if (profile?.role === 'student' || (profile?.role === 'lecturer' && profile.approved)) {
      setItems(await (await request('/history', token)).json());
    }
  }

  function submitSession(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !account || !canLeave()) return;
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const path = account.role === 'lecturer' ? '' : '/join';
      const response = await request(path, token, account.role === 'lecturer' ? data : { code: data.get('code') });
      await openLecture(await response.json(), token);
      setItems(await (await request('/history', token)).json());
    }, lecturerView && sidebar ? 'sidebar' : 'panel');
  }

  function joinGuest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get('code') ?? '').trim().toUpperCase();
    void run(async () => {
      const previous = recentGuest.current?.code === code ? recentGuest.current.token : undefined;
      const access: GuestSession = await (await request('/guest', previous, { code })).json();
      recentGuest.current = { code, token: access.token };
      setGuest(access);
    });
  }

  function addDeck(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || !token) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    void run(async () => {
      const deck = await (await request(`/${selected.id}/decks`, token, data)).json();
      form.reset();
      setMessage(`${deck.name} added. Choose it from Live deck when ready.`);
    });
  }

  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = String(new FormData(event.currentTarget).get('lecturer') ?? '').trim();
    void run(async () => {
      await request(`/lecturers/${encodeURIComponent(id)}/approve`, token, {});
      setMessage('Lecturer approved.');
    });
  }

  function lookupAuthor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const sessionId = encodeURIComponent(String(form.get('session') ?? '').trim());
    const questionId = encodeURIComponent(String(form.get('question') ?? '').trim());
    setAuthor(undefined);
    void run(async () => {
      const result: { author_id: string } = await (await request(`/${sessionId}/questions/${questionId}/author`, token, {})).json();
      setAuthor(result.author_id);
    });
  }

  const codeField = <label>Join code<input name="code" required minLength={6} maxLength={6} defaultValue={invite} autoCapitalize="characters" /></label>;
  const lecturer = account?.role === 'lecturer' && account.approved;
  const canUseSessions = account?.role === 'student' || lecturer;
  const inviteBlocked = !!invite && !!account && account.role !== 'student' && !lecturerView;
  const studentWorkspace = invite ? `?join=${encodeURIComponent(invite)}` : location.pathname;
  const classEnded = !!selected?.closed_at || ended;
  const sidebarLibrary = lecturer && lecturerView && sidebar;
  const createLecture = <form className="lecture-create" onSubmit={submitSession}>
    <label>Lecture title<input name="title" required maxLength={120} /></label>
    <label>Lecture PDF<input name="deck" type="file" accept="application/pdf,.pdf" required /></label>
    <button disabled={busy}>Create lecture</button>
  </form>;
  const history = <>
    {items.length === 0 ? <p>No lectures yet.</p> : <ul>{items.map(item => <li key={item.id}>
      <button className="lecture-history-item" disabled={busy} aria-current={selected?.id === item.id ? 'true' : undefined}
        onClick={() => token && (selected?.id === item.id || canLeave()) &&
          void run(() => openLecture(item, token), sidebarLibrary ? 'sidebar' : 'panel')}>
        <span>{item.title}{item.closed_at ? ' (ended)' : ''}</span><ChevronRight size={15} aria-hidden="true" /></button>
    </li>)}</ul>}
  </>;

  function closePanel() {
    setOpen(false);
    trigger.current?.focus();
  }

  async function copyInvitation(code: string) {
    try {
      await navigator.clipboard.writeText(inviteUrl(code));
      setMessage('Invitation link copied.');
    } catch {
      setMessage('Select the invitation link to copy it.');
    }
  }

  return <>
    {sidebarLibrary && <LectureSidebarPopovers sidebar={sidebarLibrary} create={createLecture} history={history} error={sidebarError} />}
    <button ref={trigger} className="lecture-toggle" type="button" aria-expanded={open} aria-controls="lecture-panel"
      onClick={() => setOpen(!open)}><Library size={16} aria-hidden="true" /> Lectures</button>
    <aside id="lecture-panel" className="lecture-panel" aria-labelledby="lecture-panel-title" hidden={!open}
      onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); closePanel(); } }}>
      <header className="lecture-panel-header">
        <h2 id="lecture-panel-title">Lectures</h2>
        <button className="lecture-icon-button" type="button" aria-label="Close lectures" onClick={closePanel}><X size={17} aria-hidden="true" /></button>
      </header>
      {error && <p role="alert" className="lecture-panel-feedback">{error}</p>}
      {message && <p role="status" className="lecture-panel-feedback">{message}</p>}
      {inviteBlocked && <p role="status">This browser is signed in as {account.role === 'lecturer' ? 'Lecturer' : 'Admin'}. To join with code {invite}, open this invitation in a separate browser profile as a Student or Guest.</p>}
      {!demo && authSession === undefined && <p role="status">Checking sign-in…</p>}
      {!demo && authSession === null && !guest && <>
        {auth && <button type="button" disabled={busy} onClick={() => void run(signIn)}>Sign in with Google</button>}
        {!lecturerView && <form onSubmit={joinGuest}>{codeField}<button disabled={busy}>Join as Guest</button></form>}
      </>}
      {guest && <div className="lecture-current">
        <p>{guest.lecture.title}</p>
        {connection === 'unavailable' && <p role="status">This session has ended or is unavailable.</p>}
        <button disabled={busy} onClick={() => { setGuest(undefined); setSelected(undefined); }}>Leave class</button>
      </div>}
      {token && account === undefined && <button disabled={busy} onClick={() => void run(refreshAccount)}>Check account</button>}
      {token && account === null && <form onSubmit={event => {
        event.preventDefault();
        void run(async () => { await request('/register', token, { role: roleChoice }); await refreshAccount(); });
      }}>
        <label>Account role<select value={roleChoice} onChange={event => setRoleChoice(event.target.value === 'lecturer' ? 'lecturer' : 'student')}>
          <option value="student">Student</option><option value="lecturer">Lecturer</option>
        </select></label>
        <p>Use separate Google accounts for Student and Lecturer.</p>
        <button disabled={busy}>Register account</button>
      </form>}
      {account?.role === 'lecturer' && !account.approved && <div className="lecture-current">
        <p>Awaiting approval from an Admin.</p><label>Lecturer account ID<input readOnly value={account.id} onFocus={event => event.currentTarget.select()} /></label>
        <button disabled={busy} onClick={() => void run(refreshAccount)}>Check approval</button>
      </div>}
      {account?.role === 'admin' && <>
        <form onSubmit={approve}>
          <label>Lecturer account ID<input name="lecturer" required maxLength={36} /></label><button disabled={busy}>Approve lecturer</button>
        </form>
        <form onSubmit={lookupAuthor}>
          <label>Session ID<input name="session" required maxLength={36} /></label>
          <label>Question ID<input name="question" required maxLength={36} /></label>
          <button disabled={busy}>Look up author and log access</button>
          {author && <output>Author account ID {author}</output>}
        </form>
      </>}
      {canUseSessions && (lecturer !== lecturerView ? <p><a href={lecturer ? '?workspace=lecturer' : studentWorkspace}>Open {lecturer ? 'Lecturer' : 'Student'} workspace</a></p> : <>
        {lecturer && !sidebarLibrary && selected && <button type="button" className="lecture-new" aria-expanded={creating} disabled={busy}
          onClick={() => setCreating(value => !value)}><Plus size={16} aria-hidden="true" /> New lecture</button>}
        {!lecturer && <form onSubmit={submitSession}>{codeField}<button disabled={busy}>Join lecture</button></form>}
        {lecturer && !sidebarLibrary && (!selected || creating) && createLecture}
        {sidebarLibrary && !selected && <p className="lecture-panel-feedback">Create or open a lecture from the sidebar to manage it here.</p>}
        {selected && <div className="lecture-current">
          <div className="lecture-current-heading"><strong>{selected.title}</strong>
            {(lecturer || classEnded) && <span className="lecture-state" data-ended={classEnded}>{classEnded ? 'Ended' : 'Active'}</span>}</div>
          {!classEnded && selected.code && <>
            <div className="lecture-join-code"><span>Join code</span><output>{selected.code}</output></div>
            <div className="lecture-invite">
              <label>Invitation link<input readOnly value={inviteUrl(selected.code)} onFocus={event => event.currentTarget.select()} /></label>
              <button className="lecture-icon-button" type="button" aria-label="Copy invitation link"
                onClick={() => { if (selected.code) void copyInvitation(selected.code); }}><Copy size={16} aria-hidden="true" /></button>
            </div>
          </>}
          {lecturer && <>
            <div className="lecture-participants">
              <Users size={16} aria-hidden="true" /><output>{selected.participant_count ?? 0} unique participants</output>
              <button className="lecture-icon-button" type="button" aria-label="Refresh participants" disabled={busy}
                onClick={() => void run(async () => setSelected(await (await request(`/${selected.id}`, token)).json()))}><RefreshCw size={16} aria-hidden="true" /></button>
            </div>
            {!classEnded && <details className="lecture-add-deck"><summary><Plus size={15} aria-hidden="true" /> Add another PDF</summary><form onSubmit={addDeck}>
              <label>Additional lecture PDF<input name="deck" type="file" accept="application/pdf,.pdf" required /></label>
              <button disabled={busy}>Add deck</button>
            </form></details>}
            {!classEnded && <button className="lecture-end-action" type="button" disabled={busy} onClick={() => {
              if (!window.confirm('End this lecture permanently?')) return;
              void run(async () => {
                await request(`/${selected.id}/close`, token, {});
                setSelected(await (await request(`/${selected.id}`, token)).json());
                await refreshAccount();
              });
            }}>End class</button>}
          </>}
          {!lecturer && <button disabled={busy} onClick={() => { if (canLeave()) setSelected(undefined); }}>Leave class</button>}
        </div>}
        {!sidebarLibrary && <><h3>History</h3>{history}</>}
      </>)}
      {token && <button className="lecture-sign-out" disabled={busy} onClick={() => void run(async () => {
        if (!canLeave()) return;
        if (demo) { await demo.signOut(); return; }
        const result = await auth?.signOut({ scope: 'local' });
        if (result?.error) throw result.error;
      })}>Sign out</button>}
    </aside>
  </>;
}
