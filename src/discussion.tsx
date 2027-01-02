import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { MessageCircle } from 'lucide-react';
import type { Change, Lasso, ProjectorState, Question, Submission } from '../server/questions';
import type { SessionDeck } from '../server/sessions';
import type { LiveSession, SlidePosition } from './live-session';
import { QuestionSlide } from './question-slide';
import { QuestionPopover } from './question-popover';
import { requestSession, SessionError } from './session-api';

function useDiscussionPoll<T>(session: LiveSession, path: string, enabled = true) {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const { id, token } = session;
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]);
        const next: T = await (await requestSession(`/${id}/${path}`, token, undefined, signal)).json();
        if (!controller.signal.aborted) { setValue(next); setError(''); }
      } catch (cause) {
        if (controller.signal.aborted) return;
        if (cause instanceof SessionError && [401,403,404].includes(cause.status)) setValue(undefined);
        setError('Connection unavailable. Retrying…');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(update, 1800);
      }
    }
    void update();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [enabled, id, token, version, path]);
  return { value, error, refresh: () => setVersion(n => n + 1) };
}

function useQuestionAction(session: LiveSession, refresh: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function send(path: string, payload: object, complete?: () => void) {
    setBusy(true); setError('');
    try {
      await requestSession(`/${session.id}/${path}`, session.token, payload);
      complete?.();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the question.');
    } finally { setBusy(false); refresh(); }
  }
  function change(question: Question, action: Change, body?: string, complete?: () => void) {
    return send(`questions/${question.id}`, { action, revision: question.revision, body }, complete);
  }
  return { busy, error, send, change };
}

function QuestionDetails({ question, decks }: { question: Question; decks: SessionDeck[] }) {
  return <>
    <small>{decks.find(deck => deck.id === question.deck_id)?.name ?? 'Lecture PDF'} · Slide {question.page}</small>
    <p>{question.body}</p><small>{question.author_label} · {question.status}</small>
  </>;
}

export function StudentDiscussion({ session, decks, viewing, ended, open, setOpen }: {
  session: LiveSession; decks: SessionDeck[]; viewing?: SlidePosition; ended: boolean; open: boolean; setOpen: (open: boolean) => void;
}) {
  const [anchor, setAnchor] = useState<SlidePosition>();
  const [lasso, setLasso] = useState<Lasso | null>(null);
  const [marking, setMarking] = useState(false);
  const [body, setBody] = useState('');
  const [anonymous, setAnonymous] = useState(false);
  const [receipt, setReceipt] = useState('');
  const [edit, setEdit] = useState<{ question: Question; body: string }>();
  const submission = useRef<string | undefined>(undefined);
  const list = useDiscussionPoll<Question[]>(session, 'questions', open);
  const actions = useQuestionAction(session, list.refresh);
  const deck = decks.find(item => item.id === anchor?.deck_id);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submission.current ??= crypto.randomUUID();
    const input: Submission = { id: submission.current, body, anonymous, lasso, deck_id: anchor?.deck_id ?? null, page: anchor?.page ?? null };
    void actions.send('questions', input, () => {
      setBody(''); setLasso(null); setMarking(false); setAnonymous(false); setAnchor(viewing);
      submission.current = undefined;
      setReceipt('Question sent privately to your lecturer.');
    });
  }

  const own = list.value?.filter(item => item.mine) ?? [];
  const shown = list.value?.filter(item => item.shown_at) ?? [];
  return <><button type="button" aria-expanded={open} title={ended ? 'View questions from this class' : undefined} onClick={() => { if (!open && !body) setAnchor(viewing); setOpen(!open); }}><MessageCircle size={16} aria-hidden="true" /> Ask Lecturer</button>
  {open && <aside className="assistant question-panel" aria-label="Ask Lecturer">
    <header><h2>Ask Lecturer</h2><button type="button" aria-label="Close questions" onClick={() => setOpen(false)}>×</button></header>
    <div className="question-content">
      {!ended && <form onSubmit={submit} className="question-form">
        <p>{deck && anchor ? `${deck.name} · Slide ${anchor.page}` : 'The live slide will be attached on send.'}</p>
        <button type="button" disabled={!viewing || actions.busy} onClick={() => { setAnchor(viewing); setLasso(null); }}>Use selected slide</button>
        {deck && anchor && <>
          <button type="button" aria-expanded={marking} onClick={() => setMarking(value => !value)}>{marking ? 'Hide slide preview' : 'Mark an area on the slide'}</button>
          {marking && <><p>Draw a shape around the part you want to ask about.</p>
            <QuestionSlide key={`${deck.id}:${anchor.page}`} session={session} deck={deck} page={anchor.page} lasso={lasso} onLasso={setLasso} />
          </>}
          {lasso && <button type="button" onClick={() => setLasso(null)}>Clear marked area</button>}
        </>}
        <label><input type="checkbox" checked={anonymous} onChange={event => setAnonymous(event.currentTarget.checked)} /> Ask anonymously</label>
        {anonymous && <p>Lecturer and classmates see “Anonymous”. An Admin can look up the account.</p>}
        <label>Question<textarea required maxLength={2000} value={body} onChange={event => setBody(event.currentTarget.value)} /></label>
        <button disabled={actions.busy || !body.trim()}>Send privately</button>
      </form>}
      {receipt && <p role="status">{receipt}</p>}
      {(actions.error || list.error) && <p role="alert">{actions.error || list.error}</p>}
      <h3>My questions</h3>
      {list.value && own.length === 0 && <p>No questions yet.</p>}
      {own.map(question => <article key={question.id}>
        <QuestionDetails question={question} decks={decks} />
        {!ended && question.status === 'pending' && !question.shown_at && (edit?.question.id === question.id ? <form onSubmit={event => {
          event.preventDefault(); void actions.change(edit.question, 'edit', edit.body, () => setEdit(undefined));
        }} className="question-form">
          <label>Edit question<textarea required maxLength={2000} value={edit.body} onChange={event => setEdit({ ...edit, body: event.currentTarget.value })} /></label>
          <button disabled={actions.busy || !edit.body.trim()}>Save edit</button><button type="button" onClick={() => setEdit(undefined)}>Cancel</button>
        </form> : <div className="question-actions">
          <button disabled={actions.busy} onClick={() => setEdit({ question, body: question.body })}>Edit</button>
          <button disabled={actions.busy} onClick={() => void actions.change(question, 'withdraw')}>Withdraw</button>
        </div>)}
      </article>)}
      <h3>Shown to class</h3>
      {list.value && shown.length === 0 && <p>No questions have been shown.</p>}
      {shown.map(question => <article key={question.id}><QuestionDetails question={question} decks={decks} /></article>)}
    </div>
  </aside>}</>;
}

