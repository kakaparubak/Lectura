import { StrictMode, useState, useEffect } from 'react';
import type { ComponentProps, FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw';
import { applyArrowProposal } from './arrow';
import type { ArrowProposal } from './arrow';
import '@excalidraw/excalidraw/index.css';
import '@fontsource/instrument-serif';
import '@fontsource-variable/manrope';
import { Slides } from './slides';
import { Lectures, LecturerWorkspace } from './lectures';
import type { LectureDeck } from './lectures';
import './style.css';

type ExcalidrawImperativeAPI = Parameters<NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];

const suggestions = ['Explain this slide', 'Help with my diagram', 'Give me an example'];

function useViewedSlide() {
  const [page, setPage] = useState('');
  useEffect(() => {
    const read = () => setPage(document.querySelector('.slide[aria-current="page"] .slide-number')?.textContent ?? '');
    const observer = new MutationObserver(read);
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current'] });
    read();
    return () => observer.disconnect();
  }, []);
  return page;
}

function App() {
  const [sharedDeck, setSharedDeck] = useState<LectureDeck>();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [board, setBoard] = useState<ExcalidrawImperativeAPI>();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [review, setReview] = useState<{ snapshot: Parameters<typeof applyArrowProposal>[1]; proposal: ArrowProposal }>();
  const slide = useViewedSlide();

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

  return <main aria-label="Lectura student workspace">
    <div className="board" aria-label="Whiteboard">
      <Excalidraw excalidrawAPI={setBoard} initialData={{ appState: { gridSize: 20, gridStep: 5, gridModeEnabled: true } }} />
    </div>
    <Slides sharedDeck={sharedDeck} />
    <Lectures onDeck={setSharedDeck} />
    
    {assistantOpen ? <aside className="assistant" aria-labelledby="assistant-title">
      <header>
        <div><h1 id="assistant-title">✦ AI Assistant</h1><span>Private to you</span></div>
        <button type="button" aria-label="Close assistant" onClick={() => setAssistantOpen(false)}>×</button>
      </header>
      <div className="assistant-body">
        {slide && <span className="chip">Slide {slide.padStart(2, '0')}</span>}
        <p className="message">Which step do you want to go over? Select an arrow on your board, then ask about it.</p>
        <div className="suggestions">
          {suggestions.map(text => <button className="chip" type="button" key={text} onClick={() => setQuestion(text)}>{text}</button>)}
        </div>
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
    </aside> : <button className="ask" type="button" onClick={() => setAssistantOpen(true)}>✦ Ask AI</button>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<StrictMode>{location.hash === '#lecturer' ? <LecturerWorkspace /> : <App />}</StrictMode>);