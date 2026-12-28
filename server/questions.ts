import { approvedLecturer, uuid } from './session-identity';
import type { Principal, Student, Lecturer } from './session-identity';
import type { SessionDeck } from './sessions';

export type Lasso = [number, number][];
export type Question = {
  id: string; deck_id: string; page: number; body: string; anonymous: boolean; author_label: string; lasso: Lasso | null;
  created_at: string; shown_at: string | null; status: 'pending' | 'answered' | 'dismissed' | 'withdrawn' | 'unanswered';
  moderation: 'unavailable' | 'clear' | 'flagged' | null; revision: number; mine: boolean;
};
export type ProjectorState = { deck_id: string; page: number; decks: SessionDeck[]; closed_at: string | null;
  spotlight: Pick<Question, 'body' | 'author_label' | 'lasso'> | null };
export type Submission = Pick<Question, 'id' | 'body' | 'anonymous' | 'lasso'> & { deck_id: string | null; page: number | null };
export type Change = 'edit' | 'withdraw' | 'publish' | 'answer' | 'dismiss' | 'back';
type Outcome = 'ok' | 'missing' | 'conflict' | 'invalid';
export interface QuestionStore {
  list(actor: Principal, session: string): Promise<Question[] | null>;
  submit(actor: Student, session: string, input: Submission): Promise<Outcome>;
  change(actor: Student | Lecturer, session: string, id: string | null, action: Change, revision: number | null, body: string | null): Promise<Outcome>;
  projector(actor: Lecturer, session: string): Promise<ProjectorState | null>;
  author(admin: string, session: string, id: string): Promise<{ author_id: string } | null>;
}

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
const missing = () => json({ error: 'Session or question unavailable.' }, 404);
const forbidden = () => json({ error: 'This action is unavailable for your account.' }, 403);
const invalid = () => json({ error: 'Check the question, selected slide, and lasso.' }, 400);
const result = (outcome: Outcome) => {
  if (outcome === 'missing') return missing();
  if (outcome === 'invalid') return invalid();
  if (outcome === 'conflict') return json({ error: 'The question changed or the session ended. Refresh before trying again.' }, 409);
  return json({ ok: true });
};

async function data(request: Request): Promise<Record<string, unknown> | null> {
  const value: unknown = await request.json().catch(() => null);
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function bodyText(value: unknown) {
  if (typeof value !== 'string') return null;
  const body = value.trim();
  return body && body.length <= 2000 && !body.includes('\0') ? body : null;
}

export function validLasso(value: unknown): value is Lasso {
  return Array.isArray(value) && value.length >= 3 && value.length <= 160 && value.every(point =>
    Array.isArray(point) && point.length === 2 && point.every(n => typeof n === 'number' && n >= 0 && n <= 1));
}

const integer = (n: unknown, min: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= 2_147_483_647;

export function questionPath(path: string) {
  return path.match(/^\/([^/]+)\/(questions|projector)(?:\/([^/]+))?(?:\/(author))?$/);
}

export async function handleQuestions(request: Request, match: RegExpMatchArray, actor: Principal, store: QuestionStore) {
  const [, session, resource, id, detail] = match;
  if (!uuid.test(session)) return missing();
  if (id && detail === 'author' && resource === 'questions' && request.method === 'POST' && uuid.test(id)) {
    if (actor.role !== 'admin') return forbidden();
    const author = await store.author(actor.id, session, id);
    return author ? json(author) : missing();
  }
  if (resource === 'projector') {
    if (!approvedLecturer(actor)) return forbidden();
    if (!id && request.method === 'GET') {
      const state = await store.projector(actor, session);
      return state ? json(state) : missing();
    }
    if (id === 'live' && !detail && request.method === 'POST') return result(await store.change(actor, session, null, 'back', null, null));
    return missing();
  }
  if (actor.role !== 'student' && !approvedLecturer(actor)) return forbidden();
  if (!id && request.method === 'GET') {
    const questions = await store.list(actor, session);
    return questions ? json(questions) : missing();
  }
  if (request.method !== 'POST' || detail) return missing();
  const input = await data(request);
  if (!id) {
    if (actor.role !== 'student') return forbidden();
    const body = bodyText(input?.body);
    if (!input || !body || typeof input.id !== 'string' || !uuid.test(input.id) || typeof input.anonymous !== 'boolean') return invalid();
    const noSlide = input.deck_id == null && input.page == null;
    const deck = typeof input.deck_id === 'string' && uuid.test(input.deck_id) ? input.deck_id : null;
    const page = integer(input.page, 1) ? input.page : null;
    const lasso = validLasso(input.lasso) ? input.lasso : null;
    if ((!noSlide && (!deck || !page)) || (input.lasso != null && (!lasso || noSlide))) return invalid();
    const outcome = await store.submit(actor, session, { id: input.id, body, anonymous: input.anonymous, deck_id: deck, page, lasso });
    return result(outcome);
  }
  if (!uuid.test(id) || !input || !integer(input.revision, 0)) return invalid();
  const action = input.action;
  if (action !== 'edit' && action !== 'withdraw' && action !== 'publish' && action !== 'answer' && action !== 'dismiss') return invalid();
  if ((action === 'edit' || action === 'withdraw') !== (actor.role === 'student')) return forbidden();
  const body = bodyText(input.body);
  if (action === 'edit' && !body) return invalid();
  return result(await store.change(actor, session, id, action, input.revision, body));
}
