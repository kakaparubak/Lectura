import { Agent } from '@earendil-works/pi-agent-core';
import type { ArrowContext, ArrowRequest } from '../src/arrow';
import { handleLecture } from './lectures';
import type { LectureConfig } from './lectures';
import { createSessionsHandler } from './sessions';
import type { SessionsConfig } from './sessions';
import { createAuth } from './auth';
import type { AuthConfig } from './auth';

type Propose = (input: ArrowRequest, signal: AbortSignal) => Promise<unknown>;
const object = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const head = (value: unknown): value is string | null => value === null || (typeof value === 'string' && /^[a-z-]{1,32}$/i.test(value));

export function createHandler(propose?: Propose, lectures?: LectureConfig, sessions?: SessionsConfig, authConfig?: AuthConfig) {
  const auth = sessions && authConfig && createAuth(authConfig);
  let busy = false;
  const handleSessions = sessions && createSessionsHandler(sessions);
  return async function handle(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (auth && url.pathname.startsWith('/api/auth/')) return auth.route(request, url.pathname);
    if (url.pathname === '/api/lectures' || url.pathname.startsWith('/api/lectures/')) {
      const path = url.pathname.slice('/api/lectures'.length);
      if (handleSessions) {
        const demo = request.headers.has('authorization') ? undefined : auth?.actor(request);
        if (demo && request.method !== 'GET' && !auth?.allowsWrite(request)) return Response.json({ error: 'Open the configured Lectura site.' }, { status: 403 });
        return handleSessions(request, path, demo);
      }
      if (!lectures) return Response.json({ error: 'Lecture storage is not configured.' }, { status: 503 });
      return handleLecture(request, path, lectures);
    }
    if (request.method === 'GET' && url.pathname === '/api/health') {
      return Response.json({ app: 'Lectura', runtime: typeof Agent === 'function' ? 'pi' : 'unavailable', modelConfigured: !!propose });
    }
    if (request.method !== 'POST' || url.pathname !== '/api/ask') return new Response('Not found', { status: 404 });
    const error = (status: number, message: string) => Response.json({ error: message }, { status });
    const origin = request.headers.get('origin') ?? '';
    const fetchSite = request.headers.get('sec-fetch-site');
    // The Vite proxy may replace Host; browser Fetch Metadata retains the original origin relationship.
    if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin) || (fetchSite && fetchSite !== 'same-origin')) return error(403, 'Use the local Lectura workspace.');
    if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return error(415, 'Expected JSON.');
    let input: unknown;
    try {
      const json = await request.text();
      if (json.length > 8192) return error(413, 'Request is too large.');
      input = JSON.parse(json);
    } catch { return error(400, 'Invalid request.'); }
    if (!object(input) || typeof input.question !== 'string' || !input.question.trim() || input.question.length > 500 || !object(input.arrow)) return error(400, 'Enter a question and select one arrow.');
    const { id, startArrowhead, endArrowhead } = input.arrow;
    if (typeof id !== 'string' || !/^[\w-]{1,80}$/.test(id) || !head(startArrowhead) || !head(endArrowhead)) return error(400, 'Invalid selection.');
    if (!propose) return error(503, 'Pi is not enabled for this local server.');
    if (busy) return error(429, 'An AI request is already running.');
    const arrow: ArrowContext = { id, startArrowhead, endArrowhead };
    busy = true;
    try {
      const result = await propose({ question: input.question.trim(), arrow }, request.signal);
      if (!object(result) || (result.kind !== 'reverse' && result.kind !== 'explain') || result.targetId !== id || typeof result.message !== 'string' || !result.message.trim() || result.message.length > 450 || (result.kind === 'reverse' && startArrowhead === endArrowhead)) return error(502, 'Pi did not return a valid proposal for this arrow.');
      return Response.json({ kind: result.kind, targetId: result.targetId, message: result.message });
    } catch {
      return error(502, 'Pi could not answer. Check your sign-in or retry.');
    } finally { busy = false; }
  };
}

export const handleRequest = createHandler();