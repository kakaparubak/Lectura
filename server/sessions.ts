import { randomBytes } from 'node:crypto';
import { approvedLecturer, bearer, guestToken, uuid } from './session-identity';
import type { Lecturer, Principal, SessionIdentity, Student } from './session-identity';
import type { Lecture } from './lectures';
import { handleQuestions, questionPath } from './questions';
import type { QuestionStore } from './questions';
import { handleBoard } from './boards';
import type { BoardStore } from './boards';
import { createChatHandler } from './chat';
import type { ChatConfig } from './chat';

export type Session = Omit<Lecture, 'code'> & { code?: string | null; participant_count?: number | null };
export type SessionDeck = { id: string; name: string; page_count: number };
export type LivePosition = { deck_id: string; page: number; revision: number; closed_at: string | null; decks: SessionDeck[] };
export type LiveUpdate = Pick<LivePosition, 'deck_id' | 'page' | 'revision'>;
export type LiveResult = 'updated' | 'conflict' | 'invalid' | 'missing';

export interface SessionStore {
  create(actor: Lecturer, title: string, deck: File, pageCount: number): Promise<Session | null>;
  join(actor: Student, code: string): Promise<Session | null>;
  joinGuest(code: string, token: string, reuse: boolean): Promise<Session | null>;
  history(actor: Student | Lecturer): Promise<Session[]>;
  read(actor: Principal, id: string): Promise<Session | null>;
  close(actor: Lecturer, id: string): Promise<Session | null>;
  deck(actor: Principal, id: string, deckId?: string): Promise<Response | null>;
  addDeck(actor: Lecturer, id: string, file: File, pageCount: number): Promise<SessionDeck | null>;
  live(actor: Principal, id: string): Promise<LivePosition | null>;
  setLive(actor: Lecturer, id: string, update: LiveUpdate): Promise<LiveResult>;
}

export type SessionsConfig = { identity: SessionIdentity; store: SessionStore; questions?: QuestionStore; boards?: BoardStore; chat?: ChatConfig };
export const maxSessionDeckSize = 20 * 1024 * 1024;
const privateHeaders = { 'Cache-Control': 'private, no-store' };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: privateHeaders });
const error = (status: number, message: string) => json({ error: message }, status);
const missing = () => error(404, 'Session not found or unavailable.');

async function readPdfPageCount(file: File): Promise<number> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()), stopAtErrors: true });
  const deadline = AbortSignal.timeout(10_000);
  const stop = () => { void task.destroy().catch(() => undefined); };
  deadline.addEventListener('abort', stop, { once: true });
  try {
    const document = await task.promise;
    const metadata = await document.getMetadata();
    if ('EncryptFilterName' in metadata.info && metadata.info.EncryptFilterName !== null) return 0;
    await document.getPage(1);
    if (document.numPages > 1) await document.getPage(document.numPages);
    return document.numPages;
  } finally {
    deadline.removeEventListener('abort', stop);
    await task.destroy();
  }
}

async function joinCode(request: Request) {
  const body = await request.json().catch(() => null) as { code?: unknown } | null;
  const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
  return /^[A-Z2-9]{6}$/.test(code) ? code : null;
}

async function parseDeck(deck: FormDataEntryValue | null | undefined) {
  if (!(deck instanceof File)) return error(400, 'Choose a lecture PDF.');
  if (deck.size > maxSessionDeckSize) return error(413, 'PDFs must be 20 MiB or smaller.');
  if (!/\.pdf$/i.test(deck.name) || await deck.slice(0, 5).text() !== '%PDF-') return error(400, 'Choose a PDF. Export PowerPoint slides to PDF first.');
  const pageCount = await readPdfPageCount(deck).catch(() => 0);
  return pageCount ? { file: deck, pageCount } : error(400, 'Could not read this PDF. Export an unlocked PDF and try again.');
}

function validInteger(value: unknown, minimum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= minimum && value <= 2_147_483_647;
}

