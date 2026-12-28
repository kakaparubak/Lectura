import { StrictMode, useRef, useState } from 'react';
import type { ComponentProps, FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { SignInGate } from './login';
import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw';
import { applyArrowProposal } from './arrow';
import type { ArrowProposal } from './arrow';
import '@excalidraw/excalidraw/index.css';
import '@fontsource/instrument-serif';
import '@fontsource-variable/manrope';
import { Slides } from './slides';
import { Lectures, LecturerWorkspace } from './lectures';
import type { LectureDeck } from './lectures';
import { SessionSlides } from './slides';
import { accountSessionsEnabled, googleConfigured, hasGoogleSession } from './account-lectures';
import { useLiveSession } from './live-session';
import type { LiveSession } from './live-session';
import './style.css';
import './student-workspace.css';
import { ArrowUpRight, Circle, Eraser, MousePointer2, Pencil, Square, Type } from 'lucide-react';
import { AskLecturer } from './AskLecturer';

type ExcalidrawImperativeAPI = Parameters<NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];

const boardTools = [
  ['selection', <MousePointer2 size={18} />, 'Select'],
  ['freedraw', <Pencil size={18} />, 'Draw'],
  ['rectangle', <Square size={18} />, 'Rectangle'],
  ['text', <Type size={18} />, 'Text'],
  ['ellipse', <Circle size={18} />, 'Ellipse'],
  ['arrow', <ArrowUpRight size={18} />, 'Arrow'],
] as const;

const suggestions = ['Explain this slide', 'Help with my diagram', 'Give me an example'];

function SlideInk({ page }: { page: number }) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI>();
  const [tool, setTool] = useState('selection');
  const notes = useRef(new Map<number, ReturnType<ExcalidrawImperativeAPI['getSceneElements']>>());
  const tools = [...boardTools, ['eraser', <Eraser size={18} />, 'Erase'] as const];

  return <div className="slide-ink">
    <Excalidraw key={page} excalidrawAPI={setApi}
      initialData={{ elements: notes.current.get(page) ?? [], appState: { viewBackgroundColor: 'transparent' } }}
      onChange={(elements, state) => {
        notes.current.set(page, elements);
        setTool(state.activeTool.type);
        
        if (state.scrollX || state.scrollY || state.zoom.value !== 1) {
          api?.updateScene({ appState: { scrollX: 0, scrollY: 0, zoom: { value: 1 as typeof state.zoom.value } } });
        }
      }} />
    <div className="student-board-tools" role="toolbar" aria-label="Slide drawing tools">
      {tools.map(([name, icon, label]) => <button type="button" key={name} title={label} aria-label={label} aria-pressed={tool === name} onClick={() => api?.setActiveTool({ type: name })}>{icon}</button>)}
    </div>
  </div>;
}

