import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockOffset, offsetAmount, pickOffset, restoreClock, setClockOffset } from './clock.ts';

test('two servers that agree set the clock, one alone or a quarrel does not', () => {
  assert.equal(pickOffset([]), null);
  assert.equal(pickOffset([90_000]), null);
  assert.equal(pickOffset([90_010, 89_990]), 90_000);
  assert.equal(pickOffset([12, 9, 14, 11]), 12);
  // One server far off is outvoted.
  assert.equal(pickOffset([10, 12, 3_600_000]), 12);
  assert.equal(pickOffset([10, 12, 3_600_000, 3_600_004]), null);
  assert.equal(pickOffset([0, 86_400_000]), null);
  assert.equal(pickOffset([Number.NaN, 5, 7]), 6);
});

test('how far off is said in minutes, hours or days', () => {
  assert.deepEqual(offsetAmount(7 * 60_000 + 20_000), { unit: 'minutes', n: 7 });
  assert.deepEqual(offsetAmount(-90 * 60_000), { unit: 'minutes', n: 90 });
  assert.deepEqual(offsetAmount(3 * 3_600_000), { unit: 'hours', n: 3 });
  assert.deepEqual(offsetAmount(-5 * 86_400_000), { unit: 'days', n: 5 });
});

test('the corrected Date moves the present and nothing else', () => {
  const Real = Date;
  try {
    setClockOffset(3_600_000);
    assert.notEqual(Date, Real);
    assert.equal(clockOffset(), 3_600_000);
    const off = (ms: number) => Math.abs(ms - Real.now() - 3_600_000);
    assert.ok(off(Date.now()) < 1000);
    assert.ok(off(new Date().getTime()) < 1000);
    // A given moment stays that moment.
    assert.equal(new Date(0).getTime(), 0);
    assert.equal(new Date('2026-12-29T00:00:00Z').toISOString(), '2026-12-29T00:00:00.000Z');
    assert.equal(new Date(2026, 11, 29).getDate(), 29);
    assert.equal(Date.UTC(2026, 11, 29), Real.UTC(2026, 11, 29));
    assert.equal(Date.parse('2026-12-29T00:00:00Z'), Real.parse('2026-12-29T00:00:00Z'));
    // Dates of either kind are Dates to both.
    assert.ok(new Date() instanceof Date);
    assert.ok(new Date() instanceof Real);
    assert.ok(new Real() instanceof Date);
    assert.equal(Object.prototype.toString.call(new Date()), '[object Date]');
    assert.equal(typeof (Date as unknown as () => string)(), 'string');
    assert.deepEqual(structuredClone(new Date(5)), new Real(5));
    class Stamp extends Date {}
    assert.ok(new Stamp() instanceof Stamp);
    // A later answer replaces the first.
    setClockOffset(-2000);
    assert.ok(Math.abs(Date.now() - Real.now() + 2000) < 1000);
  } finally {
    restoreClock();
  }
  assert.equal(Date, Real);
});
