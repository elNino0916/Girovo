// What of a module's page description survives: the list, by example.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanDrawing, type CleanElement } from './page-clean.ts';

const first = (body: unknown[]) => cleanDrawing({ body }).body[0] as CleanElement;

test('elements, classes and texts on the list are drawn as they were described', () => {
  const clean = cleanDrawing({
    body: [{ tag: 'section', key: 'a', attrs: { class: 'g-section', 'aria-label': 'Konten', 'data-kind': 'x' }, children: ['Hallo', 7, { tag: 'strong', children: ['fett'] }] }],
    foot: [{ tag: 'button', key: 'save', on: ['click'], attrs: { class: 'g-button', disabled: true }, children: ['Speichern'] }],
    styles: '.own { color: red }',
  });
  assert.deepEqual(clean.body, [{
    tag: 'section', key: 'a', attrs: { class: 'g-section', 'aria-label': 'Konten', 'data-kind': 'x' }, on: [],
    children: ['Hallo', '7', { tag: 'strong', attrs: {}, on: [], children: ['fett'] }],
  }]);
  assert.deepEqual(clean.foot, [{ tag: 'button', key: 'save', attrs: { class: 'g-button', disabled: '', type: 'button' }, on: ['click'], children: ['Speichern'] }]);
  assert.equal(clean.styles, '.own { color: red }');
});

test('nothing that leads anywhere or runs is drawn', () => {
  // Elements that are not on the list go with what is in them.
  for (const tag of ['a', 'img', 'iframe', 'script', 'style', 'link', 'meta', 'form', 'object', 'embed', 'video', 'audio', 'base', 'canvas', 'textarea', 'foreignObject', 'use', 'image', 'animate']) {
    assert.deepEqual(cleanDrawing({ body: [{ tag, attrs: { href: 'https://example.org', src: 'https://example.org' }, children: ['x'] }] }).body, [], tag);
  }
  // Attributes that are not on the list are not set, whatever the element.
  const div = first([{
    tag: 'div',
    attrs: {
      href: 'https://example.org', src: 'x', style: 'background:url(https://example.org)', onclick: 'alert(1)', onload: 'x', id: 'own',
      srcdoc: '<script>', action: '/x', formaction: '/x', ping: 'x', background: 'x', class: 'fine', tabindex: '5',
    },
  }]);
  assert.deepEqual(div.attrs, { class: 'fine' });
  // A button never sends, whatever it says of itself; an input is one of the plain kinds.
  assert.equal(first([{ tag: 'button', attrs: { type: 'submit', formaction: 'https://example.org' } }]).attrs.type, 'button');
  assert.equal(first([{ tag: 'input', attrs: { type: 'file' } }]).attrs.type, 'text');
  assert.equal(first([{ tag: 'input', attrs: { type: 'image', src: 'https://example.org' } }]).attrs.src, undefined);
  assert.equal(first([{ tag: 'input', attrs: { type: 'checkbox' } }]).attrs.type, 'checkbox');
});

test('a shape names no other resource', () => {
  const svg = first([{
    tag: 'svg',
    attrs: { viewBox: '0 0 24 24', width: 24, onload: 'x', href: 'x' },
    children: [
      { tag: 'path', attrs: { d: 'M0 0L10 10z', fill: 'url(https://example.org/x.svg#a)', stroke: 'var(--accent)', transform: 'rotate(45 12 12)' } },
      { tag: 'rect', attrs: { fill: '#fff', transform: 'url(x)', x: 'javascript:1' } },
      { tag: 'div', children: ['no element of a page inside a drawing'] },
      { tag: 'use', attrs: { href: '#a' } },
      { tag: 'text', attrs: { x: 4, y: 12, 'text-anchor': 'middle' }, children: ['12'] },
    ],
  }]);
  assert.deepEqual(svg.attrs, { viewBox: '0 0 24 24', width: '24' });
  assert.deepEqual(svg.children.map((c) => (c as CleanElement).tag), ['path', 'rect', 'text']);
  assert.deepEqual((svg.children[0] as CleanElement).attrs, { d: 'M0 0L10 10z', stroke: 'var(--accent)', transform: 'rotate(45 12 12)' });
  assert.deepEqual((svg.children[1] as CleanElement).attrs, { fill: '#fff' });
  // A shape outside a drawing is no element of a page.
  assert.deepEqual(cleanDrawing({ body: [{ tag: 'path', attrs: { d: 'M0 0' } }] }).body, []);
});

