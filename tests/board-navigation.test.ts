import { expect, test } from 'bun:test';
import { allowBoardExit } from '../src/board-navigation';

test('leaving with unsaved notes requires explicit discard; leaving during a save is blocked', () => {
  let prompts = 0;
  const confirm = () => { prompts++; return false; };
  expect(allowBoardExit(false, false, confirm)).toBe(true);
  expect(allowBoardExit(true, true, confirm)).toBe(false);
  expect(prompts).toBe(0);
  expect(allowBoardExit(true, false, confirm)).toBe(false);
  expect(prompts).toBe(1);
  expect(allowBoardExit(true, false, () => true)).toBe(true);
});
