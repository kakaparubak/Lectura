import { expect, test } from 'bun:test';
import { createHandler } from '../server/app';

const origin = 'http://127.0.0.1:5173';
const owner = 'lecturer-test-secret-long-enough';
const student = 'student-test-secret-long-enough';
const id = '0678fe8c-7dd7-4423-96b1-bf39a27fe309';
const lecture = { id, title: 'Graph theory', closed_at: null };
const file = new Blob(['%PDF-1.7\n'], { type: 'application/pdf' });

test('lecture routes require a fixed test account and restrict lecturer actions', async () => {
  const handle = createHandler(undefined, { lecturerToken: owner, studentToken: student, store: {
    async create() { return { ...lecture, code: 'ABCD23' }; },
    async join() { return lecture; }, async history() { return [lecture]; },
    async close() { return { ...lecture, closed_at: '2026-12-26T00:00:00Z' }; },
    async deck() { return new Response(file); },
    async live() { return null; }, async setLive() { return null; },
  } });
  const call = (path: string, token?: string, body?: FormData | object) => handle(new Request(`${origin}/api/lectures${path}`, {
    method: body ? 'POST' : 'GET', headers: { Origin: origin, ...(token ? {Authorization: `Bearer ${token}`} : {}), ...(body && !(body instanceof FormData) ? {'Content-Type': 'application/json'} : {}) },
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  }));
  const upload = new FormData(); upload.set('title', lecture.title); upload.set('deck', file, 'lecture.pdf');
  expect((await call('/history')).status).toBe(401);
  expect((await call('', student, upload)).status).toBe(403);
  expect((await call('', owner, upload)).status).toBe(201);
  expect((await call('/join', student, { code: 'abcd23' })).status).toBe(200);
  expect(await (await call('/history', student)).json()).toEqual([lecture]);
  expect((await call(`/${id}/close`, student, {})).status).toBe(403);
  expect((await call(`/${id}/close`, owner, {})).status).toBe(200);
  expect(await (await call(`/${id}/deck`, student)).text()).toBe(await file.text());
});
