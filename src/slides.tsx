import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { LectureDeck } from './lectures';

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

function Deck({ file, picker, shared, stage, onViewed }: { file: File; picker: React.ReactNode; shared?: LectureDeck; stage: HTMLDivElement | null; onViewed: (page?: number) => void }) {
  const [deck, setDeck] = useState<PDFDocumentProxy>();
  const [failed, setFailed] = useState(false);
  const [manualPage, setManualPage] = useState(shared?.live.page ?? 1);
  const [simulatedLive, setSimulatedLive] = useState(1);
  const [liveState, setLiveState] = useState(shared?.live);
  const [following, setFollowing] = useState(!!shared && !shared.live.closed_at);
  const [stale, setStale] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const live = liveState?.page ?? simulatedLive;
  const viewing = Math.min(following ? live : manualPage, deck?.numPages ?? Infinity);
  const jumpPage = Math.min(live, deck?.numPages ?? Infinity);
  const readLive = shared?.readLive;
  const ended = !!liveState?.closed_at;
  useEffect(() => { onViewed(deck ? viewing : undefined); return () => onViewed(undefined); }, [deck, viewing, onViewed]);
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
      {!ended && <button type="button" onClick={() => setManualPage(jumpPage)} disabled={jumpPage === viewing}>Jump to live</button>}
      {shared && !ended && <label className="follow-control"><input type="checkbox" checked={following} onChange={e => { setManualPage(viewing); setFollowing(e.target.checked); }} /> Auto-follow</label>}
      {shared && <output aria-live="polite">{ended ? 'Class ended' : `Live slide: ${live}`}</output>}
      {stale && <small>Reconnecting…</small>}
      {picker}
    </div>
    {expanded && stage && createPortal(<section className="student-slide-detail" aria-label={`Expanded slide ${viewing}`}>
      <Preview key={viewing} deck={deck} page={viewing} width={1500} />
      <button type="button" onClick={() => setExpanded(false)}>Back to whiteboard</button>
    </section>, stage)}
    {!shared && <details className="simulation">
      <summary aria-label="Simulation controls" title="Simulation controls">⚙</summary>
      <div className="simulation-panel">
        <output aria-live="polite">Simulated live: {live}</output>
        <button type="button" onClick={() => setSimulatedLive(page => Math.min(page + 1, deck.numPages))} disabled={live === deck.numPages}>Simulate lecturer advance</button>
      </div>
    </details>}
  </>;
}