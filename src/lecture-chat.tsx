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

const assistantPrompts = ['Explain this slide', 'Summarize the key terms', 'Give me an example'];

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
  const [includeHistory, setIncludeHistory] = useState(false);
  const [marked, setMarked] = useState<{ slide: SlidePosition; area: Lasso | null }>();
  const [source, setSource] = useState<Citation>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'loading' | 'asking'>();
  const controller = useRef<AbortController | undefined>(undefined);
  const retry = useRef<PendingTurn | undefined>(undefined);
  const listEnd = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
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
        setError(cause instanceof SessionError ? cause.message : 'Could not load your chat history. Try again.');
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
    const payload = { question: question.trim(), slide: selected, area: marked?.area ?? undefined, includeHistory, revision: last ?? 0 };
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
    {open && <aside className="assistant student-ai lecture-chat" aria-labelledby="lecture-assistant-title">
      <header><div><h1 id="lecture-assistant-title"><span className="assistant-star" aria-hidden="true">✦ </span>AI Assistant</h1><span>Private to you</span></div>
        <button type="button" aria-label="Close assistant" onClick={() => setOpen(false)}>×</button></header>
      <div className="lecture-assistant-intro">
        <div className="assistant-slide">
          <span className="chip">{selected ? `Slide ${String(selected.page).padStart(2, '0')}` : 'Live slide'}</span>
          {deck && <span className="assistant-deck" title={deck.name}>{deck.name}</span>}
        </div>
        {chat?.available && <>
          {!chat.turns.length && <p className="message">Ask about readable PDF text. Images and whiteboard drawings are not supported yet.</p>}
          <div className="student-suggestions">
            <strong>Suggested prompts</strong>
            <div className="suggestions">
              {assistantPrompts.map(prompt => <button className="chip" type="button" key={prompt} disabled={busy === 'asking'} onClick={() => {
                setQuestion(prompt);
                composer.current?.focus();
              }}>{prompt}</button>)}
            </div>
          </div>
        </>}
      </div>
      <div className="assistant-body">
        {!!chat?.turns.length && <div className="chat-history-controls">
          {first !== undefined && first > 1 && <button className="chip" type="button" disabled={!!busy} onClick={() => void refresh(first)}>Older messages</button>}
          <button className="chip" type="button" disabled={!!busy} onClick={() => void refresh()}>Refresh chat</button>
        </div>}
        {chat && !chat.available && <p role="status">An AI model hasn’t been configured for this server. You can still read your chat history.</p>}
        {chat?.turns.map(turn => <article key={turn.id} className="chat-turn">
          <p><strong>You</strong><br />{turn.question}</p>
          <p className="message"><strong>{turn.kind === 'general' ? 'General knowledge' :
            turn.kind === 'insufficient' ? 'Insufficient evidence' : 'Lecture materials'}</strong><br />{turn.answer}</p>
          {!!turn.citations.length && <ul aria-label="Sources">
            {turn.citations.map(citation => <li key={`${citation.session_id}/${citation.deck_id}/${citation.page}`}>
              <button className="chip" type="button" onClick={() => setSource(citation)}>{citation.deck_name} · Slide {citation.page}</button>
            </li>)}
          </ul>}
        </article>)}
        {busy && <p role="status">{busy === 'loading' ? 'Loading chat…' : 'Checking lecture materials…'}</p>}
        {error && <p role="alert">{error}</p>}
        {!chat && !busy && <button className="chip" type="button" onClick={() => void refresh()}>Reload chat</button>}
        <div ref={listEnd} />
        {chat?.available && viewing && <section className="chat-context" aria-label="Question context">
          {!marked && <button className="chip" type="button" disabled={!!busy} onClick={() => setMarked({ slide: viewing, area: null })}>Mark an area on the slide</button>}
          {marked && deck && <><p>Draw around the region you want to ask about.</p>
            <QuestionSlide key={`${deck.id}/${marked.slide.page}`} session={session} deck={deck} page={marked.slide.page} lasso={marked.area}
              onLasso={busy ? undefined : area => setMarked({ ...marked, area })} />
            <button className="chip" type="button" disabled={!!busy} onClick={() => setMarked(undefined)}>Use whole selected slide</button>
          </>}
        </section>}
      </div>
      {chat?.available && <label><input type="checkbox" checked={includeHistory} disabled={!!busy}
        onChange={event => setIncludeHistory(event.target.checked)} /> Search previous classes</label>}
      {chat?.available && <form onSubmit={send}>
        <textarea ref={composer} aria-label="Question for the assistant" maxLength={1500} rows={1} placeholder="Ask about this slide…"
          value={question} disabled={busy === 'asking'} onChange={event => setQuestion(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }} />
        <button type="submit" aria-label="Send to Ask AI" disabled={!!busy || !question.trim()}>↑</button>
      </form>}
    </aside>}
    {open && source && <SourceDialog session={session} source={source} close={() => setSource(undefined)} />}
  </>;
}
