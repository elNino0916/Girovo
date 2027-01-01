import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { springCurve, springPoints } from './spring.ts';

test('a spring starts at 0, swings past 1 and rests there', () => {
  for (const damping of [0.42, 0.5, 0.72]) {
    const p = springPoints(damping);
    assert.equal(p[0], 0);
    assert.equal(p.at(-1), 1);
    assert.ok(Math.max(...p) > 1, `${damping} swings`);
    assert.ok(Math.abs(p.at(-2)! - 1) < 0.02, `${damping} is at rest`);
  }
  assert.ok(Math.max(...springPoints(0.42)) > Math.max(...springPoints(0.72)));
});

test('the style sheet has the same curves', () => {
  const css = fs.readFileSync(new URL('../app/ios-controls.css', import.meta.url), 'utf8');
  assert.ok(css.includes(`--spring: ${springCurve(0.42)};`));
  assert.ok(css.includes(`--spring-soft: ${springCurve(0.72)};`));
});
