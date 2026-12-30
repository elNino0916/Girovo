import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MODULE_DATA_LIMITS, mergedModuleData, moduleDataSizes, moduleEntries, sanitizeModuleData, textBytes, withModuleValue, withoutModule } from './module-store.ts';

test('a module keeps texts by key, and only under its own name', () => {
  let data = withModuleValue(undefined, 'girovo-contracts', 'open', '{"ended":true}')!;
  data = withModuleValue(data, 'girovo-budgets', 'open', 'x')!;
  assert.deepEqual({ ...moduleEntries(data, 'girovo-contracts') }, { open: '{"ended":true}' });
  assert.deepEqual({ ...moduleEntries(data, 'girovo') }, {});
  assert.equal(withModuleValue(data, 'girovo-contracts', 'open', '{"ended":true}'), data, 'nothing changes, nothing is written');
  const gone = withModuleValue(data, 'girovo-contracts', 'open', null)!;
  assert.deepEqual(Object.keys(gone), ['girovo-budgets/open']);
  assert.equal(withModuleValue(gone, 'girovo-contracts', 'open', null), gone);
});

test('keys and module names are plain, values and their sum have a size', () => {
  assert.equal(withModuleValue({}, 'girovo-contracts', 'a/b', 'x'), null);
  assert.equal(withModuleValue({}, 'girovo-contracts', '', 'x'), null);
  assert.equal(withModuleValue({}, 'Girovo/../x', 'a', 'x'), null);
  assert.equal(withModuleValue({}, 'm', 'a', 'x'.repeat(MODULE_DATA_LIMITS.value + 1)), null);
  let data: Record<string, string> = {};
  for (let i = 0; i < MODULE_DATA_LIMITS.keys; i++) data = withModuleValue(data, 'm', `k${i}`, 'x')!;
  assert.equal(withModuleValue(data, 'm', 'one-more', 'x'), null);
  assert.ok(withModuleValue(data, 'm', 'k0', 'y'), 'a key it has can change');
  let big: Record<string, string> = {};
  for (let i = 0; i < 4; i++) big = withModuleValue(big, 'm', `k${i}`, 'x'.repeat(16_000))!;
  assert.equal(withModuleValue(big, 'm', 'k4', 'x'), null, 'the sum is full');
  assert.ok(withModuleValue(big, 'm', 'k0', 'x'), 'and a shorter value fits');
});

test('only so many modules keep something', () => {
  let data: Record<string, string> = {};
  for (let i = 0; i < MODULE_DATA_LIMITS.modules; i++) data = withModuleValue(data, `m${i}`, 'k', 'x')!;
  assert.equal(withModuleValue(data, 'another', 'k', 'x'), null);
  assert.ok(withModuleValue(data, 'm0', 'k2', 'x'));
  assert.equal(moduleDataSizes(data).size, MODULE_DATA_LIMITS.modules);
});

test('removing a module\'s data leaves the others', () => {
  const data = { 'a/k': '1', 'a/l': '2', 'ab/k': '3' };
  assert.deepEqual(withoutModule(data, 'a'), { 'ab/k': '3' });
  assert.deepEqual(moduleDataSizes(data).get('a'), { keys: 2, bytes: 2 });
});

test('a vault from elsewhere is held to the same rules', () => {
  assert.equal(sanitizeModuleData(null), undefined);
  assert.equal(sanitizeModuleData([]), undefined);
  assert.deepEqual(sanitizeModuleData({ 'a/k': 'v', 'a/bad key': 'v', '/k': 'v', nopath: 'v', 'a/n': 7, 'A/k': 'v' }), { 'a/k': 'v' });
  assert.equal(sanitizeModuleData({ 'a/k': 'x'.repeat(20_000) }), undefined);
});

test('a size is what the text takes in the vault\'s file', () => {
  assert.equal(textBytes('abc'), 3);
  assert.equal(textBytes('\u20ac'), 3);
  assert.equal(textBytes('\u0001'), 6, 'a control character is written out');
  assert.equal(textBytes('"'), 2);
  // Four texts of 16,000 control characters are 16,000 characters each and 96,000 bytes each.
  assert.equal(withModuleValue({}, 'm', 'k', '\u0001'.repeat(MODULE_DATA_LIMITS.value)), null);
  assert.ok(withModuleValue({}, 'm', 'k', '\u0001'.repeat(Math.floor(MODULE_DATA_LIMITS.value / 6))));
});