test('what a control holds, the events it sends and the keys it is named by', () => {
  const box = first([{ tag: 'input', key: 'acc:1', on: ['change', 'change', 'keydown', 'click'], attrs: { type: 'checkbox', checked: true, value: 'on' } }]);
  assert.deepEqual([box.checked, box.value, box.on, box.attrs], [true, 'on', ['change', 'click'], { type: 'checkbox', autocomplete: 'off' }]);
  // No key, no events: there would be nothing to name the element by.
  assert.deepEqual(first([{ tag: 'button', on: ['click'] }]).on, []);
  assert.equal(first([{ tag: 'button', key: 'has space', on: ['click'] }]).key, undefined);
  const select = first([{ tag: 'select', key: 'year', on: ['change'], attrs: { value: '2025' }, children: [{ tag: 'option', attrs: { value: '2025', selected: true }, children: ['2025'] }] }]);
  assert.equal(select.value, '2025');
  assert.deepEqual((select.children[0] as CleanElement).attrs, { value: '2025', selected: '' });
  // What a control holds is a text or a number, never something that has to be turned into one.
  assert.equal(first([{ tag: 'input', attrs: { value: { toString: 'x' } } }]).value, '');
  // A field holds what an event can carry back: at most 2000 characters, fewer where the module says so.
  assert.deepEqual(
    [{ type: 'text' }, { type: 'text', maxlength: 12 }, { type: 'search', maxlength: 99999 }, {}].map((attrs) => first([{ tag: 'input', attrs }]).attrs.maxlength),
    ['2000', '12', '2000', '2000'],
  );
  // One element per key: a second one with the same key has none, and so sends nothing.
  const twins = cleanDrawing({ body: [{ tag: 'button', key: 'a', on: ['click'] }, { tag: 'div', children: [{ tag: 'button', key: 'a', on: ['click'] }] }] }).body as CleanElement[];
  assert.deepEqual([twins[0].key, (twins[1].children[0] as CleanElement).key, (twins[1].children[0] as CleanElement).on], ['a', undefined, []]);
  // A name is held to its form whatever the value is: a bare true is no way around it.
  assert.deepEqual(first([{ tag: 'div', attrs: { 'aria- x': true, 'aria-busy': true, 'aria-hidden': false, onclick: true, hidden: true, disabled: true } }]).attrs, { 'aria-busy': 'true', 'aria-hidden': 'false', hidden: '' });
  assert.deepEqual(first([{ tag: 'svg', attrs: { hidden: true, disabled: true } }]).attrs, {});
  // Keys named by a label and by aria stay as written: the frame turns them into its ids.
  assert.deepEqual(first([{ tag: 'label', attrs: { for: 'acc:1', 'aria-describedby': 'acc:1:d' } }]).attrs, { for: 'acc:1', 'aria-describedby': 'acc:1:d' });
});

const NONE = { body: [], foot: [], styles: '', over: false };
const OVER = { body: [], foot: [], styles: '', over: true };

test('a drawing that is none is an empty page, never a throw', () => {
  for (const drawing of [null, 7, 'x', [], { body: 'x' }, { body: [null, undefined, {}, { tag: 7 }, []] }, { body: [{ tag: 'div', attrs: new Uint8Array(8) }] }]) {
    const clean = cleanDrawing(drawing);
    assert.deepEqual({ ...clean, body: [] }, NONE);
  }
  assert.equal((cleanDrawing({ body: ['x'.repeat(50_000)] }).body[0] as string).length, 20_000);
});