export function createSessionsHandler({ identity, store, questions, boards, chat }: SessionsConfig) {
  const handleChat = chat && createChatHandler(chat, store);
  // Bound anonymous join work per process. The deployment proxy must also limit requests per client.
  const guestWindowMs = 60_000;
  let guestWindow = 0;
  let guestAttempts = 0;

  return async function handle(request: Request, path: string, demo?: { id: string; role: 'lecturer' | 'student' }): Promise<Response> {
    const { method } = request;
    const token = bearer(request);
    if (method === 'POST') {
      const uploads = path === '' || /^\/[^/]+\/decks$/.test(path);
      if (request.headers.get('content-type')?.split(';')[0] !== (uploads ? 'multipart/form-data' : 'application/json')) {
        return error(415, uploads ? 'Expected a PDF upload.' : 'Expected JSON.');
      }
    }
    try {
      if (method === 'POST' && path === '/guest') {
        if (request.headers.has('authorization') && (!token || !guestToken.test(token))) return error(400, 'Use a guest credential for guest join.');
        const now = Date.now();
        if (now >= guestWindow) { guestWindow = now + guestWindowMs; guestAttempts = 0; }
        if (++guestAttempts > 120) return error(429, 'Too many guest join attempts. Try again shortly.');
        const code = await joinCode(request);
        if (!code) return error(400, 'Enter a six-character lecture code.');
        const guestKey = token ?? `lg_${randomBytes(32).toString('hex')}`;
        const lecture = await store.joinGuest(code, guestKey, !!token);
        return lecture ? json({ lecture, token: guestKey }, 201) : missing();
      }

      if (!token && !demo) return error(401, 'Sign in or join as Guest.');
      const subject = token ? (guestToken.test(token) ? null : await identity.subject(token)) : demo!.id;
      if (method === 'POST' && path === '/register') {
        if (demo) return error(403, 'Demo account roles are already assigned.');
        if (!subject) return error(401, 'Sign in with Google.');
        const body = await request.json().catch(() => null) as { role?: unknown } | null;
        if (body?.role !== 'student' && body?.role !== 'lecturer') return error(400, 'Choose Student or Lecturer.');
        const account = await identity.register(subject, body.role);
        return account.role === body.role ? json(account) : error(409, 'This account already has a different role.');
      }

      const actor = subject ? await identity.account(subject) : token && guestToken.test(token) ? await identity.guest(token) : null;
      if (demo && actor?.role !== demo.role) return error(403, 'Demo account is not configured.');
      if (method === 'GET' && path === '/me' && subject) return json(actor);
      if (!actor) return error(subject ? 403 : 401, subject ? 'Register a role first.' : 'Sign in or join as Guest.');

      const discussion = questionPath(path);
      if (discussion) return questions ? await handleQuestions(request, discussion, actor, questions) : missing();

      const approval = path.match(/^\/lecturers\/([^/]+)\/approve$/);
      if (method === 'POST' && approval && uuid.test(approval[1])) {
        if (actor.role !== 'admin') return error(403, 'Only an Admin can approve lecturers.');
        const lecturer = await identity.approve(actor.id, approval[1]);
        return lecturer ? json(lecturer) : error(404, 'Lecturer not found.');
      }

      if (method === 'GET' && path === '/history') {
        if (actor.role !== 'student' && !approvedLecturer(actor)) return error(403, 'History is unavailable for this account.');
        return json(await store.history(actor));
      }
      if (method === 'POST' && path === '/join') {
        if (actor.role !== 'student') return error(403, 'Only a Student account can join here.');
        const code = await joinCode(request);
        if (!code) return error(400, 'Enter a six-character lecture code.');
        const lecture = await store.join(actor, code);
        return lecture ? json(lecture) : missing();
      }
      if (method === 'POST' && path === '') {
        if (!approvedLecturer(actor)) return error(403, 'Only an approved Lecturer can create a session.');
        const data = await request.formData().catch(() => null);
        const title = data?.get('title');
        if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) return error(400, 'Provide a lecture title.');
        const deck = await parseDeck(data?.get('deck'));
        if (deck instanceof Response) return deck;
        const lecture = await store.create(actor, title.trim(), deck.file, deck.pageCount);
        return lecture ? json(lecture, 201) : error(403, 'Lecturer approval is required.');
      }

      const match = path.match(/^\/([^/]+)(?:\/(close|deck|live|decks|board|chat)(?:\/([^/]+))?)?$/);
      if (!match || !uuid.test(match[1]) || (match[3] && (match[2] !== 'decks' || !uuid.test(match[3])))) return missing();
      const [, id, action, deckId] = match;
      if (action === 'chat') {
        if (actor.role !== 'student') return error(403, 'Only a Student can access personal chat.');
        return handleChat ? await handleChat(request, actor, id.toLowerCase()) : missing();
      }
      if (action === 'board') {
        if (actor.role !== 'student') return error(403, 'Only a Student can access personal whiteboard notes.');
        return boards ? await handleBoard(request, actor, id, boards) : missing();
      }
      if (method === 'POST' && action === 'close') {
        if (!approvedLecturer(actor)) return error(403, 'Only an approved Lecturer can end a session.');
        const lecture = await store.close(actor, id);
        return lecture ? json(lecture) : missing();
      }
      if (method === 'POST' && action === 'decks' && !deckId) {
        if (!approvedLecturer(actor)) return error(403, 'Only an approved Lecturer can add a deck.');
        const lecture = await store.read(actor, id);
        if (!lecture) return missing();
        if (lecture.closed_at) return error(409, 'The session has ended.');
        const data = await request.formData().catch(() => null);
        const input = await parseDeck(data?.get('deck'));
        if (input instanceof Response) return input;
        const deck = await store.addDeck(actor, id, input.file, input.pageCount);
        return deck ? json(deck, 201) : error(409, 'The deck could not be added to this session.');
      }
      if (method === 'POST' && action === 'live') {
        if (!approvedLecturer(actor)) return error(403, 'Only an approved Lecturer can change the live slide.');
        const body = await request.json().catch(() => null) as Partial<LiveUpdate> | null;
        if (typeof body?.deck_id !== 'string' || !uuid.test(body.deck_id) || !validInteger(body.page, 1) || !validInteger(body.revision, 0)) {
          return error(400, 'Provide a valid deck, page and revision.');
        }
        const result = await store.setLive(actor, id, { deck_id: body.deck_id, page: body.page, revision: body.revision });
        if (result === 'missing') return missing();
        if (result === 'invalid') return error(422, 'The slide is unavailable in this session.');
        if (result === 'conflict') return error(409, 'The live position changed or the session ended.');
        const position = await store.live(actor, id);
        return position ? json(position) : missing();
      }
      if (method !== 'GET') return missing();
      if (actor.role === 'admin' || (actor.role === 'lecturer' && !actor.approved)) return error(403, 'Session access is unavailable for this account.');
      if (actor.role === 'guest' && actor.sessionId !== id.toLowerCase()) return missing();
      if (!action) {
        const lecture = await store.read(actor, id);
        return lecture ? json(lecture) : missing();
      }
      if (action === 'live') {
        const position = await store.live(actor, id);
        return position ? json(position) : missing();
      }
      if (action !== 'deck' && !(action === 'decks' && deckId)) return missing();
      const deck = await store.deck(actor, id, deckId);
      return deck ? new Response(deck.body, { headers: {
        ...privateHeaders, 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="lecture.pdf"',
        'X-Content-Type-Options': 'nosniff',
      } }) : missing();
    } catch (cause) {
      if (/^\/[^/]+\/(board|chat)$/.test(path) && typeof cause === 'object' && cause !== null &&
          'code' in cause && (cause.code === 'PGRST202' || cause.code === '42883')) {
        return error(503, path.endsWith('/board') ? 'Saved whiteboards are not set up on this server.' : 'Chat storage is not set up on this server.');
      }
      return error(502, 'Session service is unavailable. Try again.');
    }
  };
}
