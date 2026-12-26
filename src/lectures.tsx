import { useState } from 'react';
import type { FormEvent } from 'react';

type Lecture = { id: string; title: string; closed_at: string | null; code?: string | null };

export function Lectures({ onDeck }: { onDeck: (file?: File) => void }) {
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState('student');
  const [key, setKey] = useState('');
  const [account, setAccount] = useState('');
  const [items, setItems] = useState<Lecture[]>([]);
  const [selected, setSelected] = useState<Lecture>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function request(path: string, options: RequestInit = {}, token = account) {
    const headers = new Headers(options.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(`/api/lectures${path}`, { ...options, headers, cache: 'no-store' });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? 'Could not reach the lecture server.');
    return response;
  }
  async function run(action: () => Promise<void>) {
    setBusy(true); setError('');
    try { await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : 'Lecture request failed.'); }
    finally { setBusy(false); }
  }
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await run(async () => { setItems(await (await request('/history', {}, key.trim())).json()); setAccount(key.trim()); setKey(''); });
  }
  async function openDeck(lecture: Lecture) {
    const result = await request(`/${lecture.id}/deck`);
    onDeck(new File([await result.blob()], `${lecture.title}.pdf`, { type: 'application/pdf' }));
    setSelected(lecture);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = new FormData(event.currentTarget);
    await run(async () => {
      const response = role === 'lecturer'
        ? await request('', { method: 'POST', body })
        : await request('/join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: String(body.get('code')).trim().toUpperCase() }) });
      const lecture: Lecture = await response.json();
      setSelected(lecture);
      setItems(await (await request('/history')).json());
      await openDeck(lecture);
    });
  }
  async function closeLecture(lecture: Lecture) {
    await run(async () => {
      const ended: Lecture = await (await request(`/${lecture.id}/close`, { method: 'POST' })).json();
      setSelected({ ...lecture, ...ended });
      setItems(await (await request('/history')).json());
    });
  }

  return <>
    <button className="lecture-toggle" type="button" aria-expanded={open} aria-controls="lecture-panel" onClick={() => setOpen(!open)}>Lectures</button>
    <aside id="lecture-panel" className="lecture-panel" aria-label="Lecture sessions" hidden={!open}>
      <h2>Lectures</h2>
      {!account ? <form onSubmit={signIn}>
        <label>Test role<select value={role} onChange={e => setRole(e.target.value)}><option value="student">Student</option><option value="lecturer">Lecturer</option></select></label>
        <label>Test account key<input type="password" required value={key} onChange={e => setKey(e.target.value)} autoComplete="off" /></label>
        <button disabled={busy}>Continue</button>
      </form> : <>
        <form onSubmit={submit}>
          {role === 'lecturer' ? <>
            <label>Lecture title<input name="title" required maxLength={120} /></label>
            <label>Lecture PDF<input name="deck" type="file" required accept="application/pdf,.pdf" /></label>
          </> : <label>Join code<input name="code" required maxLength={6} minLength={6} autoCapitalize="characters" /></label>}
          <button disabled={busy}>{role === 'lecturer' ? 'Create lecture' : 'Join lecture'}</button>
        </form>
        {selected && <div className="lecture-current">
          <p>{selected.title}</p>
          {selected.closed_at ? <span>Ended</span> : selected.code && <output>Join code: {selected.code}</output>}
          {role === 'lecturer' && !selected.closed_at && <button disabled={busy} type="button" onClick={() => void closeLecture(selected)}>Close lecture</button>}
        </div>}
        <h3>History</h3>
        {items.length === 0 ? <p>No lectures yet.</p> : <ul>{items.map(item => <li key={item.id}>
          <button disabled={busy} type="button" aria-label={`Open ${item.title}`} onClick={() => void run(() => openDeck(item))}>{item.title}{item.closed_at ? ' (ended)' : ''}</button>
        </li>)}</ul>}
        <button disabled={busy} type="button" onClick={() => { setAccount(''); setItems([]); setSelected(undefined); setError(''); onDeck(undefined); }}>Sign out</button>
      </>}
      {error && <p role="alert">{error}</p>}
    </aside>
  </>;
}
