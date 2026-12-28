import { randomBytes } from 'node:crypto';
import { uuid } from './session-identity';

export type Account = { id: string; role: 'student' | 'lecturer'; email: string; hash: string };
export type AuthConfig = { accounts: readonly Account[]; origin: string };
const cookieName = 'lectura_demo_session';
const maxAge = 8 * 60 * 60;
const headers = { 'Cache-Control': 'no-store' };
const accountView = (account: Account) => ({ email: account.email, role: account.role });
const failure = (status: number, error: string) => Response.json({ error }, { status, headers });

export async function configuredAuth(env: NodeJS.ProcessEnv): Promise<AuthConfig | undefined> {
  const path = env.LECTURA_DEMO_ACCOUNTS;
  if (!path) return undefined;
  const origin = env.LECTURA_DEMO_ORIGIN ?? '';
  const url = new URL(origin);
  if (url.origin !== origin || !(url.protocol === 'https:' || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) throw Error('Configure a loopback HTTP or HTTPS demo origin.');
  const entries: unknown = await Bun.file(path).json();
  if (!Array.isArray(entries) || entries.length !== 4 || !entries.every(a => a && typeof a.id === 'string' && uuid.test(a.id) && (a.role === 'student' || a.role === 'lecturer') && typeof a.email === 'string' && /^\S+@\S+\.\S+$/.test(a.email) && a.email === a.email.toLowerCase() && typeof a.hash === 'string' && a.hash.startsWith('$argon2id$')) || entries.filter(a => a.role === 'lecturer').length !== 1 || new Set(entries.map(a => a.id)).size !== 4 || new Set(entries.map(a => a.email)).size !== 4) throw Error('Configure one lecturer and three unique student accounts with Argon2id hashes.');
  return { accounts: entries, origin };
}

export function createAuth({ accounts, origin }: AuthConfig) {
  const secure = origin.startsWith('https:') ? '; Secure' : '';
  const sessions = new Map<string, { account: Account; expires: number }>();
  // Fixed-size per-account attempt buckets; all unknown emails share one bucket.
  const attempts = new Map<string, { remaining: number; until: number }>();
  let checking = 0;
  const tokenIn = (request: Request) => request.headers.get('cookie')?.match(/(?:^|;\s*)lectura_demo_session=([A-Za-z0-9_-]{43})(?:;|$)/)?.[1] ?? '';
  const sessionIn = (request: Request) => {
    const token = tokenIn(request);
    const session = sessions.get(token);
    if (!session || session.expires <= Date.now()) { sessions.delete(token); return undefined; }
    return session.account;
  };
  const allowsWrite = (request: Request) => request.headers.get('origin') === origin && !['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') ?? '');
  const cookie = (token: string, age: number) => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure}`;
  return {
    actor: (request: Request) => sessionIn(request),
    allowsWrite,
    async route(request: Request, path: string) {
      if (path === '/api/auth/session' && request.method === 'GET') {
        const account = sessionIn(request);
        return account ? Response.json(accountView(account), { headers }) : failure(401, 'Sign in to Lectura.');
      }
      if (request.method !== 'POST' || !['/api/auth/login', '/api/auth/logout'].includes(path)) return failure(404, 'Not found.');
      if (!allowsWrite(request)) return failure(403, 'Open the configured Lectura site.');
      if (path.endsWith('/logout')) {
        sessions.delete(tokenIn(request));
        return new Response(null, { status: 204, headers: { ...headers, 'Set-Cookie': cookie('', 0) } });
      }
      if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return failure(415, 'Expected JSON.');
      const body = await request.text().catch(() => '');
      let input: { email?: unknown; password?: unknown } | null;
      try { input = body.length <= 2048 ? JSON.parse(body) : null; } catch { input = null; }
      if (typeof input?.email !== 'string' || typeof input.password !== 'string' || input.email.length > 254 || !input.password || input.password.length > 256) return failure(400, 'Enter a valid email and password.');
      const email = input.email.trim().toLowerCase();
      const account = accounts.find(a => a.email === email);
      const bucket = account?.id ?? 'unknown';
      const now = Date.now();
      let attempt = attempts.get(bucket);
      if (!attempt || attempt.until <= now) { attempt = { remaining: 8, until: now + 60_000 }; attempts.set(bucket, attempt); }
      if (attempt.remaining <= 0 || checking >= 2) return failure(429, 'Too many sign-in attempts. Try again shortly.');
      attempt.remaining--; checking++;
      try {
        const verified = await Bun.password.verify(input.password, (account ?? accounts[0]).hash);
        if (!account || !verified) return failure(401, 'Incorrect email or password.');
        attempts.delete(bucket);
        sessions.delete(tokenIn(request));
        for (const [key, session] of sessions) if (session.expires <= now) sessions.delete(key);
        if (sessions.size >= 256) return failure(503, 'Too many active sessions.');
        const token = randomBytes(32).toString('base64url');
        sessions.set(token, { account, expires: now + maxAge * 1000 });
        return Response.json(accountView(account), { headers: { ...headers, 'Set-Cookie': cookie(token, maxAge) } });
      } catch { return failure(503, 'Sign-in is temporarily unavailable.'); }
      finally { checking--; }
    },
  };
}