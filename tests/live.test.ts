import { expect, test } from 'bun:test';
import { createHandler } from '../server/app';
import type { LectureStore } from '../server/lectures';

const id = '0678fe8c-7dd7-4423-96b1-bf39a27fe309';
const url = `http://localhost/api/lectures/${id}/live`;
const owner = 'lecturer-test-key';
const student = 'student-test-key';

test('live state is private and only the lecturer can change an active lecture', async () => {
  let page = 1;
  let joined = false;
  let closed_at: string | null = null;
  const store: LectureStore = {
    async create() { throw Error('unused'); }, async join() { return null; }, async history() { return []; },
    async close() { return null; }, async deck() { return null; },
    async live(actor) { return actor === 'lecturer' || joined ? { page, closed_at } : null; },
    async setLive(_id, next) { if (closed_at) return null; page = next; return { page, closed_at }; },
  };
  const handle = createHandler(undefined, { lecturerToken: owner, studentToken: student, store });
  const call = (token: string, update?: unknown) => handle(new Request(url, {
    method: update === undefined ? 'GET' : 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: update === undefined ? undefined : JSON.stringify(update),
  }));
  expect((await call(student)).status).toBe(404);
  joined = true;
  expect((await call(student, { page: 3 })).status).toBe(403);
  expect((await call(owner, { page: 1.5 })).status).toBe(400);
  expect((await call(owner, { page: 2 })).status).toBe(200);
  expect(await (await call(student)).json()).toEqual({ page: 2, closed_at: null });
  closed_at = '2027-01-01T00:00:00Z';
  expect((await call(owner, { page: 3 })).status).toBe(409);
  expect(await (await call(student)).json()).toEqual({ page: 2, closed_at });
});
