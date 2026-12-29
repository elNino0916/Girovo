// The iPhone draws iOS's own symbols for the page's icons
// (ios/App/Girovo/Symbols.swift): an icon added to components/icons.tsx needs
// its symbol there, or it would be the one Material glyph among them.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (file: string) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');

test('every icon has its iOS symbol', () => {
  const icons = read('components/icons.tsx');
  const used = new Set<string>();
  for (const [, name] of icons.matchAll(/\bms="([a-z0-9_]+)"/g)) used.add(name);
  // <Icon ms={a ? 'x' : 'y'}>, and the tables such a name is looked up in.
  for (const [, expression] of icons.matchAll(/\bms=\{([^}]+)\}/g)) {
    for (const [, name] of expression.matchAll(/'([a-z0-9_]+)'/g)) used.add(name);
  }
  for (const [, table] of icons.matchAll(/\b[A-Z_]*MS\b[^=\n]*= \{([^}]+)\}/g)) {
    for (const [, name] of table.matchAll(/: '([a-z0-9_]+)'/g)) used.add(name);
  }
  assert.ok(used.size > 80, `only ${used.size} icons found`);

  const symbols = new Set([...read('ios/App/Girovo/Symbols.swift').matchAll(/^ {8}"([a-z0-9_]+)": "/gm)].map(([, name]) => name));
  assert.deepEqual([...used].filter((name) => !symbols.has(name)).sort(), []);
});
