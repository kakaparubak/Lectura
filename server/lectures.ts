import { timingSafeEqual } from 'node:crypto';

export type Actor = 'lecturer' | 'student';
export type Lecture = { id: string; title: string; closed_at: string | null; code?: string };
export type LiveState = { page: number; closed_at: string | null };
export interface LectureStore {
  create(title: string, deck: File): Promise<Lecture>;
  join(actor: Actor, code: string): Promise<Lecture | null>;
  history(actor: Actor): Promise<Lecture[]>;
  close(id: string): Promise<Lecture | null>;
  deck(actor: Actor, id: string): Promise<Response | null>;
  live(actor: Actor, id: string): Promise<LiveState | null>;
  setLive(id: string, page: number): Promise<LiveState | null>;
}
export type LectureConfig = { lecturerToken: string; studentToken: string; store: LectureStore };
export const maxDeckSize = 5 * 1024 * 1024;
const error = (status: number, message: string) => Response.json({ error: message }, { status });
const equal = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export async function handleLecture(request: Request, path: string, config: LectureConfig) {
  const token = request.headers.get('authorization')?.match(/^Bearer (\S+)$/i)?.[1] ?? '';
  const actor = equal(token, config.lecturerToken) ? 'lecturer' : equal(token, config.studentToken) ? 'student' : null;
  if (!actor) return error(401, 'Enter your test account key.');
  const { store } = config;
  try {
    if (path === '/history' && request.method === 'GET') return Response.json(await store.history(actor));
    if (path === '' && request.method === 'POST') {
      if (actor !== 'lecturer') return error(403, 'Only the lecturer can create a lecture.');
      const data = await request.formData().catch(() => null);
      const title = data?.get('title');
      const deck = data?.get('deck');
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 120 || !(deck instanceof File)) return error(400, 'Provide a lecture title and a PDF.');
      if (deck.size > maxDeckSize) return error(413, 'PDFs must be 5 MB or smaller.');
      if (await deck.slice(0, 5).text() !== '%PDF-') return error(400, 'That file is not a PDF.');
      return Response.json(await store.create(title.trim(), deck), { status: 201 });
    }
    if (path === '/join' && request.method === 'POST') {
      if (actor !== 'student') return error(403, 'Use the student test account to join.');
      const body = await request.json().catch(() => null) as { code?: unknown } | null;
      const code = typeof body?.code === 'string' ? body.code.trim().toUpperCase() : '';
      if (!/^[A-Z2-9]{6}$/.test(code)) return error(400, 'Enter a six-character lecture code.');
      const lecture = await store.join(actor, code);
      return lecture ? Response.json(lecture) : error(404, 'This code is invalid or the lecture has ended.');
    }
    const match = path.match(/^\/([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})\/(close|deck|live)$/i);
    if (match?.[2] === 'live' && request.method === 'GET') {
      const live = await store.live(actor, match[1]);
      return live ? Response.json(live, { headers: { 'Cache-Control': 'private, no-store' } }) : error(404, 'Lecture not found.');
    }
    if (match?.[2] === 'live' && request.method === 'PUT') {
      if (actor !== 'lecturer') return error(403, 'Only the lecturer can change the live slide.');
      const body = await request.json().catch(() => null) as { page?: unknown } | null;
      const page = body?.page;
      if (typeof page !== 'number' || !Number.isInteger(page) || page < 1 || page > 2147483647) return error(400, 'Invalid slide number.');
      const live = await store.setLive(match[1], page);
      return live ? Response.json(live) : error(409, 'The lecture is no longer active.');
    }
    if (match?.[2] === 'close' && request.method === 'POST') {
      if (actor !== 'lecturer') return error(403, 'Only the lecturer can close a lecture.');
      const lecture = await store.close(match[1]);
      return lecture ? Response.json(lecture) : error(404, 'Lecture not found.');
    }
    if (match?.[2] === 'deck' && request.method === 'GET') {
      const pdf = await store.deck(actor, match[1]);
      return pdf ? new Response(pdf.body, { headers: { 'Content-Type': 'application/pdf', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="lecture.pdf"', 'X-Content-Type-Options': 'nosniff' } }) : error(404, 'Lecture not found.');
    }
    return error(404, 'Not found.');
  } catch {
    return error(502, 'Lecture storage is unavailable. Try again.');
  }
}
