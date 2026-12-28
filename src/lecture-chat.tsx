import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { Sparkles } from 'lucide-react';
import type { ChatTurn } from '../server/chat';
import type { Citation } from '../server/lecture-material';
import type { Lasso } from '../server/questions';
import type { SessionDeck } from '../server/sessions';
import type { LiveSession, SlidePosition } from './live-session';
import { QuestionSlide } from './question-slide';
import { requestSession, SessionError } from './session-api';

type ChatPage = { turns: ChatTurn[]; available: boolean };
type PendingTurn = { signature: string; id: string };

function SourceDialog({ session, source, close }: { session: LiveSession; source: Citation; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return createPortal(<dialog ref={dialog} className="lecture-source" aria-labelledby="lecture-source-title" onClose={close}>
    <header><h2 id="lecture-source-title">{source.deck_name} · Slide {source.page}</h2>
      <form method="dialog"><button type="submit">Close source</button></form>
    </header>
    <QuestionSlide session={{ ...session, id: source.session_id }}
      deck={{ id: source.deck_id, name: source.deck_name, page_count: source.page_count }} page={source.page} lasso={null} />
    <blockquote>{source.quote}</blockquote>
  </dialog>, document.body);
}

export function LectureChat({ session, decks, viewing, open, setOpen }: {
  session: LiveSession; decks: SessionDeck[]; viewing?: SlidePosition; open: boolean; setOpen: (open: boolean) => void;
}) {
  const path = `/${session.id}/chat`;
  const [chat, setChat] = useState<ChatPage>();
  const [question, setQuestion] = useState('');
  const [marked, setMarked] = useState<{ slide: SlidePosition; area: Lasso | null }>();
  const [source, setSource] = useState<Citation>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'loading' | 'asking'>();
  const controller = useRef<AbortController | undefined>(undefined);
  const retry = useRef<PendingTurn | undefined>(undefined);
  const listEnd = useRef<HTMLDivElement>(null);
  const selected = marked?.slide ?? viewing;
  const deck = decks.find(item => item.id === selected?.deck_id);
  const first = chat?.turns[0]?.revision;
  const last = chat?.turns.at(-1)?.revision;
  const token = session.token;

  useEffect(() => () => {
    controller.current?.abort();
    controller.current = undefined;
  }, [path, token]);

  const refresh = useCallback(async (before?: number) => {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setBusy('loading');
    setError('');
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]);
      const query = before ? `?before=${before}` : '';
      const response = await requestSession(path + query, token, undefined, signal);
      const next: ChatPage = await response.json();
      if (!request.signal.aborted) setChat(previous => before && previous ? {
        ...next, turns: [...next.turns, ...previous.turns],
      } : next);
    } catch (cause) {
      if (!request.signal.aborted) {
        if (cause instanceof SessionError && [401, 403, 404].includes(cause.status)) setChat(undefined);
        setError('Could not load your chat history. Try again.');
      }
    } finally {
      if (controller.current === request) {
        controller.current = undefined;
        setBusy(undefined);
      }
    }
  }, [path, token]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  useEffect(() => {
    if (open && last) listEnd.current?.scrollIntoView({ block: 'nearest' });
  }, [open, last]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!chat?.available || !question.trim() || controller.current) return;
    const payload = { question: question.trim(), slide: selected, area: marked?.area ?? undefined, revision: last ?? 0 };
    const signature = JSON.stringify(payload);
    if (retry.current?.signature !== signature) retry.current = { signature, id: crypto.randomUUID() };
    const request = new AbortController();
    controller.current = request;
    setBusy('asking');
    setError('');
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(36_000)]);
      const response = await requestSession(path, token, { ...payload, id: retry.current.id }, signal);
      const turn: ChatTurn = await response.json();
      if (request.signal.aborted) return;
      setChat({ ...chat, turns: [...chat.turns, turn] });
      setQuestion('');
      setMarked(undefined);
      retry.current = undefined;
    } catch (cause) {
      if (!request.signal.aborted) {
        if (cause instanceof SessionError && [401, 403, 404].includes(cause.status)) setChat(undefined);
        setError(cause instanceof SessionError ? cause.message : 'Ask AI could not answer. Try again.');
      }
    } finally {
      if (controller.current === request) {
        controller.current = undefined;
        setBusy(undefined);
      }
    }
  }

  return <><button className="ask-ai" type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
    <Sparkles size={16} aria-hidden="true" /> Ask AI</button>
    {open && <aside className="assistant lecture-chat" aria-label="Ask AI">
      <header><div><h1>Ask AI</h1><span>Private to you</span></div>
        <button type="button" aria-label="Close assistant" onClick={() => setOpen(false)}>×</button></header>
      <div className="assistant-body">
        {chat && <div className="chat-history-controls">
          {first !== undefined && first > 1 && <button type="button" disabled={!!busy} onClick={() => void refresh(first)}>Older messages</button>}
          <button type="button" disabled={!!busy} onClick={() => void refresh()}>Refresh chat</button>
        </div>}
        {chat && !chat.available && <p role="status">Ask AI is unavailable on this server. You can still read your chat history.</p>}
        {chat?.available && !chat.turns.length && <p>Ask about the selected slide or another topic from your lecture materials.</p>}
        {chat?.turns.map(turn => <article key={turn.id} className="chat-turn">
          <p><strong>You</strong><br />{turn.question}</p>
          <p className="message"><strong>{turn.kind === 'general' ? 'General knowledge' :
            turn.kind === 'insufficient' ? 'Insufficient evidence' : 'Lecture materials'}</strong><br />{turn.answer}</p>
          {!!turn.citations.length && <ul aria-label="Sources">
            {turn.citations.map(citation => <li key={`${citation.session_id}/${citation.deck_id}/${citation.page}`}>
              <button type="button" onClick={() => setSource(citation)}>{citation.deck_name} · Slide {citation.page}</button>
            </li>)}
          </ul>}
        </article>)}
        {busy && <p role="status">{busy === 'loading' ? 'Loading chat…' : 'Checking lecture materials…'}</p>}
        {error && <p role="alert">{error}</p>}
        {!chat && !busy && <button type="button" onClick={() => void refresh()}>Reload chat</button>}
        <div ref={listEnd} />
        {chat?.available && <section className="chat-context" aria-label="Question context">
          <p>{deck && selected ? `${deck.name} · Slide ${selected.page}` : 'Current live slide'}</p>
          {viewing && !marked && <button type="button" disabled={!!busy} onClick={() => setMarked({ slide: viewing, area: null })}>Mark an area on the slide</button>}
          {marked && deck && <><p>Draw around the region you want to ask about.</p>
            <QuestionSlide key={`${deck.id}/${marked.slide.page}`} session={session} deck={deck} page={marked.slide.page} lasso={marked.area}
              onLasso={busy ? undefined : area => setMarked({ ...marked, area })} />
            <button type="button" disabled={!!busy} onClick={() => setMarked(undefined)}>Use whole selected slide</button>
          </>}
        </section>}
      </div>
      {chat?.available && <form onSubmit={send}>
        <textarea aria-label="Question for the assistant" maxLength={1500} rows={2} placeholder="Ask about this lecture…"
          value={question} disabled={busy === 'asking'} onChange={event => setQuestion(event.target.value)} />
        <button type="submit" aria-label="Send to Ask AI" disabled={!!busy || !question.trim()}>↑</button>
      </form>}
    </aside>}
    {open && source && <SourceDialog session={session} source={source} close={() => setSource(undefined)} />}
  </>;
}
