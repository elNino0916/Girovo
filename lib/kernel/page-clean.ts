// What of a module's page description is drawn (docs/modules.md, "Pages").
//
// A module describes its page as data: elements, classes, texts, and its
// own style sheet. This file holds that description to a fixed list before
// anything is drawn. What is not on the list is left out, silently: an
// element that is not known is dropped with what is in it, an attribute that
// is not known is not set. A description that is larger than a page may be
// is not drawn at all (`over`), and the module is told.
//
// The list has nothing in it that leads anywhere. No link, no image or
// frame with an address, no form that sends, no script, no style attribute,
// no event attribute. A module's page can therefore show what the module
// was handed and nothing can carry it out of the window. The frame the page
// is drawn into (page.ts) says the same once more with its policy.
//
// Pure: no document here. Girovo's window cleans a drawing before it sends
// it into the frame, and the frame's own script (page-draw.ts) builds
// elements from the cleaned form alone.

/** An element as it is drawn. */
export type CleanElement = {
  tag: string;
  /** Tells it from its siblings across two drawings, and is what its events name. */
  key?: string;
  attrs: Record<string, string>;
  /** What a control holds: set on the element itself, not as an attribute. */
  value?: string;
  checked?: boolean;
  on: PageEventType[];
  children: CleanNode[];
};
export type CleanNode = string | CleanElement;
export type CleanDrawing = {
  body: CleanNode[];
  foot: CleanNode[];
  styles: string;
  /** The description was larger than a page may be: nothing of it is to be drawn. */
  over: boolean;
};
export type PageEventType = 'click' | 'change' | 'input';

const HTML_TAGS = [
  'div', 'span', 'p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'section', 'header', 'footer', 'label', 'button', 'input',
  'select', 'option', 'strong', 'em', 'small', 'hr', 'br', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
  'dl', 'dt', 'dd', 'fieldset', 'legend',
] as const;
const SVG_TAG_LIST = ['svg', 'g', 'path', 'circle', 'ellipse', 'rect', 'line', 'polyline', 'polygon', 'text', 'tspan', 'title'] as const;

export const PAGE_TAGS: ReadonlySet<string> = new Set<string>([...HTML_TAGS, ...SVG_TAG_LIST]);
/** The elements of a drawing inside an `svg`. */
export const SVG_TAGS: ReadonlySet<string> = new Set<string>(SVG_TAG_LIST);

/** Attributes whose value names other elements by their keys; the frame turns the keys into its own ids. */
export const KEY_REFS: ReadonlySet<string> = new Set([
  'for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-activedescendant', 'aria-owns', 'aria-errormessage', 'aria-details', 'aria-flowto',
]);

const EVENTS: ReadonlySet<string> = new Set(['click', 'change', 'input']);
const KEY = /^[A-Za-z0-9_.:-]{1,120}$/;
const INPUT_TYPES: ReadonlySet<string> = new Set(['checkbox', 'radio', 'text', 'search', 'number', 'date']);

const GLOBAL: ReadonlySet<string> = new Set(['class', 'role', 'title', 'hidden', 'lang', 'dir', 'tabindex']);
const PER_TAG: Readonly<Record<string, ReadonlySet<string>>> = {
  label: new Set(['for']),
  button: new Set(['disabled']),
  input: new Set(['type', 'disabled', 'placeholder', 'name', 'min', 'max', 'step', 'maxlength', 'inputmode']),
  select: new Set(['disabled', 'name']),
  option: new Set(['value', 'disabled']),
  th: new Set(['colspan', 'rowspan', 'scope']),
  td: new Set(['colspan', 'rowspan']),
  ol: new Set(['start']),
};
/** What a drawing may say about a shape. Numbers, a colour, a path: nothing that names another resource. */
const SVG_ATTRS: ReadonlySet<string> = new Set([
  'viewBox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray',
  'd', 'cx', 'cy', 'r', 'rx', 'ry', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'points', 'transform', 'fill-rule', 'clip-rule',
  'opacity', 'fill-opacity', 'stroke-opacity', 'text-anchor', 'dominant-baseline', 'font-size', 'font-weight', 'preserveAspectRatio',
]);
/** Bare words that stand without a value. */
const FLAGS: ReadonlySet<string> = new Set(['hidden', 'disabled']);

