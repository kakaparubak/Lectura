import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import { getDocument } from 'pdfjs-dist';
import type { RenderTask } from 'pdfjs-dist';
import type { Lasso } from '../server/questions';
import type { SessionDeck } from '../server/sessions';
import { useSessionDeck } from './live-session';
import type { LiveSession } from './live-session';

export function QuestionSlide({ session, deck, page, lasso, onLasso }: {
  session: LiveSession; deck: SessionDeck; page: number; lasso: Lasso | null; onLasso?: (value: Lasso | null) => void;
}) {
  const { file, error, retry } = useSessionDeck(session, deck);
  const canvas = useRef<HTMLCanvasElement>(null);
  const trail = useRef<Lasso>([]);
  const drawing = useRef<number | null>(null);
  const [draft, setDraft] = useState<Lasso>([]);
  const [rendered, setRendered] = useState(false);
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState(1);

  useEffect(() => {
    setRendered(false); setFailed(false);
    if (!file) return;
    let active = true;
    let loading: ReturnType<typeof getDocument> | undefined;
    let rendering: RenderTask | undefined;
    void file.arrayBuffer().then(async data => {
      if (!active) return;
      loading = getDocument({ data: new Uint8Array(data) });
      const pdf = await loading.promise;
      const slide = await pdf.getPage(page);
      if (!active || !canvas.current) return;
      const size = slide.getViewport({ scale: 1 });
      const viewport = slide.getViewport({ scale: Math.min(1600 / size.width, 1400 / size.height) });
      canvas.current.width = Math.ceil(viewport.width);
      canvas.current.height = Math.ceil(viewport.height);
      rendering = slide.render({ canvas: canvas.current, viewport });
      await rendering.promise;
      if (active) { setRatio(viewport.width / viewport.height); setRendered(true); }
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; rendering?.cancel(); void loading?.destroy().catch(() => undefined); };
  }, [file, page]);

  function record(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const clamp = (n: number) => Math.max(0, Math.min(1, n));
    const next: [number, number] = [clamp((event.clientX - rect.left) / rect.width), clamp((event.clientY - rect.top) / rect.height)];
    const tail = trail.current.at(-1);
    if (tail && Math.hypot(next[0] - tail[0], next[1] - tail[1]) < 0.004) return;
    // Maintain a bounded path while retaining the full gesture.
    if (trail.current.length >= 159) trail.current = trail.current.filter((_, index) => index % 2 === 0);
    trail.current.push(next);
    setDraft([...trail.current]);
  }

  const path = draft.length ? draft : lasso ?? [];
  const pathPoints = path.map(([x, y]) => `${x},${y}`).join(' ');
  return <div className="question-preview">
    {error && <p role="alert">{error} <button onClick={retry}>Retry</button></p>}
    {failed && <p role="alert">Could not render this slide.</p>}
    {!rendered && !error && !failed && <p role="status">Opening slide {page}…</p>}
    <div className="question-page" style={{ '--slide-ratio': ratio } as CSSProperties} hidden={!rendered}>
      <canvas ref={canvas} role="img" aria-label={`${deck.name} · Slide ${page}`} />
      {(onLasso || path.length > 0) && <svg className={onLasso ? 'lasso editable' : 'lasso'} viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"
        onPointerDown={event => {
          if (!onLasso || event.button !== 0 || drawing.current !== null) return;
          drawing.current = event.pointerId;
          trail.current = [];
          event.currentTarget.setPointerCapture(event.pointerId);
          record(event);
        }}
        onPointerMove={event => { if (drawing.current === event.pointerId) record(event); }}
        onPointerUp={event => {
          if (drawing.current !== event.pointerId) return;
          record(event);
          drawing.current = null;
          if (trail.current.length >= 3) onLasso?.(trail.current);
          setDraft([]);
        }}
        onPointerCancel={() => { drawing.current = null; setDraft([]); }}>
        {path.length > 0 && <polygon points={pathPoints} vectorEffect="non-scaling-stroke" />}
      </svg>}
    </div>
  </div>;
}
