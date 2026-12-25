import { Agent } from '@earendil-works/pi-agent-core';

export function handleRequest(request: Request): Response {
  if (request.method === 'GET' && new URL(request.url).pathname === '/api/health') {
    return Response.json({ app: 'Lectura', runtime: typeof Agent === 'function' ? 'pi' : 'unavailable', modelConfigured: false });
  }
  return new Response('Not found', { status: 404 });
}