const MAX_NODES = 20_000;
const MAX_DEPTH = 40;
const MAX_TEXT = 20_000;
const MAX_ATTR = 2_000;
/** Attributes one element may name, known or not. */
const MAX_ATTRS = 40;
/**
 * How much of a description is looked at, whatever comes of it: every entry
 * of a list, every attribute named. One object can stand in a description
 * many times, so what is thrown away counts as much as what is kept.
 */
const MAX_WORK = 200_000;
/** The characters of all texts and attribute values kept. */
const MAX_CHARS = 2_000_000;
/** A module's own style sheet, at most this long. */
export const MAX_STYLES = 200_000;

/** An object as a message carries it: nothing with a class of its own (a typed array has thousands of "keys"). */
const plain = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** A shape's attribute value: letters, numbers and the signs a path or a colour needs. No bracket but a transform's. */
function svgValue(name: string, value: string): string | null {
  if (value.length > MAX_ATTR) return null;
  // One place for the blanks between two functions: a pattern that lets either side take them never ends on a long value.
  if (name === 'transform') return /^\s*(?:(?:translate|rotate|scale|matrix|skewX|skewY)\([-+0-9.eE,\s]*\)\s*)+$/.test(value) ? value : null;
  // "url(…)" would name a resource, "var(…)" is the page's own colour.
  if (name === 'fill' || name === 'stroke') return /^(?:[#a-zA-Z0-9.,%\s-]+|var\(--[a-z0-9-]+\)|currentColor)$/.test(value) ? value : null;
  return /^[-+#a-zA-Z0-9.,%\s]*$/.test(value) ? value : null;
}

function attrOf(tag: string, inSvg: boolean, name: string, raw: unknown): string | null {
  const named = /^aria-[a-z]{2,20}$/.test(name) || /^data-[a-z][a-z0-9-]{0,40}$/.test(name);
  if (typeof raw === 'boolean') {
    if (named) return raw ? 'true' : 'false';
    return raw && FLAGS.has(name) && !inSvg && (GLOBAL.has(name) || !!PER_TAG[tag]?.has(name)) ? '' : null;
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') return null;
  const value = String(raw);
  if (value.length > MAX_ATTR) return null;
  if (named) return value;
  if (inSvg) return (SVG_ATTRS.has(name) || name === 'class' || name === 'role') ? (SVG_ATTRS.has(name) ? svgValue(name, value) : value) : null;
  if (name === 'tabindex') return value === '0' || value === '-1' ? value : null;
  if (name === 'type') return tag === 'input' && INPUT_TYPES.has(value) ? value : null;
  if (GLOBAL.has(name) || PER_TAG[tag]?.has(name)) return FLAGS.has(name) ? '' : value;
  return null;
}

/**
 * A drawing as a module sent it, held to the list. Never throws: what does
 * not fit is left out, and a drawing that is no drawing at all is an empty
 * page. One that is larger than a page may be comes back empty and `over`.
 */
export function cleanDrawing(drawing: unknown): CleanDrawing {
  let nodes = MAX_NODES;
  let work = MAX_WORK;
  let chars = MAX_CHARS;
  let over = false;
  // A key is an element's id and what its events name: one element per key.
  const keys = new Set<string>();
  /** Counts what is about to be looked at; false once the description is too large. */
  const spend = (amount: number): boolean => {
    work -= amount;
    if (work < 0) over = true;
    return !over;
  };
  const keep = (text: string): string => {
    chars -= text.length;
    if (chars < 0) over = true;
    return text;
  };
  const list = (given: unknown, depth: number, inSvg: boolean): CleanNode[] => {
    if (!Array.isArray(given) || over) return [];
    if (!spend(given.length)) {
      over = true;
      return [];
    }
    const out: CleanNode[] = [];
    for (const node of given) {
      const clean = one(node, depth, inSvg);
      if (over) return [];
      if (clean != null) out.push(clean);
    }
    return out;
  };
  const one = (node: unknown, depth: number, inSvg: boolean): CleanNode | null => {
    if (typeof node === 'string' || typeof node === 'number') {
      nodes -= 1;
      if (nodes < 0) over = true;
      return keep(String(node).slice(0, MAX_TEXT));
    }
    if (!plain(node) || typeof node.tag !== 'string') return null;
    // Forty levels of elements. A text in the innermost is no level of its own.
    if (depth >= MAX_DEPTH) {
      over = true;
      return null;
    }
    const tag = node.tag;
    // A shape only inside a drawing, and nothing but shapes there.
    const svg = inSvg || tag === 'svg';
    if (!PAGE_TAGS.has(tag) || (inSvg ? !SVG_TAGS.has(tag) : SVG_TAGS.has(tag) && tag !== 'svg')) return null;
    nodes -= 1;
    if (nodes < 0) over = true;
    const element: CleanElement = { tag, attrs: {}, on: [], children: [] };
    if (typeof node.key === 'string' && KEY.test(node.key) && !keys.has(node.key)) {
      element.key = node.key;
      keys.add(node.key);
    }
    if (plain(node.attrs)) {
      let named = 0;
      for (const name in node.attrs) {
        if (!Object.prototype.hasOwnProperty.call(node.attrs, name)) continue;
        named += 1;
        if (named > MAX_ATTRS || !spend(1)) {
          over = true;
          return null;
        }
        const raw = node.attrs[name];
        // Every value counts, kept or not: looking at a long one that is then left out is work too.
        if (typeof raw === 'string' || typeof raw === 'number') keep(String(raw));
        if (over) return null;
        const text = typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';
        // What a control holds is the element's own, not markup.
        if (!svg && tag === 'input' && name === 'checked') element.checked = raw === true || raw === 'true' || raw === '';
        else if (!svg && (tag === 'input' || tag === 'select') && name === 'value') element.value = text.slice(0, MAX_ATTR);
        else if (!svg && tag === 'option' && name === 'selected') {
          if (raw === true || raw === '') element.attrs.selected = '';
        } else {
          const value = attrOf(tag, svg, name, raw);
          if (value != null) element.attrs[name] = value;
        }
      }
    }
    // A button never sends anything, and an input with no kind named is a line of text.
    if (!svg && tag === 'button') element.attrs.type = 'button';
    if (!svg && tag === 'input') {
      if (!element.attrs.type) element.attrs.type = 'text';
      // Nothing the browser remembers from elsewhere is offered in a module's field.
      element.attrs.autocomplete = 'off';
      // A field holds what an event can carry back and a drawing can say again.
      if (element.attrs.type !== 'checkbox' && element.attrs.type !== 'radio') {
        const max = Number(element.attrs.maxlength);
        element.attrs.maxlength = String(Number.isInteger(max) && max > 0 && max <= MAX_ATTR ? max : MAX_ATTR);
      }
    }
    // Events are named by key: an element without one sends none.
    if (element.key && Array.isArray(node.on) && spend(node.on.length)) {
      for (const type of node.on) if (typeof type === 'string' && EVENTS.has(type) && !element.on.includes(type as PageEventType)) element.on.push(type as PageEventType);
    }
    if (tag !== 'input' && tag !== 'hr' && tag !== 'br') element.children = list(node.children, depth + 1, svg);
    return element;
  };
  const given = plain(drawing) ? drawing : {};
  const styles = typeof given.styles === 'string' ? given.styles : '';
  if (styles.length > MAX_STYLES) over = true;
  const body = list(given.body, 0, false);
  const foot = list(given.foot, 0, false);
  return over ? { body: [], foot: [], styles: '', over: true } : { body, foot, styles, over: false };
}
