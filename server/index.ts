import { handleRequest } from './app';

const server = Bun.serve({ hostname: '127.0.0.1', port: 3001, fetch: handleRequest });
console.log(`Lectura API: ${server.url}`);
