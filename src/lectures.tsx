import { useState } from 'react';
import type { FormEvent } from 'react';
import { useEffect, useRef } from 'react';
import type { ComponentProps } from 'react';
import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { AccountLectures, accountSessionsEnabled } from './account-lectures';
import type { LecturePanelControl } from './account-lectures';
import { useLiveSession, useSessionDeck } from './live-session';
import type { Connection, LiveSession } from './live-session';
import { LecturerQuestions } from './discussion';
import { QuestionPopover } from './question-popover';
import { LectureSidebarPopovers } from './lecture-sidebar';
import type { LectureLibraryPanel, LectureSidebarControl } from './lecture-sidebar';
import type { LiveState } from '../server/lectures';
import { ChartSpline, Clock, Library, Play, Settings } from 'lucide-react';

export type LectureDeck = { id: string; file: File; live: LiveState; readLive: (signal: AbortSignal) => Promise<LiveState>; advance: (page: number) => Promise<LiveState>; end: () => Promise<void> };

type Lecture = { id: string; title: string; closed_at: string | null; code?: string | null };

function PrivateLectures({ onDeck, onEnded, panel, sidebar }: {
  onDeck: (deck?: LectureDeck) => void; onEnded?: (id: string, closedAt: string) => void;
  panel?: LecturePanelControl; sidebar?: LectureSidebarControl;
}) {
  const [localOpen, setLocalOpen] = useState(false);
  const open = panel?.open ?? localOpen;
  const setOpen = panel?.setOpen ?? setLocalOpen;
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
    const file = new File([await result.blob()], `${lecture.title}.pdf`, { type: 'application/pdf' });
    const path = `/${lecture.id}/live`;
    const readLive = async (signal: AbortSignal): Promise<LiveState> => (await request(path, { signal })).json();
    const live = await readLive(AbortSignal.timeout(8000));
    onDeck({ id: lecture.id, file, live, readLive,
      advance: async page => (await request(path, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ page }), signal: AbortSignal.timeout(8000) })).json(),
      end: () => closeLecture(lecture),
    });
    setSelected(lecture);
    if (sidebar && role === 'lecturer') {
      setOpen(false);
      sidebar.setOpen('new-lecture', false);
      sidebar.setOpen('history', false);
    }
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
    const ended: Lecture = await (await request(`/${lecture.id}/close`, { method: 'POST', signal: AbortSignal.timeout(8000) })).json();
    if (!ended.closed_at) throw Error('Could not close the lecture.');
    setSelected(current => current?.id === ended.id ? { ...current, ...ended } : current);
    setItems(current => current.map(item => item.id === ended.id ? { ...item, ...ended } : item));
    onEnded?.(ended.id, ended.closed_at);
  }

  const sidebarLibrary = account && role === 'lecturer' && sidebar;
  const sessionForm = <form className={role === 'lecturer' ? 'lecture-create' : undefined} onSubmit={submit}>
    {role === 'lecturer' ? <>
      <label>Lecture title<input name="title" required maxLength={120} /></label>
      <label>Lecture PDF<input name="deck" type="file" required accept="application/pdf,.pdf" /></label>
    </> : <label>Join code<input name="code" required maxLength={6} minLength={6} autoCapitalize="characters" /></label>}
    <button disabled={busy}>{role === 'lecturer' ? 'Create lecture' : 'Join lecture'}</button>
  </form>;
  const history = <>
    {items.length === 0 ? <p>No lectures yet.</p> : <ul>{items.map(item => <li key={item.id}>
      <button className="lecture-history-item" disabled={busy} type="button" aria-label={`Open ${item.title}`}
        aria-current={selected?.id === item.id ? 'true' : undefined} onClick={() => void run(() => openDeck(item))}>
        {item.title}{item.closed_at ? ' (ended)' : ''}</button>
    </li>)}</ul>}
  </>;
  return <>
    {sidebarLibrary && <LectureSidebarPopovers sidebar={sidebarLibrary} create={sessionForm} history={history} error={error} />}
    <button className="lecture-toggle" type="button" aria-expanded={open} aria-controls="lecture-panel" onClick={() => setOpen(!open)}><Library size={16} aria-hidden="true" /> Lectures</button>
    <aside id="lecture-panel" className="lecture-panel" aria-label="Lecture sessions" hidden={!open}>
      <h2>Lectures</h2>
      {!account ? <form onSubmit={signIn}>
        <label>Test role<select value={role} onChange={e => setRole(e.target.value)}><option value="student">Student</option><option value="lecturer">Lecturer</option></select></label>
        <label>Test account key<input type="password" required value={key} onChange={e => setKey(e.target.value)} autoComplete="off" /></label>
        <button disabled={busy}>Continue</button>
      </form> : <>
        {!sidebarLibrary && sessionForm}
        {selected && <div className="lecture-current">
          <p>{selected.title}</p>
          {selected.closed_at ? <span>Ended</span> : selected.code && <output>Join code: {selected.code}</output>}
          {role === 'lecturer' && !selected.closed_at && <button disabled={busy} type="button" onClick={() => void run(() => closeLecture(selected))}>Close lecture</button>}
        </div>}
        {!sidebarLibrary && <><h3>History</h3>{history}</>}
        <button disabled={busy} type="button" onClick={() => { setAccount(''); setItems([]); setSelected(undefined); setError(''); onDeck(undefined); }}>Sign out</button>
      </>}
      {error && <p role="alert">{error}</p>}
    </aside>
  </>;
}



