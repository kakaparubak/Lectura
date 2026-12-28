import { expect, test } from 'bun:test';
import { signedOutMode } from '../src/login-mode';

test('a Google session bypasses the demo screen when there is no demo cookie', async () => {
  expect(await signedOutMode(async () => true)).toBe('legacy');
  expect(await signedOutMode(async () => false)).toBe('signed-out');
  expect(await signedOutMode()).toBe('signed-out');
});
