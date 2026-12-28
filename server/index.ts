import { createHandler } from './app';
import { askPi } from './pi';
import { maxDeckSize } from './lectures';
import { configuredLectures } from './supabase';
import { configuredSessions } from './session-supabase';
import { maxSessionDeckSize } from './sessions';
import { configuredAuth } from './auth';

const lectures = configuredLectures(process.env);
const sessions = configuredSessions(process.env);
const auth = sessions ? await configuredAuth(process.env) : undefined;
const privatePi = process.env.LECTURA_PRIVATE_PI === '1';
if (sessions && lectures) throw new Error('Choose either account sessions or private prototype sessions.');
if ((lectures || sessions) && privatePi) throw new Error('Run the personal Pi test separately from lecture sessions.');
const server = Bun.serve({ hostname: '127.0.0.1', port: 3001, maxRequestBodySize: (sessions ? maxSessionDeckSize : maxDeckSize) + 65_536,
  idleTimeout: 40, fetch: createHandler(privatePi ? askPi : undefined, lectures, sessions, auth) });
console.log(`Lectura API: ${server.url}`);