function Projector({ session, target }: { session: LiveSession; target: HTMLElement }) {
  const projector = useDiscussionPoll<ProjectorState>(session, 'projector');
  const view = projector.value;
  const deck = view?.decks.find(item => item.id === view.deck_id);
  const [fullscreenError, setFullscreenError] = useState(false);
  return createPortal(<main className="projector" aria-label="Class projector">
    <header><strong>{view?.closed_at ? 'Class ended' : view?.spotlight ? 'Question spotlight' : 'LIVE'}</strong>
      <button onClick={() => void target.requestFullscreen().catch(() => setFullscreenError(true))}>Fullscreen</button></header>
    {(projector.error || fullscreenError) && <p role="status">{projector.error || 'Fullscreen is unavailable.'}</p>}
    {deck && view && <QuestionSlide key={`${deck.id}:${view.page}`} session={session} deck={deck} page={view.page} lasso={view.spotlight?.lasso ?? null} />}
    {view?.spotlight && <article><p>{view.spotlight.body}</p><small>{view.spotlight.author_label}</small></article>}
  </main>, target);
}

export function LecturerQuestions({ session, decks, ended, open, setOpen }: {
  session: LiveSession; decks: SessionDeck[]; ended: boolean; open: boolean; setOpen: (open: boolean) => void;
}) {
  const queue = useDiscussionPoll<Question[]>(session, 'questions');
  const actions = useQuestionAction(session, queue.refresh);
  const [review, setReview] = useState<Question>();
  const [windowError, setWindowError] = useState('');
  const popup = useRef<Window | null>(null);
  const [projector, setProjector] = useState<HTMLElement>();
  useEffect(() => {
    const timer = setInterval(() => { if (popup.current?.closed) { popup.current = null; setProjector(undefined); } }, 700);
    return () => { clearInterval(timer); popup.current?.close(); popup.current = null; };
  }, []);

  function openProjector() {
    if (popup.current && !popup.current.closed) { popup.current.focus(); return; }
    const windowHandle = window.open('', '_blank', 'popup,width=1100,height=750');
    if (!windowHandle) { setWindowError('Allow pop-ups to open the projector.'); return; }
    setWindowError('');
    const doc = windowHandle.document;
    doc.title = 'Lectura Projector';
    document.querySelectorAll('link[rel=stylesheet], style').forEach(node => doc.head.append(node.cloneNode(true)));
    doc.body.className = 'projector-body';
    const root = doc.createElement('div');
    doc.body.replaceChildren(root);
    popup.current = windowHandle;
    setProjector(root);
  }

  const questions = queue.value?.filter(question => question.status === 'pending' || question.status === 'unanswered') ?? [];
  return <>
    <QuestionPopover count={queue.value ? questions.length : undefined} ended={ended} open={open} setOpen={setOpen}>
    <div className="question-actions"><button onClick={openProjector}>Open projector</button>
      <button disabled={actions.busy || ended} onClick={() => void actions.send('projector/live', {})}>Back to LIVE</button></div>
    {(actions.error || queue.error || windowError) && <p role="alert">{actions.error || queue.error || windowError}</p>}
    {queue.value && !questions.length && <p>No pending questions.</p>}
    {questions.map(question => {
      const deck = decks.find(item => item.id === question.deck_id);
      return <article key={question.id}>
        <QuestionDetails question={question} decks={decks} />
        <small> · {new Date(question.created_at).toLocaleTimeString()}</small>
        {question.moderation !== 'clear' && <p>{question.moderation === 'flagged' ? 'Flagged for review' : 'Moderation unavailable'}</p>}
        {!ended && <div className="question-actions">
          <button aria-expanded={review?.id === question.id && review.revision === question.revision}
            onClick={() => setReview(review?.id === question.id && review.revision === question.revision ? undefined : question)}>Review slide</button>
          <button disabled={actions.busy} onClick={() => void actions.change(question, 'answer')}>Mark answered</button>
          <button disabled={actions.busy} onClick={() => void actions.change(question, 'dismiss')}>Dismiss</button>
        </div>}
        {review?.id === question.id && review.revision !== question.revision && <p role="status">The question changed. Review the latest version before showing it.</p>}
        {review?.id === question.id && review.revision === question.revision && deck && <div className="question-form">
          <QuestionSlide key={`${deck.id}:${question.page}`} session={session} deck={deck} page={question.page} lasso={question.lasso} />
          <details><summary>Reference for Admin</summary><p>Session ID {session.id}</p><p>Question ID {question.id}</p></details>
          <button disabled={actions.busy || ended} onClick={() => void actions.change(review, 'publish')}>Show to class</button>
        </div>}
      </article>;
    })}
    </QuestionPopover>
    {projector && <Projector session={session} target={projector} />}
  </>;
}
