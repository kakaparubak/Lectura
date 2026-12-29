import { fileURLToPath } from 'node:url';
import type { Lasso } from './questions';
import type { Student } from './session-identity';
import type { LivePosition, SessionDeck, SessionStore } from './sessions';
import type { Passage, SemanticSearch } from './semantic-search';

export type SlideAnchor = { deck_id: string; page: number };
export type Citation = SlideAnchor & { session_id: string; deck_name: string; page_count: number; quote: string };
export type Material = Omit<Citation, 'quote'> & { text: string };

const common = new Set('yang dan atau itu ini dari pada tentang dengan untuk bagaimana apakah apa the and can you this that what how why please explain does are was about with for'.split(' '));
const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [];
const normalize = (text: string) => text.replace(/\s+/g, ' ').trim();
const pdfAssets = new URL('./', import.meta.resolve('pdfjs-dist/package.json'));
const standardFontDataUrl = fileURLToPath(new URL('standard_fonts', pdfAssets)) + '/';
const cMapUrl = fileURLToPath(new URL('cmaps', pdfAssets)) + '/';
// E5 cosine scores cluster above zero, so weak matches need more than a positive score.
const minSemanticScore = 0.72;

function passagesFor(source: Material): Passage[] {
  const passages: Passage[] = [];
  let start = 0;
  while (start < source.text.length && passages.length < 3) {
    let end = Math.min(start + 750, source.text.length);
    if (end < source.text.length) {
      const boundary = source.text.lastIndexOf(' ', end);
      if (boundary > start + 500) end = boundary;
    }
    passages.push({ key: `${source.session_id}/${source.deck_id}/${source.page}/${start}`, text: source.text.slice(start, end).trim() });
    if (end === source.text.length) break;
    start = end - 100;
  }
  return passages;
}

function inside(x: number, y: number, polygon: Lasso) {
  let enclosed = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, ay] = polygon[i];
    const [bx, by] = polygon[j];
    if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) enclosed = !enclosed;
  }
  return enclosed;
}

type TextItem = { text: string; x: number; y: number };
const pageIndexes = new WeakMap<SessionStore, Map<string, TextItem[]>>();

async function scanDeck(bytes: ArrayBuffer, pages: number[], signal: AbortSignal, save: (page: number, items: TextItem[]) => void) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  signal.throwIfAborted();
  const data = new Uint8Array(bytes.slice(0));
  const task = getDocument({ data, stopAtErrors: true, disableFontFace: true, standardFontDataUrl, cMapUrl, verbosity: 0 });
  const stop = () => { void task.destroy().catch(() => undefined); };
  signal.addEventListener('abort', stop, { once: true });
  try {
    const pdf = await task.promise;
    for (const page of pages) {
      signal.throwIfAborted();
      if (page > pdf.numPages) { save(page, []); continue; }
      const slide = await pdf.getPage(page);
      const viewport = slide.getViewport({ scale: 1 });
      const indexed: TextItem[] = [];
      let size = 0;
      for (const item of (await slide.getTextContent()).items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [a, b, , , x, y] = item.transform;
        const length = Math.hypot(a, b) || 1;
        const [px, py] = viewport.convertToViewportPoint(x + a * item.width / (2 * length), y + b * item.width / (2 * length));
        const text = item.str.slice(0, 10_000 - size);
        indexed.push({ text, x: px / viewport.width, y: py / viewport.height });
        size += text.length;
        if (size >= 10_000 || indexed.length >= 512) break;
      }
      save(page, indexed);
      slide.cleanup();
    }
  } finally {
    signal.removeEventListener('abort', stop);
    await task.destroy();
  }
}