test('a drawing larger than a page may be is not drawn at all', () => {
  let deep: unknown = 'end';
  for (let i = 0; i < 200; i += 1) deep = { tag: 'div', children: [deep] };
  assert.deepEqual(cleanDrawing({ body: [deep] }), OVER);
  // Forty levels of elements, not one more.
  const levels = (n: number) => {
    let at: unknown = { tag: 'div' };
    for (let i = 1; i < n; i += 1) at = { tag: 'div', children: [at] };
    return cleanDrawing({ body: [at] }).over;
  };
  assert.deepEqual([levels(40), levels(41)], [false, true]);
  // The innermost of forty may hold a text, or name an empty list of children.
  const inner = (last: unknown) => {
    let at: unknown = last;
    for (let i = 1; i < 40; i += 1) at = { tag: 'div', children: [at] };
    return cleanDrawing({ body: [at] }).over;
  };
  assert.deepEqual([inner({ tag: 'div', children: [] }), inner({ tag: 'div', children: ['text'] }), inner({ tag: 'div', children: [{ tag: 'span' }] })], [false, false, true]);
  // A number counts as the characters it is written with.
  const digits = { tag: 'svg', children: new Array(400).fill({ tag: 'path', attrs: Object.fromEntries(['x', 'y', 'r', 'cx', 'cy', 'rx', 'ry', 'x1', 'y1', 'x2', 'y2', 'width', 'height', 'opacity'].map((name) => [name, 1.2345678901234567e-300])) }) };
  assert.deepEqual(cleanDrawing({ body: new Array(40).fill(digits) }), OVER);
  assert.deepEqual(cleanDrawing({ body: Array.from({ length: 30_000 }, () => 'x') }), OVER);
  assert.deepEqual(cleanDrawing({ body: ['fine'], styles: 'x'.repeat(200_001) }), OVER);
  // The characters kept, all in all.
  assert.deepEqual(cleanDrawing({ body: Array.from({ length: 200 }, () => 'x'.repeat(20_000)) }), OVER);
  assert.equal(cleanDrawing({ body: Array.from({ length: 50 }, () => 'x'.repeat(20_000)) }).over, false);
});

test('what is thrown away counts too: a small message cannot make for long work', () => {
  const timed = (drawing: unknown) => {
    const from = performance.now();
    const clean = cleanDrawing(drawing);
    return { clean, ms: performance.now() - from };
  };
  // One object can stand in a message many times.
  const attrs: Record<string, number> = {};
  for (let i = 0; i < 10_000; i += 1) attrs[`x${i}`] = 1;
  const junkAttrs = timed({ body: new Array(20_000).fill({ tag: 'div', attrs }) });
  const junkChildren = timed({ body: new Array(20_000).fill({ tag: 'div', children: new Array(10_000).fill(null) }) });
  const junkEvents = timed({ body: Array.from({ length: 20_000 }, (_, i) => ({ tag: 'div', key: `k${i}`, on: new Array(10_000).fill('nope') })) });
  for (const [name, run] of Object.entries({ junkAttrs, junkChildren, junkEvents })) {
    assert.deepEqual(run.clean, OVER, name);
    assert.ok(run.ms < 500, `${name}: ${run.ms} ms`);
  }
  // A transform of many functions with something wrong at its end: said to be none at once.
  const transform = timed({ body: [{ tag: 'svg', children: [{ tag: 'g', attrs: { transform: `${'scale() '.repeat(240)}x` } }] }] });
  assert.deepEqual(((transform.clean.body[0] as CleanElement).children[0] as CleanElement).attrs, {});
  assert.ok(transform.ms < 200, `${transform.ms} ms`);
  const fine = first([{ tag: 'svg', children: [{ tag: 'g', attrs: { transform: ' translate(4, 2)  rotate(45 12 12) scale(1.5)' } }] }]);
  assert.deepEqual((fine.children[0] as CleanElement).attrs, { transform: ' translate(4, 2)  rotate(45 12 12) scale(1.5)' });
  // A value that is looked at and then left out counts like one that is kept.
  const long = `${'scale(1) '.repeat(220)}x`;
  const shapes = { tag: 'svg', children: new Array(200).fill({ tag: 'path', attrs: Object.fromEntries(['d', 'fill', 'stroke', 'transform', 'points', 'x', 'y', 'r'].map((name) => [name, long])) }) };
  const junkValues = timed({ body: new Array(30).fill(shapes) });
  assert.deepEqual(junkValues.clean, OVER);
  assert.ok(junkValues.ms < 300, `${junkValues.ms} ms`);
  // A page of the usual size is nowhere near the limits.
  const rows = Array.from({ length: 2_000 }, (_, i) => ({ tag: 'li', key: `r${i}`, attrs: { class: 'g-row' }, children: [{ tag: 'span', children: [`Zeile ${i}`] }, { tag: 'span', attrs: { class: 'g-money' }, children: ['12,00 €'] }] }));
  assert.equal(cleanDrawing({ body: [{ tag: 'ul', children: rows }] }).over, false);
});
