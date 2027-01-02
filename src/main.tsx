import { StrictMode, useState } from 'react';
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
import { ArrowUpRight, Circle, Eraser, MessageCircle, MousePointer2, Pencil, Sparkles, Square, Type, ChartSpline, Settings } from 'lucide-react';
import { useSlideInk } from './slide-ink';
import { usePersonalBoard } from './personal-board';
import { allowBoardExit } from './board-navigation';

type ExcalidrawImperativeAPI = Parameters<NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];

const boardTools = [
  ['selection', <MousePointer2 size={18} />, 'Select'],
  ['freedraw', <Pencil size={18} />, 'Draw'],
  ['rectangle', <Square size={18} />, 'Rectangle'],
  ['text', <Type size={18} />, 'Text'],
  ['ellipse', <Circle size={18} />, 'Ellipse'],
  ['arrow', <ArrowUpRight size={18} />, 'Arrow'],
] as const;

function slideToolbar(api: ExcalidrawImperativeAPI | undefined, tool: string) {
  const tools = [...boardTools, ['eraser', <Eraser size={18} />, 'Erase'] as const];
  return <div className="student-board-tools" role="toolbar" aria-label="Slide drawing tools">
      {tools.map(([name, icon, label]) => <button type="button" key={name} title={label} aria-label={label} aria-pressed={tool === name} onClick={() => api?.setActiveTool({ type: name })}>{icon}</button>)}
  </div>;
}

function LecturerHelp({ message, open, onOpen }: { message: string; open: boolean; onOpen: (open: boolean) => void }) {
  return <><button type="button" aria-expanded={open} onClick={() => onOpen(!open)}><MessageCircle size={16} aria-hidden="true" /> Ask Lecturer</button>
    {open && <p className="lecturer-help" role="status">{message}</p>}</>;
}

