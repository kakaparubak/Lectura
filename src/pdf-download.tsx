import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Download } from 'lucide-react';
import { renderSlideInk } from './slide-ink';
import type { SlideInkStore } from './slide-ink';

async function pngOverlay(svg: string, width: number, height: number) {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    const scale = 1500 / Math.max(width, height);
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas unavailable');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function withAnnotations(file: File, deck: PDFDocumentProxy, ink: SlideInkStore, prefix: string, signal: AbortSignal) {
  const annotations = Array.from({ length: deck.numPages }, (_, index) => ({ index, scene: ink.load(`${prefix}:${index + 1}`) }))
    .filter(entry => entry.scene?.elements.length);
  if (!annotations.length) return file;
  const { PDFDocument, degrees } = await import('pdf-lib');
  const pdf = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
  for (const { index, scene } of annotations) {
    signal.throwIfAborted();
    const page = await deck.getPage(index + 1);
    const viewport = page.getViewport({ scale: 1 });
    const png = await pngOverlay(await renderSlideInk(scene!, viewport.width / viewport.height), viewport.width, viewport.height);
    signal.throwIfAborted();
    const image = await pdf.embedPng(png);
    const [left, bottom, right, top] = page.view;
    const rotation = ((page.rotate % 360) + 360) % 360;
    // Map the lower-left of the displayed slide back into the original PDF page.
    const quarterTurn = rotation === 90 || rotation === 270;
    pdf.getPage(index).drawImage(image, {
      x: rotation === 90 || rotation === 180 ? right : left,
      y: rotation === 180 || rotation === 270 ? top : bottom,
      width: quarterTurn ? top - bottom : right - left,
      height: quarterTurn ? right - left : top - bottom,
      rotate: degrees(rotation),
    });
  }
  const output = await pdf.save();
  return new Blob([new Uint8Array(output)], { type: 'application/pdf' });
}

function savePdf(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function PdfDownload({ file, deck, ink, prefix }: { file: File; deck?: PDFDocumentProxy; ink: SlideInkStore; prefix: string }) {
  const active = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => () => active.current?.abort(), []);

  async function downloadAnnotated() {
    if (!deck || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError('');
    try {
      const pdf = await withAnnotations(file, deck, ink, prefix, controller.signal);
      if (!controller.signal.aborted) savePdf(pdf, `${file.name.replace(/\.pdf$/i, '')} (annotated).pdf`);
    } catch {
      if (!controller.signal.aborted) setError('Could not export the annotations. You can still download the original PDF.');
    } finally {
      active.current = undefined;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <details className="pdf-download">
    <summary><Download size={15} aria-hidden="true" /> Download PDF</summary>
    <div className="pdf-download-options">
      <button type="button" onClick={() => savePdf(file, file.name)}>Original PDF</button>
      <button type="button" disabled={busy || !deck} onClick={() => void downloadAnnotated()}>
        {busy ? 'Preparing PDF…' : 'PDF with my annotations'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  </details>;
}
