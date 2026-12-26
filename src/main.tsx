import { StrictMode, useState } from 'react';
import type { ComponentProps, FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { CaptureUpdateAction, Excalidraw } from '@excalidraw/excalidraw';
import { applyArrowProposal } from './arrow';
import type { ArrowProposal } from './arrow';
import '@excalidraw/excalidraw/index.css';
import '@fontsource/instrument-serif';
import '@fontsource-variable/josefin-sans';
import { Slides } from './slides';
import { Lectures } from './lectures';
import './style.css';

type ExcalidrawImperativeAPI = Parameters<NonNullable<ComponentProps<typeof Excalidraw>['excalidrawAPI']>>[0];

function App() {
  const [sharedDeck, setSharedDeck] = useState<File>();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [board, setBoard] = useState<ExcalidrawImperativeAPI>();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [review, setReview] = useState<{ snapshot: Parameters<typeof applyArrowProposal>[1]; proposal: ArrowProposal }>();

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
      <header><h1 id="assistant-title">Lectura assistant</h1><button type="button" aria-label="Close assistant" onClick={() => setAssistantOpen(false)}>×</button></header>
      <p>Private test: select one arrow and ask Pi to reverse it. Only the question and selected arrow’s ID and arrowheads are sent.</p>
      <form onSubmit={ask}>
        <label htmlFor="arrow-question">Question about the selected arrow</label>
        <textarea id="arrow-question" value={question} maxLength={500} onChange={event => setQuestion(event.target.value)} placeholder="Reverse this arrow" rows={2} />
        <button type="submit" disabled={busy || !question.trim()}>Send to Pi</button>
      </form>
      <p role="status">{status}</p>
      {review && <div className="arrow-review">
        <p>{review.proposal.message}</p>
        <p>Preview: swap the selected arrow’s start and end arrowheads.</p>
        <button type="button" onClick={accept}>Accept edit</button>{' '}
        <button type="button" onClick={() => { setReview(undefined); setStatus('Proposal dismissed.'); }}>Dismiss</button>
      </div>}
    </aside> : <button className="ask" type="button" onClick={() => setAssistantOpen(true)}>Ask AI</button>}
  </main>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
