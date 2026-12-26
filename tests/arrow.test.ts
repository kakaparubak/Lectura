import { expect, test } from 'bun:test';
import { createHandler } from '../server/app';
import { applyArrowProposal } from '../src/arrow';

const arrow = { id: 'a', type: 'arrow', version: 1, versionNonce: 2, locked: false, isDeleted: false, startArrowhead: null, endArrowhead: 'arrow' } as const;
const note = { ...arrow, id: 'note', type: 'text' } as const;
const proposal = { kind: 'reverse', targetId: 'a', message: 'Reverse the selected arrow.' } as const;
const request = (body: unknown, origin = 'http://localhost:5173') => new Request('http://localhost:5173/api/ask', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const payload = { question: 'Reverse it', arrow: { id: 'a', startArrowhead: null, endArrowhead: 'arrow' } };

test('local ask returns a validated proposal without writing the scene', async () => {
  const response = await createHandler(async () => proposal)(request(payload));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(proposal);
  expect(arrow.endArrowhead).toBe('arrow');
});

test('foreign origins, invalid input, and a different model target are rejected', async () => {
  const handle = createHandler(async () => ({ ...proposal, targetId: 'note' }));
  expect((await handle(request(payload, 'https://other.example'))).status).toBe(403);
  expect((await handle(request({ ...payload, question: '' }))).status).toBe(400);
  expect((await handle(request(payload))).status).toBe(502);
});

test('accept changes only the selected arrow; a stale proposal changes nothing', () => {
  const result = applyArrowProposal([arrow, note], arrow, proposal, 3);
  expect(result?.[0]).toMatchObject({ startArrowhead: 'arrow', endArrowhead: null, version: 2 });
  expect(result?.[1]).toBe(note);
  expect(arrow.endArrowhead).toBe('arrow');
  expect(applyArrowProposal([{ ...arrow, version: 2 }, note], arrow, proposal, 3)).toBeNull();
});
