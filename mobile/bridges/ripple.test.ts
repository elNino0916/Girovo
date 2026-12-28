import assert from 'node:assert/strict';
import test from 'node:test';
import { pressOutcome, PRESS_SLOP_PX } from './ripple.ts';

test('a finger that scrolls shows no press', () => {
  assert.equal(pressOutcome('cancel', 0), 'drop');
  assert.equal(pressOutcome('move', PRESS_SLOP_PX + 1), 'drop');
  assert.equal(pressOutcome('up', PRESS_SLOP_PX + 4), 'drop');
});

test('a tap and a held press show', () => {
  assert.equal(pressOutcome('up', 2), 'show');
  assert.equal(pressOutcome('wait', 0), 'show');
  assert.equal(pressOutcome('move', 3), 'keep');
});
