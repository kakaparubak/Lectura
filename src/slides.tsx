import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { LectureDeck } from './lectures';
import type { LivePosition } from '../server/sessions';
import type { Connection, LiveSession, SlidePosition } from './live-session';
import { useSessionDeck } from './live-session';
import { StudentDiscussion } from './discussion';

GlobalWorkerOptions.workerSrc = pdfWorker;

function Preview({ deck, page, width = 600 }: { deck: PDFDocumentProxy; page: number; width?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let task: RenderTask | undefined;
    const canvas = canvasRef.current;
    if (!canvas) return;
    void deck.getPage(page).then(slide => {
      if (cancelled) return;
      const viewport = slide.getViewport({ scale: width / slide.getViewport({ scale: 1 }).width });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = slide.render({ canvas, viewport });
      return task.promise;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; task?.cancel(); };
  }, [deck, page, width]);
  return failed ? <span>Preview unavailable</span> : <canvas ref={canvasRef} aria-hidden="true" />;
}

export function Slides({ sharedDeck, stage, onViewed }: { sharedDeck?: LectureDeck; stage: HTMLDivElement | null; onViewed: (page?: number) => void }) {
  const [localFile, setFile] = useState<File>();
  const file = sharedDeck?.file ?? localFile;
  const picker = sharedDeck ? null : <label className="upload">{file ? 'Change PDF' : 'Open lecture PDF'}<input type="file" aria-label="Open lecture PDF" accept="application/pdf,.pdf" onChange={event => {
    const next = event.currentTarget.files?.[0];
    if (next) setFile(next);
    event.currentTarget.value = '';
  }} /></label>;
  return <section className="slides" aria-label="Lecture slides">
    {file ? <Deck key={`${sharedDeck?.id ?? 'local'}:${file.name}:${file.lastModified}:${file.size}`} file={file} picker={picker} shared={sharedDeck} stage={stage} onViewed={onViewed} /> : picker}
  </section>;
}