function App() {
  const [sharedDeck, setSharedDeck] = useState<LectureDeck>();
  const [session, setSession] = useState<LiveSession>();
  const live = useLiveSession(session);
  const boardKey = live.connection === 'unavailable' ? 'unavailable' : session?.id ?? 'local';
  const personalSession = session?.role === 'student' && live.connection !== 'unavailable' ? session : undefined;
  const personalBoard = usePersonalBoard(personalSession);
  const [help, setHelp] = useState<'ai' | 'lecturer'>();
  const assistantOpen = help === 'ai';
  const lecturerOpen = help === 'lecturer';
  const openLecturer = (open: boolean) => setHelp(open ? 'lecturer' : undefined);
  const openAi = (open: boolean) => setHelp(open ? 'ai' : undefined);
  const [mountedBoard, setBoard] = useState<{ key: string; api: ExcalidrawImperativeAPI }>();
  const board = mountedBoard?.key === boardKey ? mountedBoard.api : undefined;
  const [tool, setTool] = useState('selection');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [review, setReview] = useState<{ snapshot: Parameters<typeof applyArrowProposal>[1]; proposal: ArrowProposal }>();
  const [slide, setSlide] = useState<number>();
  const [slideStage, setSlideStage] = useState<HTMLDivElement | null>(null);
  const [questionActions, setQuestionActions] = useState<HTMLDivElement | null>(null);
  const [aiActions, setAiActions] = useState<HTMLDivElement | null>(null);
  const ink = useSlideInk();
  const slideWorkspace = { stage: slideStage, onViewed: setSlide, ink, toolbar: slideToolbar };
  const hasDiscussion = session?.role === 'student' && !!live.position && live.connection !== 'unavailable';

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
        canLeave={() => allowBoardExit(personalBoard.dirty, personalBoard.saving, () =>
          window.confirm(personalBoard.temporary ? 'Discard your temporary whiteboard?' :
            'Discard unsaved whiteboard changes? Choose Cancel to stay and save them.'))}
        closed={session && live.position?.closed_at ? { id: session.id, at: live.position.closed_at } : undefined} />
      <button className="student-nav-link" type="button" disabled><ChartSpline size={14} aria-hidden="true" /> Analytics</button>
      <button className="student-nav-link" type="button" disabled><Settings size={14} aria-hidden="true" /> Settings</button>
      <div className="student-session"><small>{session || sharedDeck ? 'Session' : 'Student workspace'}</small><strong>{session?.title ?? sharedDeck?.file.name.replace(/\.pdf$/i, '') ?? 'No class joined'}</strong></div>
      {sharedDeck && <button className="student-leave" type="button" onClick={() => setSharedDeck(undefined)}>Leave Class</button>}
    </nav>
    <header className="student-header">
      {session ? <SessionSlides key={session.id} session={session} position={live.position} connection={live.connection}
        actions={questionActions} lecturerOpen={lecturerOpen} onLecturerOpen={openLecturer}
        aiActions={aiActions} aiOpen={assistantOpen} onAiOpen={openAi} {...slideWorkspace} />
        : <Slides key={sharedDeck?.id ?? 'local'} sharedDeck={sharedDeck} {...slideWorkspace} />}
    </header>
    <div className="student-content">
    <div className="student-stage">
      <div className="board" aria-label="Whiteboard">
        {(!personalSession || personalBoard.current?.state || personalBoard.temporary) && <Excalidraw key={boardKey}
          initialData={personalBoard.current?.state?.initialData}
          excalidrawAPI={api => setBoard({ key: boardKey, api })}
          onChange={(elements, state) => { setTool(state.activeTool.type); personalBoard.observe(elements); }} />}
        {personalSession && !personalBoard.current?.state && !personalBoard.temporary && <div className="board-load">
          <p role="status">{personalBoard.current?.error ?? 'Loading your whiteboard…'}</p>
          {personalBoard.current?.error && <button type="button" onClick={personalBoard.retry}>Retry</button>}
          {personalBoard.current?.canUseTemporary && <button type="button" onClick={personalBoard.useTemporary}>Use temporary whiteboard</button>}
        </div>}
        <div className="student-board-tools" role="toolbar" aria-label="Whiteboard tools">
          {boardTools.map(([name, icon, label]) => <button type="button" key={name} title={label} aria-label={label} aria-pressed={tool === name} disabled={!board} onClick={() => board?.setActiveTool({ type: name })}>{icon}</button>)}
        </div>
      </div>
      <div ref={setSlideStage} className="student-slide-layer" />
      <div className="student-actions" role="group" aria-label="Help">
        {personalBoard.temporary && <div className="personal-board-save">
          <p role="status">Temporary whiteboard · Changes aren’t saved</p>
          <button type="button" onClick={() => {
            if (!personalBoard.dirty || window.confirm('Discard temporary changes and reload your saved whiteboard?')) personalBoard.retry();
          }}>Retry saved whiteboard</button>
        </div>}
        {personalSession && personalBoard.current?.state && <div className="personal-board-save">
          <p role="status">{personalBoard.saveError || (personalBoard.saving ? 'Saving…' : personalBoard.dirty ? 'Unsaved changes' :
            personalBoard.current.state.revision > 0 ? 'Saved' : '')}</p>
          <button type="button" disabled={!board || !personalBoard.dirty || personalBoard.saving || personalBoard.conflict}
            onClick={() => { if (board) void personalBoard.save(board); }}>Save whiteboard</button>
        </div>}
        <div ref={setQuestionActions}>{!hasDiscussion && <LecturerHelp open={lecturerOpen} onOpen={openLecturer} message={session?.role === 'guest'
          ? 'Joined as Guest. Sign in as a Student to use Ask Lecturer.' : session ? 'Lecturer questions are unavailable right now.' : 'Join a class as a Student to ask your lecturer.'} />}</div>
        {session ? <div ref={setAiActions}>{(session.role !== 'student' || live.connection === 'unavailable') &&
          <button className="ask-ai" type="button" disabled title={session.role === 'guest' ? 'Sign in as a Student to use Ask AI.' : 'Ask AI is unavailable.'}>
            <Sparkles size={16} aria-hidden="true" /> Ask AI</button>}</div> :
          <button className="ask-ai" type="button" aria-expanded={assistantOpen} onClick={() => openAi(!assistantOpen)}><Sparkles size={16} aria-hidden="true" /> Ask AI</button>}
        {!session && assistantOpen && <aside className="assistant student-ai" aria-labelledby="assistant-title">
      <header>
        <div><h1 id="assistant-title">✦ AI Assistant</h1><span>Private to you</span></div>
        <button type="button" aria-label="Close assistant" onClick={() => setHelp(undefined)}>×</button>
      </header>
      <div className="assistant-body">
        {slide && <span className="chip">Slide {String(slide).padStart(2, '0')}</span>}
        <p className="message">Which step do you want to go over? Select an arrow on your board, then ask about it.</p>
        <div className="student-suggestions"><strong>Suggested prompts</strong><div className="suggestions">
          <button className="chip" type="button" onClick={() => setQuestion('Reverse this arrow')}>Reverse this arrow</button>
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
    </div>
    </div>
  </main>;
}

const workspace = location.hash === '#lecturer' || (accountSessionsEnabled && new URLSearchParams(location.search).get('workspace') === 'lecturer') ? <LecturerWorkspace /> : <App />;
createRoot(document.getElementById('root')!).render(<StrictMode>{accountSessionsEnabled
  ? <SignInGate legacy={workspace} hasGoogleSession={hasGoogleSession} googleConfigured={googleConfigured} workspace={user => user.role === 'lecturer' ? <LecturerWorkspace /> : <App />} />
  : workspace}</StrictMode>);