function App() {
  const [sharedDeck, setSharedDeck] = useState<LectureDeck>();
  const [session, setSession] = useState<LiveSession>();
  const live = useLiveSession(session);
  const boardKey = live.connection === 'unavailable' ? 'unavailable' : session?.id ?? 'local';
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [board, setBoard] = useState<ExcalidrawImperativeAPI>();
  const [tool, setTool] = useState('selection');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [review, setReview] = useState<{ snapshot: Parameters<typeof applyArrowProposal>[1]; proposal: ArrowProposal }>();
  const [slide, setSlide] = useState<number>();
  const [slideStage, setSlideStage] = useState<HTMLDivElement | null>(null);
  const [asking, setAsking] = useState(false);

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!board || busy || !question.trim()) return;
    setReview(undefined);
    const selection = board.getAppState().selectedElementIds;
    const selected = board.getSceneElements().filter(element => selection[element.id]);
    const arrow = selected[0];
    if (selected.length !== 1 || arrow?.type !== 'arrow' || arrow.locked) {
      setStatus('Select one unlocked arrow on the whiteboard first.');
      return;
    }
    const snapshot = { ...arrow, type: 'arrow' as const };
    setBusy(true);
    setStatus('Asking Pi…');
    try {
      const response = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        question, arrow: { id: arrow.id, startArrowhead: arrow.startArrowhead, endArrowhead: arrow.endArrowhead },
      }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? 'Pi request failed.');
      if (result.kind === 'reverse') {
        setReview({ snapshot, proposal: result });
        setStatus('Proposal ready. The board has not changed.');
      } else setStatus(result.message);
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Pi request failed.'); }
    finally { setBusy(false); }
  }

  function accept() {
    if (!board || !review) return;
    const elements = applyArrowProposal(board.getSceneElementsIncludingDeleted(), review.snapshot, review.proposal, crypto.getRandomValues(new Uint32Array(1))[0]);
    setReview(undefined);
    if (!elements) { setStatus('This arrow changed. Select it and ask again.'); return; }
    board.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    setStatus('Arrow reversed. Use the whiteboard’s Undo to revert it.');
  }

  return <main className="student" aria-label="Lectura student workspace">
    <nav className="student-nav" aria-label="Student navigation">
      <div className="student-brand">Lectura</div>
      <Lectures onDeck={setSharedDeck} onSession={setSession} connection={live.connection}
        closed={session && live.position?.closed_at ? { id: session.id, at: live.position.closed_at } : undefined} />
      <button className="student-nav-link" type="button" disabled>Analytics</button>
      <button className="student-nav-link" type="button" disabled>Settings</button>
      <div className="student-session"><small>{session || sharedDeck ? 'Session' : 'Student workspace'}</small><strong>{session?.title ?? sharedDeck?.file.name.replace(/\.pdf$/i, '') ?? 'No class joined'}</strong></div>
      {sharedDeck && <button className="student-leave" type="button" onClick={() => setSharedDeck(undefined)}>Leave Class</button>}
    </nav>
    <header className="student-header">
      {session ? <SessionSlides key={session.id} session={session} position={live.position} connection={live.connection} stage={slideStage} />
        : <Slides key={sharedDeck?.id ?? 'local'} sharedDeck={sharedDeck} stage={slideStage} onViewed={setSlide} />}
      {!accountSessionsEnabled && <div className="student-actions" aria-label="Help">
        <button type="button" disabled title="Not connected in this preview">Ask Lecturer</button>
        <button type="button" aria-expanded={assistantOpen} onClick={() => setAssistantOpen(open => !open)}>✦ Ask AI</button>
      </div>}
    </header>
    <div className={`student-content${assistantOpen || asking ? ' assistant-open' : ''}`}>
    <div className="student-stage">
      <div className="board" aria-label="Whiteboard">
        <Excalidraw key={boardKey} excalidrawAPI={setBoard} onChange={(_, state) => setTool(state.activeTool.type)} />
        <div className="student-board-tools" role="toolbar" aria-label="Whiteboard tools">
          {boardTools.map(([name, icon, label]) => <button type="button" key={name} title={label} aria-label={label} aria-pressed={tool === name} onClick={() => board?.setActiveTool({ type: name })}>{icon}</button>)}
        </div>
      </div>
      <div ref={setSlideStage} className="student-slide-layer" />
      <SlideInk key={sharedDeck?.id ?? 'local'} page={slide ?? 1} />
    </div>
    {asking && <AskLecturer slide={slide} onClose={() => setAsking(false)} />}
    {assistantOpen && <aside className="assistant" aria-labelledby="assistant-title">
      <header>
        <div><h1 id="assistant-title">✦ AI Assistant</h1><span>Private to you</span></div>
        <button type="button" aria-label="Close assistant" onClick={() => setAssistantOpen(false)}>×</button>
      </header>
      <div className="assistant-body">
        {slide && <span className="chip">Slide {String(slide).padStart(2, '0')}</span>}
        <p className="message">Which step do you want to go over? Select an arrow on your board, then ask about it.</p>
        <div className="student-suggestions"><strong>Suggested prompts</strong><div className="suggestions">
          {suggestions.map(text => <button className="chip" type="button" key={text} onClick={() => setQuestion(text)}>{text}</button>)}
        </div></div>
        <p className="note">Private test: Pi can only reverse a selected arrow. Only your question and that arrow’s ID and arrowheads are sent.</p>
        <p role="status">{status}</p>
        {review && <div className="arrow-review">
          <p>{review.proposal.message}</p>
          <p>Preview: swap the selected arrow’s start and end arrowheads.</p>
          <button type="button" onClick={accept}>Accept edit</button>{' '}
          <button type="button" onClick={() => { setReview(undefined); setStatus('Proposal dismissed.'); }}>Dismiss</button>
        </div>}
      </div>
      <form onSubmit={ask}>
        <textarea aria-label="Question for the assistant" value={question} maxLength={500} rows={1} placeholder="Ask about this slide…"
          onChange={event => setQuestion(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit(); } }} />
        <button type="submit" aria-label="Send to Pi" disabled={busy || !question.trim()}>↑</button>
      </form>
    </aside>}
    </div>
  </main>;
}

const workspace = location.hash === '#lecturer' || (accountSessionsEnabled && new URLSearchParams(location.search).get('workspace') === 'lecturer') ? <LecturerWorkspace /> : <App />;
createRoot(document.getElementById('root')!).render(<StrictMode>{accountSessionsEnabled
  ? <SignInGate legacy={workspace} hasGoogleSession={hasGoogleSession} googleConfigured={googleConfigured} workspace={user => user.role === 'lecturer' ? <LecturerWorkspace /> : <App />} />
  : workspace}</StrictMode>);