export function Lectures({ onDeck, onEnded, onSession, lecturerView, connection, closed, canLeave, panel, sidebar }: {
  onDeck: (deck?: LectureDeck) => void; onEnded?: (id: string, at: string) => void;
  onSession: (session?: LiveSession) => void; lecturerView?: boolean; connection?: Connection;
  closed?: { id: string; at: string };
  canLeave?: () => boolean;
  panel?: LecturePanelControl;
  sidebar?: LectureSidebarControl;
}) {
  return accountSessionsEnabled
    ? <AccountLectures onSession={onSession} lecturerView={lecturerView} connection={connection} closed={closed} canLeave={canLeave} panel={panel} sidebar={sidebar} />
    : <PrivateLectures onDeck={onDeck} onEnded={onEnded} panel={panel} sidebar={sidebar} />;
}

// TAMBAHAN 2: halaman dosen (Lecturer Workspace)
GlobalWorkerOptions.workerSrc = pdfWorker;
type Api = Parameters<NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];
type Zoom = ReturnType<Api['getAppState']>['zoom']['value'];

const tools = [['selection', '↖', 'Select'], ['freedraw', '✎', 'Draw'], ['eraser', '⌫', 'Erase'], ['rectangle', '□', 'Rectangle'], ['text', 'T', 'Text'], ['ellipse', '○', 'Ellipse'], ['arrow', '↗', 'Arrow']] as const;
// Sample data: the backend has no question endpoint yet.
const samples = [5, 7, 6].map((slide, i) => ({ id: i, slide, time: i ? '10:34 AM' : '10:33 AM', text: 'Apa maksud dari preorder, inorder, dan postorder?', done: false }));
const tabs = ['All', 'From This Slide', 'Resolved'] as const;

function Page({ deck, page, preview = false }: { deck: PDFDocumentProxy; page: number; preview?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    setFailed(false);
    let cancelled = false;
    let task: RenderTask | undefined;
    void deck.getPage(page).then(slide => {
      const canvas = ref.current;
      if (cancelled || !canvas) return;
      const viewport = slide.getViewport({ scale: 1500 / slide.getViewport({ scale: 1 }).width });
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      task = slide.render({ canvas, viewport });
      return task.promise;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; task?.cancel(); };
  }, [deck, page, retry]);
  return <><canvas ref={ref} hidden={failed} />{failed && <span role={preview ? undefined : 'alert'}>Could not render slide {page}.
    {!preview && <button type="button" onClick={() => setRetry(value => value + 1)}>Retry</button>}</span>}</>;
}

