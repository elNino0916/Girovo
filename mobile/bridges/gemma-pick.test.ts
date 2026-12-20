import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { NanoStatus } from '../native';
import { pick } from './gemma-pick.ts';

const base: GirovoGemmaState = {
  state: 'absent', received: 0, total: 2_588_147_712, partial: 0,
  unavailable: false, gpu: false, warm: false, starting: false, supported: true, backend: 'own',
};
const nano4: NanoStatus = { state: 'available', model: 'nano-v4-fast' };
const nano3: NanoStatus = { state: 'available', model: 'nano-v3' };
const none: NanoStatus = { state: 'unsupported', reason: 'unavailable' };

test('Gemini Nano 4 answers where the phone has it and nothing was downloaded', () => {
  const s = pick(nano4, base);
  assert.equal(s.backend, 'nano');
  assert.equal(s.state, 'ready');
  assert.equal(s.supported, true);
});

test('the own model wins once it is on the phone', () => {
  assert.equal(pick(nano4, { ...base, state: 'ready' }).backend, 'own');
});

test('an older Nano or none offers the own download', () => {
  for (const nano of [nano3, none, null]) {
    const s = pick(nano, base);
    assert.equal(s.backend, 'own');
    assert.equal(s.state, 'absent');
    assert.equal(s.supported, true);
  }
});

test('a phone that can run neither model has none', () => {
  assert.equal(pick(none, { ...base, supported: false }).supported, false);
});

test('while AICore fetches Nano the own download is offered: Nano may take hours, or come too old', () => {
  for (const coming of [{ state: 'downloading' }, { state: 'downloadable' }] as NanoStatus[]) {
    const s = pick(coming, base);
    assert.equal(s.backend, 'own');
    assert.equal(s.supported, true);
  }
});

test('a download under way or kept keeps its row once Nano 4 answers', () => {
  assert.equal(pick(nano4, { ...base, state: 'downloading', received: 5 }).state, 'downloading');
  assert.equal(pick(nano4, { ...base, partial: 5 }).backend, 'own');
});

test('an own model that is on the phone but this phone cannot run does not hide Nano', () => {
  assert.equal(pick(nano4, { ...base, state: 'ready', supported: false }).backend, 'nano');
});

test('an own model that would not start: Nano 4 stands in, and the own row (with Löschen) stays', () => {
  const broken = { ...base, state: 'ready' as const, unavailable: true };
  const s = pick(nano4, broken);
  assert.equal(s.backend, 'own');
  assert.equal(s.standIn, true);
  assert.equal(s.unavailable, true);
  for (const nano of [nano3, none, null]) assert.equal(pick(nano, broken).standIn, undefined);
});