export async function findLectureMaterial(store: SessionStore, actor: Student, session: string, live: LivePosition,
    anchor: SlideAnchor, area: Lasso | undefined, question: string, signal: AbortSignal, semanticSearch?: SemanticSearch,
    includeHistory = false): Promise<Material[]> {
  const query = [...new Set(words(question).filter(word => !common.has(word)))].slice(0, 24);
  const selected = live.decks.find(deck => deck.id === anchor.deck_id)!;
  const found: Material[] = [];
  const sharedIndex = pageIndexes.get(store) ?? new Map<string, TextItem[]>();
  pageIndexes.set(store, sharedIndex);
  let lastDownload: { key: string; bytes: ArrayBuffer } | undefined;
  async function addMatches(results: Material[]) {
    const matches = results.map(source => {
      const vocabulary = new Set(words(source.text));
      const terms = query.filter(word => vocabulary.has(word));
      return { source, score: terms.length, term: terms[0], similarity: 0, excerpt: '' };
    });
    if (semanticSearch && matches.length) {
      const excerpts = matches.flatMap(match => passagesFor(match.source).map(passage => ({ match, passage })));
      try {
        const scores = await semanticSearch(question, excerpts.map(item => item.passage), signal);
        excerpts.forEach(({ match, passage }, index) => {
          if (scores[index] > match.similarity) {
            match.similarity = scores[index];
            match.excerpt = passage.text;
          }
        });
      } catch {
        signal.throwIfAborted();
      }
    }
    const score = (match: typeof matches[number]) => {
      const lexicalBoost = Math.min(match.score, 3) * 0.006;
      const shortExcerptPenalty = match.similarity ? Math.max(0, 1 - match.excerpt.length / 140) * 0.025 : 0;
      return match.similarity + lexicalBoost - shortExcerptPenalty;
    };
    const ranked = matches.filter(match => match.score || match.similarity >= minSemanticScore);
    ranked.sort((a, b) => (semanticSearch ? score(b) - score(a) : 0) || b.score - a.score);
    for (const { source, term, excerpt, similarity } of ranked.slice(0, 4 - found.length)) {
      const index = source.text.toLowerCase().indexOf(term ?? '');
      const offset = Math.max(0, index - 220);
      found.push({ ...source, text: similarity >= minSemanticScore ? excerpt : source.text.slice(offset, offset + 1800).trim() });
    }
  }
  async function readDeck(sessionId: string, deck: SessionDeck, pages: number[], mark?: { page: number; area: Lasso }) {
    if (!pages.length) return [];
    signal.throwIfAborted();
    // Callers only pass immutable deck IDs from the student's authorized live state.
    const key = `${sessionId}/${deck.id}`;
    const pageKey = (page: number) => `${key}/${page}`;
    const entries = new Map<number, TextItem[]>();
    for (const page of pages) {
      const items = sharedIndex.get(pageKey(page));
      if (items) entries.set(page, items);
    }
    const missing = pages.filter(page => !entries.has(page));
    if (missing.length) {
      if (lastDownload?.key !== key) {
        const file = await store.deck(actor, sessionId, deck.id);
        if (!file) return [];
        lastDownload = { key, bytes: await file.arrayBuffer() };
      }
      await scanDeck(lastDownload.bytes, missing, signal, (page, items) => {
        entries.set(page, items);
        sharedIndex.set(pageKey(page), items);
        while (sharedIndex.size > 512) sharedIndex.delete(sharedIndex.keys().next().value!);
      });
    }
    const slides = pages.map(page => ({ page, text: normalize((entries.get(page) ?? [])
      .filter(item => mark?.page !== page || inside(item.x, item.y, mark.area))
      .map(item => item.text).join(' ')) }));
    return slides.filter(slide => slide.text).map(slide => ({
      ...slide, session_id: sessionId, deck_id: deck.id, deck_name: deck.name, page_count: deck.page_count,
    }));
  }
  async function search(sessionId: string, decks: SessionDeck[], limit: number, first?: SlideAnchor) {
    const results: Material[] = [];
    let pagesLeft = limit;
    for (const deck of decks.slice(0, 6)) {
      if (!pagesLeft) break;
      const special = deck.id === first?.deck_id ? first.page : undefined;
      const start = !semanticSearch && special ? Math.max(1, special - 8) : 1;
      const deckLimit = semanticSearch ? (special ? 76 : 30) : 18;
      const pages: number[] = [];
      for (let page = start; page <= deck.page_count && pages.length < Math.min(pagesLeft, deckLimit); page++) {
        if (page !== special) pages.push(page);
      }
      pagesLeft -= pages.length;
      results.push(...await readDeck(sessionId, deck, pages));
    }
    return results;
  }

  const anchorText = await readDeck(session, selected, [anchor.page], area ? { page: anchor.page, area } : undefined);
  if (area && !anchorText.length) return [];
  if (anchorText[0]) {
    const source = anchorText[0];
    const term = query.find(value => source.text.toLowerCase().includes(value)) ?? '';
    const offset = Math.max(0, source.text.toLowerCase().indexOf(term) - 220);
    found.push({ ...source, text: source.text.slice(offset, offset + 1800).trim() });
  }
  if (!query.length && !semanticSearch) return found;
  const here = await search(session, [selected, ...live.decks.filter(deck => deck.id !== selected.id)], semanticSearch ? 88 : 48, anchor);
  await addMatches(here);
  if (includeHistory && found.length < 4) {
    const prior: Material[] = [];
    const history = await store.history(actor);
    for (const item of history.filter(item => item.id !== session).slice(0, 3)) {
      signal.throwIfAborted();
      const past = await store.live(actor, item.id);
      if (past) prior.push(...await search(item.id, past.decks, 12));
    }
    await addMatches(prior);
  }
  return found;
}