export function SessionSlides({ session, position, connection, stage }: {
  session: LiveSession; position?: LivePosition; connection: Connection; stage: HTMLDivElement | null;
}) {
  const [follow, setFollow] = useState(true);
  const [selection, setSelection] = useState<SlidePosition>();
  const viewing = follow ? position : selection;
  const deck = position?.decks.find(item => item.id === viewing?.deck_id);
  const liveDeck = position?.decks.find(item => item.id === position.deck_id);
  const opened = useSessionDeck(connection === 'unavailable' ? undefined : session, deck);
  const connected = connection === 'connected' && !!position && !position.closed_at;

  function navigate(next: SlidePosition) {
    setSelection(next);
    setFollow(false);
  }

  const liveLabel = position && `${liveDeck?.name ?? 'Deck'} · Slide ${position.page}`;
  return <><section className="slides" aria-label="Lecture slides">
    {opened.file && viewing && deck && <Deck key={deck.id} file={opened.file} stage={stage}
      controlled={{ page: viewing.page, change: page => navigate({ deck_id: deck.id, page }),
        live: connected && position.deck_id === deck.id ? position.page : undefined }} />}
    {deck && !opened.file && (opened.error ? <p className="slide-status" role="alert">{opened.error} <button onClick={opened.retry}>Retry</button></p> : <p className="slide-status" role="status">Opening {deck.name}…</p>)}
    <div className="slide-controls live-controls">
      {position && <label>Deck <select aria-label="Viewing deck" value={deck?.id ?? ''} onChange={event => navigate({ deck_id: event.currentTarget.value, page: 1 })}>
        {position.decks.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></label>}
      <label><input type="checkbox" checked={follow} disabled={!position || !!position.closed_at} onChange={event => {
        if (!position) return;
        setSelection({ deck_id: position.deck_id, page: position.page });
        setFollow(event.currentTarget.checked);
      }} /> Auto-follow</label>
      <button type="button" disabled={!connected || (viewing?.deck_id === position.deck_id && viewing.page === position.page)} onClick={() => {
        if (position) setSelection({ deck_id: position.deck_id, page: position.page });
      }}>Jump to Live</button>
      <span role="status" className="live-status">{connection === 'unavailable' ? 'Session ended or unavailable' : position?.closed_at
        ? `Ended · ${liveLabel}` : connection === 'reconnecting' ? (liveLabel ? `Reconnecting · Last known: ${liveLabel}` : 'Reconnecting…')
          : connected ? `LIVE · ${liveLabel}` : 'Connecting…'}</span>
    </div>
  </section>{position && connection !== 'unavailable' && (session.role === 'student'
    ? <StudentDiscussion session={session} decks={position.decks} viewing={viewing} ended={!!position.closed_at} />
    : <p className="guest-question-note">Joined as Guest. Sign in as a Student to use Ask Lecturer.</p>)}</>;
}

function Deck({ file, picker, shared, stage, onViewed, controlled }: { file: File; picker?: React.ReactNode; shared?: LectureDeck; stage: HTMLDivElement | null; onViewed?: (page?: number) => void; controlled?: {page: number; change: (page: number) => void; live?: number} }) {
  const [deck, setDeck] = useState<PDFDocumentProxy>();
  const [failed, setFailed] = useState(false);
  const [manualPage, setManualPage] = useState(shared?.live.page ?? 1);
  const [simulatedLive, setSimulatedLive] = useState(1);
  const [liveState, setLiveState] = useState(shared?.live);
  const [following, setFollowing] = useState(!!shared && !shared.live.closed_at);
  const [stale, setStale] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const live = controlled ? controlled.live : liveState?.page ?? simulatedLive;
  const viewing = Math.min(controlled?.page ?? (following ? live ?? 1 : manualPage), deck?.numPages ?? Infinity);
  const jumpPage = Math.min(live ?? 1, deck?.numPages ?? Infinity);
  const readLive = shared?.readLive;
  const ended = !!liveState?.closed_at;
  useEffect(() => { onViewed?.(deck ? viewing : undefined); return () => onViewed?.(undefined); }, [deck, viewing, onViewed]);
  useEffect(() => {
    if (!readLive || ended) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      try {
        const state = await readLive(AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]));
        if (controller.signal.aborted) return;
        setLiveState(state); setStale(false);
        if (state.closed_at) return;
      } catch {
        if (controller.signal.aborted) return;
        setStale(true);
      }
      timer = setTimeout(refresh, 1000);
    };
    timer = setTimeout(refresh, 1000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [readLive, ended]);
  function browse(page: number) {
    if (page === viewing) return;
    if (controlled) { controlled.change(page); return; }
    setFollowing(false);
    setManualPage(page);
  }
  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | undefined;
    void file.arrayBuffer().then(data => {
      if (cancelled) return;
      task = getDocument({ data: new Uint8Array(data) });
      return task.promise;
    }).then(pdf => { if (!cancelled && pdf) setDeck(pdf); }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; if (task) void task.destroy().catch(() => undefined); };
  }, [file]);
  if (failed) return <>{picker}<p className="slide-status" role="alert">Could not open this PDF.</p></>;
  if (!deck) return <>{picker}<p className="slide-status" role="status">Opening PDF…</p></>;
  const nearby = [-2, -1, 0, 1, 2].map(offset => ({ offset, page: viewing + offset }));
  return <>
    <div className="student-carousel-row">
      <button className="student-page-arrow" type="button" aria-label="Previous slide" disabled={viewing === 1} onClick={() => browse(viewing - 1)}>‹</button>
      <div className="carousel">
      {nearby.map(({ offset, page }) => page < 1 || page > deck.numPages ? null :
        <button type="button" className={`slide selected-${Math.abs(offset)}`} style={{ '--offset': offset, '--side': Math.sign(offset) } as React.CSSProperties}
          key={page} aria-label={`Slide ${page}${!ended && page === live ? ', live' : ''}`} aria-current={offset === 0 ? 'page' : undefined}
          onClick={() => { if (page === viewing) setExpanded(value => !value); else browse(page); }}><Preview deck={deck} page={page} /><span className="slide-number">{page}</span>{!ended && page === live && <span className="student-live-badge" aria-hidden="true">● LIVE</span>}</button>)}
      </div>
      <button className="student-page-arrow" type="button" aria-label="Next slide" disabled={viewing === deck.numPages} onClick={() => browse(viewing + 1)}>›</button>
    </div>
    <div className="slide-controls">
      {!controlled && !ended && <button type="button" onClick={() => setManualPage(jumpPage)} disabled={jumpPage === viewing}>Jump to live</button>}
      {shared && !ended && <label className="follow-control"><input type="checkbox" checked={following} onChange={e => { setManualPage(viewing); setFollowing(e.target.checked); }} /> Auto-follow</label>}
      {shared && <output aria-live="polite">{ended ? 'Class ended' : `Live slide: ${live}`}</output>}
      {stale && <small>Reconnecting…</small>}
      {picker}
    </div>
    {expanded && stage && createPortal(<section className="student-slide-detail" aria-label={`Expanded slide ${viewing}`}>
      <Preview key={viewing} deck={deck} page={viewing} width={1500} />
      <button type="button" onClick={() => setExpanded(false)}>Back to whiteboard</button>
    </section>, stage)}
    {!shared && !controlled && <details className="simulation">
      <summary aria-label="Simulation controls" title="Simulation controls">⚙</summary>
      <div className="simulation-panel">
        <output aria-live="polite">Simulated live: {live}</output>
        <button type="button" onClick={() => setSimulatedLive(page => Math.min(page + 1, deck.numPages))} disabled={live === deck.numPages}>Simulate lecturer advance</button>
      </div>
    </details>}
  </>;
}
