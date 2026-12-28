import { expect, test } from 'bun:test';
import { createHandler } from '../server/app';
import type { QuestionStore, Submission } from '../server/questions';
import type { Account, Guest } from '../server/session-identity';
import type { SessionStore } from '../server/sessions';

const session = 'dc6a10cf-323f-4ab9-aa37-1b71e2653184';
const other = '03e7eb8c-4156-41a7-9d08-c410270fc41a';
const deck = '403130ba-66c3-43c9-9812-1859944dcc73';
const id = 'e81f928f-3a78-47a5-b36c-70d195fe16fa';
const student: Account = { id: 'test-student', role: 'student' };
const lecturer: Account = { id: 'test-lecturer', role: 'lecturer', approved: true };
const admin: Account = { id: 'test-admin', role: 'admin' };
const guest: Guest = { id: 'test-guest', role: 'guest', sessionId: session };
const guestBearer = `lg_${'a'.repeat(64)}`;

function fixture() {
  const accounts = [student, lecturer, admin];
  const recorded: Submission[] = [];
  const questions: QuestionStore = {
    async list(_actor, requested) { return requested === session ? [] : null; },
    async submit(_actor, requested, input) { if (requested !== session) return 'missing'; recorded.push(input); return 'ok'; },
    async change(_actor, requested, _id, _action, revision) {
      return requested !== session ? 'missing' : revision === 1 ? 'conflict' : 'ok';
    },
    async projector(_actor, requested) {
      return requested === session ? { deck_id: deck, page: 1, closed_at: null, decks: [], spotlight: null } : null;
    },
    async author(actor, requested) { return actor === admin.id && requested === session ? { author_id: student.id } : null; },
  };
  const store: SessionStore = {
    async create() { return null; }, async join() { return null; }, async joinGuest() { return null; },
    async history() { return []; }, async read() { return null; }, async close() { return null; },
    async deck() { return null; }, async addDeck() { return null; }, async live() { return null; }, async setLive() { return 'missing'; },
  };
  const api = createHandler(undefined, undefined, { store, questions, identity: {
    async subject(token) { return accounts.some(account => account.id === token) ? token : null; },
    async account(subject) { return accounts.find(account => account.id === subject) ?? null; },
    async register() { throw new Error('Unexpected registration'); }, async approve() { return null; },
    async guest(token) { return token === guestBearer ? guest : null; },
  } });
  function request(path: string, token: string, body?: object) {
    return api(new Request(`http://localhost/api/lectures${path}`, {
      method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    }));
  }
  return { request, recorded };
}

test('Ask Lecturer validates attached slide and normalized lasso, and never accepts sender metadata', async () => {
  const { request, recorded } = fixture();
  const path = `/${session}/questions`;
  const question: Submission = { id, body: ' Question ', anonymous: true, deck_id: deck, page: 2, lasso: [[0, 0], [1, 0], [.5, .5]] };
  expect((await request(path, guestBearer, question)).status).toBe(403);
  expect((await request(path, lecturer.id, question)).status).toBe(403);
  expect((await request(path, student.id, { ...question, page: 0 })).status).toBe(400);
  expect((await request(path, student.id, { ...question, lasso: [[0, 0], [2, 0], [1, 1]] })).status).toBe(400);
  expect((await request(path, student.id, { ...question, page: null, deck_id: null })).status).toBe(400);
  expect((await request(path, student.id, { ...question, author_id: 'forged', author_name: 'forged' })).status).toBe(200);
  expect(recorded).toEqual([{ ...question, body: 'Question' }]);
  expect((await request(`/${other}/questions`, student.id, question)).status).toBe(404);
});

test('Question publication, projector reads, and audited sender lookups enforce different audiences', async () => {
  const { request } = fixture();
  const path = `/${session}/questions/${id}`;
  expect((await request(path, student.id, { action: 'publish', revision: 0 })).status).toBe(403);
  expect((await request(path, lecturer.id, { action: 'edit', revision: 0, body: 'Other text' })).status).toBe(403);
  expect((await request(path, lecturer.id, { action: 'publish', revision: 1 })).status).toBe(409);
  expect((await request(path, lecturer.id, { action: 'publish', revision: 0 })).status).toBe(200);
  expect((await request(`/${session}/projector`, guestBearer)).status).toBe(403);
  expect((await request(`/${session}/projector`, student.id)).status).toBe(403);
  expect((await request(`/${other}/projector`, lecturer.id)).status).toBe(404);
  const projector = await request(`/${session}/projector`, lecturer.id);
  expect(projector.headers.get('cache-control')).toContain('no-store');
  expect(await projector.json()).toHaveProperty('spotlight', null);
  expect((await request(`${path}/author`, lecturer.id, {})).status).toBe(403);
  expect((await request(`${path}/author`, admin.id)).status).toBe(403);
  expect(await (await request(`${path}/author`, admin.id, {})).json()).toEqual({ author_id: student.id });
});
