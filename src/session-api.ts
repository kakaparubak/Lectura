import { COOKIE_SESSION } from './login';

export class SessionError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export async function requestSession(path: string, token?: string, body?: FormData | object, signal?: AbortSignal): Promise<Response> {
  const headers = new Headers();
  if (token && token !== COOKIE_SESSION) headers.set('Authorization', `Bearer ${token}`);
  if (body && !(body instanceof FormData)) headers.set('Content-Type', 'application/json');
  const response = await fetch(`/api/lectures${path}`, {
    method: body ? 'POST' : 'GET', cache: 'no-store', headers, signal,
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new SessionError(response.status, details?.error ?? 'Could not reach the lecture server.');
  }
  return response;
}