export function LecturerWorkspace() {
  const [file, setFile] = useState<File>();
  const [privateDeck, setPrivateDeck] = useState<LectureDeck>();
  const [privateBusy, setPrivateBusy] = useState(false);
  const [privateError, setPrivateError] = useState('');
  const [session, setSession] = useState<LiveSession>();
  const live = useLiveSession(session);
  const liveDeck = live.position?.decks.find(deck => deck.id === live.position?.deck_id);
  const opened = useSessionDeck(session, liveDeck);
  const presenting = !!session;
  const activeFile = presenting ? opened.file : privateDeck?.file ?? file;
  const [parsed, setParsed] = useState<{ file: File; pdf: PDFDocumentProxy }>();
  const deck = parsed?.file === activeFile ? parsed?.pdf : undefined;
  const [error, setError] = useState('');
  const [localPage, setPage] = useState(1);
  const page = live.position?.page ?? localPage;
  const canPresent = !presenting ? !privateBusy && !privateDeck?.live.closed_at : (!!live.position && !live.position.closed_at && live.connection === 'connected' && !live.writing);
  const [board, setBoard] = useState<Api>();
  const [tool, setTool] = useState('selection');
  const [zoom, setZoom] = useState(1);
  const [seconds, setSeconds] = useState(0);
  const [questions, setQuestions] = useState(samples);
  const [activePanel, setActivePanel] = useState<'lectures' | 'questions' | LectureLibraryPanel | null>(accountSessionsEnabled ? 'lectures' : null);
  const [newLectureSlot, setNewLectureSlot] = useState<HTMLDivElement | null>(null);
  const [historySlot, setHistorySlot] = useState<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<(typeof tabs)[number]>('All');
  const [selected, setSelected] = useState<number | null>(null);
  const notes = useRef(new Map<number, ReturnType<Api['getSceneElements']>>());
  const liveNotes = useRef(new Map<string, ReturnType<Api['getSceneElements']>>());
  const liveShown = useRef<{ session: string; slide: string } | undefined>(undefined);
  const shown = useRef(1);
  const slideLayer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setSeconds(value => value + 1), 1000);
    return () => clearInterval(timer);
  }, []);

  const initialPage = privateDeck?.live.page ?? 1;
  useEffect(() => {
    setParsed(undefined); setError('');
    if (!presenting) {
      setPage(initialPage); setPrivateError('');
      notes.current.clear(); shown.current = initialPage;
      board?.updateScene({ elements: [] });
    }
    if (!activeFile) return;
    let cancelled = false;
    let task: ReturnType<typeof getDocument> | undefined;
    void activeFile.arrayBuffer().then(data => {
      if (cancelled) return;
      task = getDocument({ data: new Uint8Array(data) });
      return task.promise;
    }).then(pdf => { if (!cancelled && pdf) setParsed({ file: activeFile, pdf }); }).catch(() => { if (!cancelled) setError('Could not open this PDF.'); });
    return () => { cancelled = true; void task?.destroy().catch(() => undefined); };
  }, [activeFile, board, presenting, initialPage]);

  const sessionId = session?.id;
  const slide = liveDeck && `${liveDeck.id}:${page}`;
  useEffect(() => {
    if (!accountSessionsEnabled || !board) return;
    const previous = liveShown.current;
    if (previous?.session === sessionId && previous?.slide === slide) return;
    if (previous && previous.session === sessionId) liveNotes.current.set(previous.slide, board.getSceneElements());
    else liveNotes.current.clear();
    liveShown.current = sessionId && slide ? { session: sessionId, slide } : undefined;
    board.updateScene({ elements: (slide && liveNotes.current.get(slide)) || [], captureUpdate: CaptureUpdateAction.NEVER });
    board.history.clear();
  }, [board, sessionId, slide]);

  // Each slide keeps its own annotations.
  async function privateMutation(action: () => Promise<unknown>) {
    setPrivateBusy(true); setPrivateError('');
    try { await action(); return true; }
    catch { setPrivateError('Could not update the shared lecture. Check your connection and retry.'); return false; }
    finally { setPrivateBusy(false); }
  }

  async function go(next: number) {
    if (presenting) {
      if (canPresent && liveDeck && next >= 1 && next <= liveDeck.page_count && next !== page) {
        void live.setLive({ deck_id: liveDeck.id, page: next });
      }
      return;
    }
    if (!board || !deck || !canPresent || next < 1 || next > deck.numPages || next === shown.current) return;
    if (privateDeck && !await privateMutation(() => privateDeck.advance(next))) return;
    notes.current.set(shown.current, board.getSceneElements());
    board.updateScene({ elements: notes.current.get(next) ?? [], captureUpdate: CaptureUpdateAction.NEVER });
    board.history.clear();
    shown.current = next;
    setPage(next);
  }

  function changeZoom(step: number) {
    if (!board) return;
    const { zoom, scrollX, scrollY, width, height } = board.getAppState();
    const value = Math.min(3, Math.max(0.5, Math.round((zoom.value + step) * 10) / 10));
    board.updateScene({ appState: { zoom: { value: value as Zoom },
      scrollX: scrollX + width / 2 / value - width / 2 / zoom.value,
      scrollY: scrollY + height / 2 / value - height / 2 / zoom.value } });
  }

  const open = questions.filter(q => !q.done);
  const visible = questions.filter(q => tab === 'Resolved' ? q.done : !q.done && (tab === 'All' || q.slide === page));
  const activeId = visible.find(q => q.id === selected)?.id ?? visible[0]?.id;
  const clock = [seconds / 3600, seconds / 60 % 60, seconds % 60].map(n => String(Math.floor(n)).padStart(2, '0')).join(':');
  const questionsOpen = activePanel === 'questions';
  const openQuestions = (value: boolean) => setActivePanel(current => value ? 'questions' : current === 'questions' ? null : current);
  const openLectures = (value: boolean) => setActivePanel(current => value ? 'lectures' : current === 'lectures' ? null : current);
  const librarySidebar: LectureSidebarControl = {
    newLecture: newLectureSlot,
    history: historySlot,
    active: activePanel === 'new-lecture' || activePanel === 'history' ? activePanel : null,
    setOpen: (panel, open) => setActivePanel(current => open ? panel : current === panel ? null : current),
  };

  return <main className="lecturer" aria-label="Lectura lecturer workspace">
    <nav className="lec-side">
      <p className="lec-brand">Lectura</p>
      <div className="lecture-sidebar-slot" ref={setNewLectureSlot} />
      <span className="lec-nav active"><Play size={14} aria-hidden="true" /> Live Session</span>
      <span className="lec-nav2"><ChartSpline size={14} aria-hidden="true" /> Analytics</span>
      <div className="lecture-sidebar-slot" ref={setHistorySlot} />
      <span className="lec-nav2"><Settings size={14} aria-hidden="true" /> Settings</span>
      <div className="lec-session"><small>Live session</small>{activeFile ? activeFile.name.replace(/\.pdf$/i, '') : 'No lecture yet'}</div>
      {!accountSessionsEnabled && <div className="lec-class">● LQ01<br />Data Structures<small>30 students (sample)</small></div>}
      <button type="button" className="lec-end" onClick={() => {
        if (privateDeck) { if (canPresent && window.confirm('End this lecture permanently?')) void privateMutation(privateDeck.end); return; }
        openLectures(true);
      }}>{accountSessionsEnabled ? 'Manage session' : '□ End Class'}</button>
      {privateDeck?.live.closed_at && <p role="status">Class ended</p>}
      {privateError && <p role="alert">{privateError}</p>}
    </nav>

    <section className="lec-stage" aria-label="Slide and whiteboard">
      <div className="lec-topbar" aria-label="Presentation controls">
        <div className="lec-live-controls">
          {live.position && <label className="lec-deck-control"><span>Live deck</span><select aria-label="Live deck" value={live.position.deck_id} disabled={!canPresent} onChange={event => {
            void live.setLive({ deck_id: event.currentTarget.value, page: 1 });
          }}>{live.position.decks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
          {session && <output className="lec-live-status" data-live={live.connection === 'connected' && !live.position?.closed_at}>
            {live.position?.closed_at ? 'Ended' : live.connection === 'connected' ? `LIVE · Slide ${page}` :
              live.connection === 'reconnecting' ? `Reconnecting${liveDeck ? ` · Slide ${page}` : ''}` :
                live.connection === 'unavailable' ? 'Session unavailable' : 'Connecting…'}
          </output>}
          {live.writeError && <p className="lec-live-error" role="alert">{live.writeError}</p>}
        </div>
        <div className="lec-workspace-actions">
          <span className="lec-clock" aria-label="Elapsed time"><Clock size={15} aria-hidden="true" /> {clock}</span>
          <div className="lec-lecture-menu">
            <Lectures onDeck={setPrivateDeck} onEnded={(id, at) => setPrivateDeck(current => current?.id === id ? { ...current, live: { ...current.live, closed_at: at } } : current)} onSession={setSession}
              lecturerView connection={live.connection} closed={session && live.position?.closed_at ? { id: session.id, at: live.position.closed_at } : undefined}
              sidebar={librarySidebar} panel={{ open: activePanel === 'lectures', setOpen: openLectures }} />
          </div>
        </div>
      </div>
    {deck && <section className="lec-carousel" aria-label="Slides">
      {deck && <>
        <button type="button" className="lec-arrow" aria-label="Previous slide" disabled={!canPresent || page === 1} onClick={() => go(page - 1)}>‹</button>
        {[-2, -1, 0, 1, 2].map(offset => {
          const n = page + offset;
          return <div className="lec-slot" key={offset}>{n >= 1 && n <= deck.numPages &&
            <button type="button" className={`lec-thumb d${Math.abs(offset)}`} aria-label={`Slide ${n}`} aria-current={offset === 0 ? 'page' : undefined} disabled={!canPresent} onClick={() => go(n)}><Page key={n} deck={deck} page={n} preview /></button>}
            {offset === 0 && (!accountSessionsEnabled || (live.connection === 'connected' && !live.position?.closed_at)) && <span className="lec-live">● LIVE {String(page).padStart(2, '0')}</span>}</div>;
        })}
        <button type="button" className="lec-arrow" aria-label="Next slide" disabled={!canPresent || page === deck.numPages} onClick={() => go(page + 1)}>›</button>
      </>}
    </section>}

    <div className="lec-surface">
      <div className="lec-page" ref={slideLayer}>{deck && <Page key={page} deck={deck} page={page} />}</div>
      <div className="lec-draw">
        <Excalidraw excalidrawAPI={setBoard} initialData={{ appState: { viewBackgroundColor: 'transparent' } }}
          onChange={(_, state) => {
            setTool(state.activeTool.type); setZoom(state.zoom.value);
            const z = state.zoom.value;
            const limit = (scroll: number, size: number) => {
              const spare = size - size * z;
              return Math.min(Math.max(scroll * z, Math.min(0, spare) - 40), Math.max(0, spare) + 40) / z;
            };
            const x = limit(state.scrollX, state.width), y = limit(state.scrollY, state.height);
            if (Math.abs(x - state.scrollX) > 0.5 || Math.abs(y - state.scrollY) > 0.5) {
              board?.updateScene({ appState: { scrollX: x, scrollY: y } });
              return;
            }
            if (slideLayer.current) slideLayer.current.style.transform = `translate(${state.scrollX * state.zoom.value}px, ${state.scrollY * state.zoom.value}px) scale(${state.zoom.value})`;
          }} />
      </div>
      {!deck && (presenting ? <div className="lec-empty" role="status">
        {opened.error ?? (error || (live.connection === 'unavailable' ? 'Session unavailable.' : 'Opening lecture slides…'))}
        {opened.error && <button onClick={opened.retry}>Retry</button>}
      </div> : <label className="lec-empty">{error || (file ? 'Opening PDF…' : 'Open a lecture PDF')}<input type="file" accept="application/pdf,.pdf" onChange={e => setFile(e.target.files?.[0])} /></label>)}
      <div className="lec-tools" role="toolbar" aria-label="Whiteboard tools">
        {tools.map(([name, icon, label]) => <button type="button" key={name} title={label} aria-label={label} aria-pressed={tool === name} onClick={() => board?.setActiveTool({ type: name })}>{icon}</button>)}
      </div>
      <div className="lec-zoom">
        <button type="button" aria-label="Zoom out" onClick={() => changeZoom(-0.1)}>−</button>
        <output>{Math.round(zoom * 100)}%</output>
        <button type="button" aria-label="Zoom in" onClick={() => changeZoom(0.1)}>+</button>
      </div>
    </div>
    </section>
    {session && <LecturerQuestions key={session.id} session={session} decks={live.position?.decks ?? []} ended={!!live.position?.closed_at}
      open={questionsOpen} setOpen={openQuestions} />}
    {!accountSessionsEnabled && <QuestionPopover count={open.length} open={questionsOpen} setOpen={openQuestions}>
          <div className="lec-tabs">{tabs.map(name => <button type="button" key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}{name === 'All' && ` (${open.length})`}</button>)}</div>
          <div className="lec-list">
              {visible.map(q => <article key={q.id} className={!q.done && activeId === q.id ? 'active' : ''} onClick={() => setSelected(q.id)}>
                <button type="button" className="lec-question" onClick={() => setSelected(q.id)}><span>Slide {q.slide}</span>{q.time}<strong>{q.text}</strong>Anonymous Student</button>
                {!q.done && activeId === q.id && <div className="lec-actions" onClick={e => e.stopPropagation()}>
                  <button type="button" disabled={!!privateDeck} onClick={() => go(q.slide)}>Review question</button>
                  <button type="button" onClick={() => { setQuestions(list => [...list.filter(x => x.id !== q.id), q]); setSelected(null); }}>Answer later</button>
                  <button type="button" onClick={() => setQuestions(list => list.map(x => x.id === q.id ? { ...x, done: !x.done } : x))}>Mark answered</button>
                </div>}
              </article>)}
              {visible.length === 0 && <p>{tab === 'From This Slide' ? 'No question from this slide' : 'No questions here.'}</p>}
          </div>
          <div className="lec-insight"><b>AI Insight (sample)</b>Several students are asking about traversal orders.</div>
    </QuestionPopover>}
  </main>;
}
