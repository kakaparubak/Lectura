import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ArrowRequest } from '../src/arrow';

// Private, single-user adapter: use Pi's own credential refresh and keep auth out of the app.
export async function askPi(input: ArrowRequest, signal: AbortSignal): Promise<unknown> {
  const prompt = `You are Lectura's whiteboard assistant. Return only a JSON object with kind, targetId, and message. Echo the selected arrow ID exactly. The only supported edit is swapping the selected arrow's start and end arrowheads: use kind "reverse" only when asked to reverse it and the heads differ. Otherwise use kind "explain" with a short answer, or say the request is outside this test's scope. You cannot see the lecture, arrow geometry, or other board objects. Do not claim an edit was already made. Input JSON: ${JSON.stringify(input)}`;
  const env = { ...process.env };
  delete env.OPENAI_API_KEY;
  const runner = Bun.spawn([join(homedir(), '.local/bin/lectura-pi'), '--provider', 'openai-codex', '--model', 'gpt-6.2-astra', '--thinking', 'off', '--print', prompt], {
    cwd: homedir(), env, stdin: 'ignore', stdout: 'pipe', stderr: 'ignore', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  });
  const [text, status] = await Promise.all([new Response(runner.stdout).text(), runner.exited]);
  if (status !== 0 || text.length > 4000) throw new Error('Pi request failed');
  return JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1'));
}