test('all modules together stay small beside the vault', () => {
  let data: Record<string, string> = {};
  const full = (id: string) => {
    for (let i = 0; i < 4; i++) data = withModuleValue(data, id, `k${i}`, 'x'.repeat(15_900)) ?? data;
  };
  full('a');
  full('b');
  full('c');
  const bytes = Buffer.byteLength(JSON.stringify(data), 'utf8');
  assert.ok(bytes <= MODULE_DATA_LIMITS.all + 2_000, `${bytes} bytes`);
  assert.equal(withModuleValue(data, 'd', 'k', 'x'.repeat(15_900)), null, 'the room is used up');
  assert.ok(withModuleValue(data, 'd', 'k', 'x'), 'a small note still fits');
  assert.ok(Object.keys(moduleEntries(data, 'c')).length < 4);
});

test('a key may be named like something every object has', () => {
  let data = withModuleValue({}, 'm', 'constructor', 'c')!;
  data = withModuleValue(data, 'm', '__proto__', 'p')!;
  data = withModuleValue(data, 'm', 'toString', 't')!;
  const own = moduleEntries(data, 'm');
  assert.deepEqual(Object.keys(own).sort(), ['__proto__', 'constructor', 'toString']);
  assert.equal(own.constructor, 'c');
  assert.equal(own['__proto__'], 'p');
  assert.equal(moduleEntries({}, 'm').constructor, undefined, 'and one that was never set is not there');
  assert.equal(moduleEntries({}, 'm').valueOf, undefined);
  assert.deepEqual(moduleDataSizes(data).get('m'), { keys: 3, bytes: 3 });
  // Counted like every other key.
  let many: Record<string, string> = withModuleValue({}, 'm', '__proto__', 'x')!;
  for (let i = 0; i < MODULE_DATA_LIMITS.keys - 1; i++) many = withModuleValue(many, 'm', `k${i}`, 'x')!;
  assert.equal(withModuleValue(many, 'm', 'constructor', 'x'), null);
  assert.deepEqual(sanitizeModuleData(data), data);
});

test('checking a vault holds it to the limits one write would, in one pass', () => {
  const raw: Record<string, string> = {};
  for (let m = 0; m < 40; m++) for (let k = 0; k < 70; k++) raw[`m${m}/k${k}`] = 'x';
  const started = Date.now();
  const kept = sanitizeModuleData(raw)!;
  assert.ok(Date.now() - started < 500, 'thousands of entries are no wait');
  const sizes = moduleDataSizes(kept);
  assert.equal(sizes.size, MODULE_DATA_LIMITS.modules);
  assert.ok([...sizes.values()].every((s) => s.keys === MODULE_DATA_LIMITS.keys));
  // The same answer as writing them one by one.
  let slow: Record<string, string> = {};
  for (const [at, value] of Object.entries({ 'a/k': 'v', 'a/big': 'x'.repeat(20_000), 'b/k': '\u0001'.repeat(3000), 'b/l': 'w' })) {
    const cut = at.indexOf('/');
    slow = withModuleValue(slow, at.slice(0, cut), at.slice(cut + 1), value) ?? slow;
  }
  assert.deepEqual(sanitizeModuleData({ 'a/k': 'v', 'a/big': 'x'.repeat(20_000), 'b/k': '\u0001'.repeat(3000), 'b/l': 'w' }), slow);
});

test('a backup adds to this computer\'s notes and never pushes one out', () => {
  let backup: Record<string, string> = {};
  for (const id of ['a', 'b']) for (let i = 0; i < 4; i++) backup = withModuleValue(backup, id, `k${i}`, 'x'.repeat(15_900)) ?? backup;
  const here = { 'girovo-contracts/open': '{"ended":true}', 'a/k0': 'mine' };
  const merged = mergedModuleData(here, backup)!;
  assert.equal(merged['girovo-contracts/open'], '{"ended":true}');
  assert.equal(merged['a/k0'], 'mine', 'and what both have is this computer\'s');
  assert.equal(merged['a/k1'], 'x'.repeat(15_900));
  assert.equal(mergedModuleData(undefined, undefined), undefined);
});
