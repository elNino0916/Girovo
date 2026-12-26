import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { COLOR_MAJOR, DEFAULT_COLOR, MAJOR_COLORS, THEME_COLORS, colorPrefOf, prefFor, swatchOf } from './theme-color.ts';

const css = fs.readFileSync(new URL('../app/colors.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n');

/** The roles of one block of app/colors.css. */
function roles(selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at > 0, selector);
  return Object.fromEntries([...css.slice(at, css.indexOf('}', at)).matchAll(/--([a-z-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
}

function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

test('every major version up to this one has a colour, and the source knows which one it is', () => {
  const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(COLOR_MAJOR, Number(version.split('.')[0]), 'a new major version: its colour in MAJOR_COLORS, then COLOR_MAJOR');
  assert.equal(DEFAULT_COLOR, MAJOR_COLORS[COLOR_MAJOR]);
  assert.ok(THEME_COLORS.includes(DEFAULT_COLOR));
});

test('the default is stored as auto, so it moves on with the next major version', () => {
  assert.equal(prefFor(DEFAULT_COLOR, false), 'auto');
  assert.equal(prefFor('blue', false), 'blue');
  assert.equal(swatchOf('auto', false), DEFAULT_COLOR);
  assert.equal(swatchOf('blue', false), 'blue');
});

test("with the wallpaper's colours auto means those, and the version's colour can be picked", () => {
  assert.equal(prefFor(DEFAULT_COLOR, true), DEFAULT_COLOR);
  assert.equal(swatchOf('auto', true), null);
  assert.equal(swatchOf(DEFAULT_COLOR, true), DEFAULT_COLOR);
});

test('anything unknown in the store is the default', () => {
  for (const v of [null, undefined, '', 'auto', 'red', 'toString', 1]) assert.equal(colorPrefOf(v), 'auto');
});

test('app/colors.css has every colour, and the default is the version\'s', () => {
  assert.deepEqual(
    Object.entries(roles(`:root:where([data-look='material'])[data-color='${DEFAULT_COLOR}']`)),
    Object.entries(roles(":where(:root[data-look='material'])")).filter(([k]) => k.startsWith('md-')),
  );
});

test('every colour reads as well as the version\'s own, by day and by night', () => {
  const PAIRS: [string, string, number][] = [
    ['md-on-primary', 'md-primary', 4.5], ['md-on-primary-container', 'md-primary-container', 4.5],
    ['md-on-secondary-container', 'md-secondary-container', 4.5], ['md-on-tertiary-container', 'md-tertiary-container', 4.5],
    ['md-on-surface', 'md-surface', 4.5], ['md-on-surface-variant', 'md-surface-container-highest', 4.5],
    ['md-primary', 'md-surface', 4.5], ['md-primary', 'md-surface-container-highest', 4.5], ['md-primary', 'md-primary-container', 4.4],
    ['md-outline', 'md-surface', 3], ['md-inverse-on-surface', 'md-inverse-surface', 4.5], ['md-inverse-primary', 'md-inverse-surface', 4.5],
  ];
  for (const id of THEME_COLORS) {
    for (const dark of ['', "[data-theme='dark']"]) {
      const r = roles(`:root:where([data-look='material'])[data-color='${id}']${dark}`);
      for (const [a, b, least] of PAIRS) {
        const c = contrast(r[a], r[b]);
        assert.ok(c >= least, `${id}${dark}: ${a} on ${b} is ${c.toFixed(2)}`);
      }
    }
  }
});
