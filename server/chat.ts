import { findLectureMaterial } from './lecture-material';
import type { Citation, Material, SlideAnchor } from './lecture-material';
import { validLasso } from './questions';
import { jsonTooLarge, readBoundedJson } from './request-json';
import { uuid } from './session-identity';
import type { Student } from './session-identity';
import type { SessionStore } from './sessions';
import type { SemanticSearch } from './semantic-search';

type Reply = { answer: string; kind: 'lecture' | 'general' | 'insufficient'; citations: Citation[] };
export type ChatTurn = Reply & { id: string; revision: number; question: string };
export type ChatStore = {
  read(actor: Student, session: string, before?: number): Promise<ChatTurn[] | null>;
  append(actor: Student, session: string, turn: Omit<ChatTurn, 'revision'>, revision: number): Promise<ChatTurn | 'conflict' | null>;
};
export type AskModel = (input: { question: string; sources: Material[]; history: { question: string; answer: string }[]; marked: boolean },
  signal: AbortSignal) => Promise<unknown>;
export type ChatConfig = { store: ChatStore; answer?: AskModel; semanticSearch?: SemanticSearch };

const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const integer = (value: unknown, min: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= min && value < 2_147_483_647;

function readReply(value: unknown, sources: Material[]): Reply | null {
  if (!object(value) || typeof value.answer !== 'string' || !value.answer.trim() || value.answer.length > 3500 ||
      !Array.isArray(value.citations) || value.citations.length > sources.length) return null;
  if (value.kind === 'general' || value.kind === 'insufficient') {
    return value.citations.length === 0 ? { answer: value.answer.trim(), kind: value.kind, citations: [] } : null;
  }
  if (value.kind !== 'lecture' || !value.citations.length) return null;
  const citations: Citation[] = [];
  const seen = new Set<number>();
  for (const candidate of value.citations) {
    if (!object(candidate) || !integer(candidate.source, 1) || candidate.source > sources.length ||
        typeof candidate.quote !== 'string' || !candidate.quote.trim() || candidate.quote.length > 350 ||
        seen.has(candidate.source)) return null;
    const { text, ...location } = sources[candidate.source - 1];
    const quote = candidate.quote.replace(/\s+/g, ' ').trim();
    if (!text.includes(quote)) return null;
    seen.add(candidate.source);
    citations.push({ ...location, quote });
  }
  return { answer: value.answer.trim(), kind: 'lecture', citations };
}

export function createChatHandler({ store, answer, semanticSearch }: ChatConfig, sessions: SessionStore) {
  const running = new Set<string>();
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
  const missing = () => json({ error: 'Session not found or unavailable.' }, 404);
  const conflict = () => json({ error: 'This conversation changed in another tab. Refresh chat and send again.' }, 409);
  return async (request: Request, actor: Student, session: string) => {
    if (request.method === 'GET') {
      const raw = new URL(request.url).searchParams.get('before');
      const before = raw === null ? undefined : Number(raw);
      if (before !== undefined && !integer(before, 1)) return json({ error: 'Invalid chat cursor.' }, 400);
      const turns = await store.read(actor, session, before);
      return turns ? json({ turns, available: !!answer }) : missing();
    }
    if (request.method !== 'POST') return missing();
    const input = await readBoundedJson(request, 16_384);
    if (input === jsonTooLarge) return json({ error: 'Question request is too large.' }, 413);
    if (!object(input) || typeof input.id !== 'string' || !uuid.test(input.id) ||
        typeof input.question !== 'string' || !input.question.trim() || input.question.length > 1500 || input.question.includes('\0') ||
        !integer(input.revision, 0)) return json({ error: 'Enter a valid question.' }, 400);
    const id = input.id.toLowerCase();
    const question = input.question.trim();
    const turns = await store.read(actor, session);
    if (!turns) return missing();
    const duplicate = turns.find(turn => turn.id === id);
    if (duplicate) return duplicate.question === question && duplicate.revision === input.revision + 1 ? json(duplicate) : conflict();
    if ((turns.at(-1)?.revision ?? 0) !== input.revision) return conflict();
    if (!answer) return json({ error: 'Ask AI is unavailable on this server. Your chat history is still available.' }, 503);
    if (running.has(actor.id) || running.size >= 4) return json({ error: 'Ask AI is busy. Try again shortly.' }, 429);
    running.add(actor.id);
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
    try {
      const live = await sessions.live(actor, session);
      if (!live) return missing();
      let anchor: SlideAnchor = { deck_id: live.deck_id, page: live.page };
      if (input.slide !== undefined) {
        if (!object(input.slide) || typeof input.slide.deck_id !== 'string' || !uuid.test(input.slide.deck_id) ||
            !integer(input.slide.page, 1)) return json({ error: 'Select a valid slide in this class.' }, 400);
        anchor = { deck_id: input.slide.deck_id.toLowerCase(), page: input.slide.page };
      }
      const deck = live.decks.find(entry => entry.id === anchor.deck_id);
      if (!deck || anchor.page > deck.page_count) return json({ error: 'This slide is unavailable in this class.' }, 422);
      if (input.area !== undefined && (!input.slide || !validLasso(input.area))) return json({ error: 'Mark a valid region on the selected slide.' }, 400);
      const area = validLasso(input.area) ? input.area : undefined;
      const includeHistory = input.includeHistory === true;
      const sources = await findLectureMaterial(sessions, actor, session, live, anchor, area, question, signal, semanticSearch, includeHistory);
      if (area && sources.length === 0) {
        signal.throwIfAborted();
        const saved = await store.append(actor, session, { id, question, kind: 'insufficient', citations: [],
          answer: 'I found no readable PDF text in the marked area. I cannot inspect images or drawings yet. Try asking about selectable text or describing the diagram.' }, input.revision);
        return saved === 'conflict' ? conflict() : saved ? json(saved, 201) : missing();
      }
      const access = new Map<string, boolean>([[session, true]]);
      const history: { question: string; answer: string }[] = [];
      for (const turn of turns.slice(-4)) {
        if (!includeHistory && turn.citations.some(citation => citation.session_id !== session)) continue;
        for (const citation of turn.citations) {
          if (!access.has(citation.session_id)) access.set(citation.session_id, !!await sessions.read(actor, citation.session_id));
        }
        if (turn.citations.every(citation => access.get(citation.session_id))) {
          history.push({ question: turn.question, answer: turn.answer.slice(0, 1000) });
        }
      }
      signal.throwIfAborted();
      const reply = readReply(await answer({ question, sources, history, marked: !!area }, signal), sources);
      signal.throwIfAborted();
      if (!reply) return json({ error: 'Ask AI returned an answer whose citations could not be verified. Try again.' }, 502);
      const saved = await store.append(actor, session, { id, question, ...reply }, input.revision);
      return saved === 'conflict' ? conflict() : saved ? json(saved, 201) : missing();
    } catch {
      return json({ error: signal.aborted ? 'Ask AI timed out or was interrupted. Try again.' : 'Ask AI could not answer. Try again.' }, signal.aborted ? 504 : 502);
    } finally {
      running.delete(actor.id);
    }
  };
}
