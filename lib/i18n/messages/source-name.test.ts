import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renamed } from './source-name.ts';
import { MESSAGES } from './index.ts';

const NAME = 'Eigener Build';

test('a source build speaks of itself by its own name', () => {
  const m = renamed({ a: 'Girovo läuft weiter', b: { c: ['In Girovo ', { x: 1 }, ' öffnen'] }, url: 'https://girovo.de/' }, NAME);
  assert.deepEqual(m, { a: 'Eigener Build läuft weiter', b: { c: ['In Eigener Build ', { x: 1 }, ' öffnen'] }, url: 'https://girovo.de/' });
});

test('a value from the bank keeps its name', () => {
  const m = renamed({ sent: (to: string, n: number) => `Girovo hat ${n} € an ${to} geschickt` }, NAME);
  assert.equal(m.sent('Girovo GmbH', 5), 'Eigener Build hat 5 € an Girovo GmbH geschickt');
});

test('no plain text of either language calls a source build Girovo', () => {
  const left: string[] = [];
  const walk = (v: unknown, at: string) => {
    if (typeof v === 'string') { if (v.includes('Girovo')) left.push(at); }
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${at}.${k}`);
  };
  walk(renamed(MESSAGES, NAME), '');
  assert.deepEqual(left, []);
});
