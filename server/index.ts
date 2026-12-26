import { createHandler } from './app';
import { askPi } from './pi';
import { maxDeckSize } from './lectures';
import { configuredLectures } from './supabase';

const lectures = configuredLectures(process.env);
const privatePi = process.env.LECTURA_PRIVATE_PI === '1';
if (lectures && privatePi) throw new Error('Run the personal Pi test separately from lecture sessions.');
const server = Bun.serve({ hostname: '127.0.0.1', port: 3001, maxRequestBodySize: maxDeckSize + 65_536,
  idleTimeout: 40, fetch: createHandler(privatePi ? askPi : undefined, lectures) });
console.log(`Lectura API: ${server.url}`);
