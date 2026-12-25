import { afterEach, expect, test } from 'bun:test';

let server: ReturnType<typeof Bun.serve> | undefined;
afterEach(async () => { await server?.stop(true); });

test('the local server reports Pi installed but not connected to a model', async () => {
  const { handleRequest } = await import('../server/app');
  server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: handleRequest });
  const response = await fetch(new URL('/api/health', server.url));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ app: 'Lectura', runtime: 'pi', modelConfigured: false });
  expect((await fetch(new URL('/api/ask', server.url))).status).toBe(404);
});
