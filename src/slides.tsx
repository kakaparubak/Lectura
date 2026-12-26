import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = pdfWorker;

function Preview({ deck, page }: { deck: PDFDocumentProxy; page: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let cancelled = false;
    let task: RenderTask | undefined;
    const canvas = canvasRef.current;
    if (!canvas) return;
    void deck.getPage(page).then(slide => {
      if (cancelled) return;
      const viewport = slide.getViewport({ scale: 600 / slide.getViewport({ scale: 1 }).width });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      task = slide.render({ canvas, viewport });
      return task.promise;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; task?.cancel(); };
  }, [deck, page]);
  return failed ? <span>Preview unavailable</span> : <canvas ref={canvasRef} aria-hidden="true" />;
}

export function Slides({ sharedDeck }: { sharedDeck?: File }) {
  const [localFile, setFile] = useState<File>();
  const file = sharedDeck ?? localFile;
  const picker = sharedDeck ? null : <label className="upload">{file ? 'Change PDF' : 'Open lecture PDF'}<input type="file" aria-label="Open lecture PDF" accept="application/pdf,.pdf" onChange={event => {
    const next = event.currentTarget.files?.[0];
    if (next) setFile(next);
    event.currentTarget.value = '';
  }} /></label>;
  return <section className="slides" aria-label="Lecture slides">
    {file ? <Deck key={`${!!sharedDeck}:${file.name}:${file.lastModified}:${file.size}`} file={file} picker={picker} shared={!!sharedDeck} /> : picker}
  </section>;
}

function Deck({ file, picker, shared }: { file: File; picker: React.ReactNode; shared: boolean }) {
  const [deck, setDeck] = useState<PDFDocumentProxy>();
  const [failed, setFailed] = useState(false);
  const [viewing, setViewing] = useState(1);
  const [live, setLive] = useState(1);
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
    <div className="carousel">
      {nearby.map(({ offset, page }) => page < 1 || page > deck.numPages ? null :
        <button type="button" className={`slide selected-${Math.abs(offset)}`} style={{ '--offset': offset, '--side': Math.sign(offset) } as React.CSSProperties}
          key={page} aria-label={`Slide ${page}${!shared && page === live ? ', live' : ''}`} aria-current={offset === 0 ? 'page' : undefined}
          onClick={() => setViewing(page)}><Preview deck={deck} page={page} /><span className="slide-number">{page}</span></button>)}
    </div>
    <div className="slide-controls">
      <button type="button" aria-label="Previous slide" disabled={viewing === 1} onClick={() => setViewing(viewing - 1)}>‹</button>
      <button type="button" aria-label="Next slide" disabled={viewing === deck.numPages} onClick={() => setViewing(viewing + 1)}>›</button>
      {!shared && <button type="button" onClick={() => setViewing(live)} disabled={live === viewing}>Jump to live</button>}
      {picker}
    </div>
    {!shared && <details className="simulation">
      <summary aria-label="Simulation controls" title="Simulation controls">⚙</summary>
      <div className="simulation-panel">
        <output aria-live="polite">Simulated live: {live}</output>
        <button type="button" onClick={() => setLive(page => Math.min(page + 1, deck.numPages))} disabled={live === deck.numPages}>Simulate lecturer advance</button>
      </div>
    </details>}
  </>;
}
