// Girovo's own script inside a module's page frame (docs/modules.md, "Pages").
//
// It is built into one script, module-page.js (scripts/build-kernel.mjs),
// and is the only script that ever runs in the frame. It draws what the
// window sends: a drawing already held to the list (page-clean.ts), built
// here with createElement and setAttribute and nothing else. No markup is
// parsed, so nothing a module wrote is ever read as HTML. What the user
// does goes back as an event that names the element's key.
//
// Two drawings are told apart element by element, by key and place, so the
// field in focus and what was typed stay where they are.

import { KIT_CSS } from './page-kit.ts';
import { KEY_REFS, PAGE_TAGS, type CleanElement, type CleanNode, type PageEventType } from './page-clean.ts';
import type { FromFrame, PageFont, PageLook, ToFrame } from './page-protocol.ts';

/** The tallest a frame says it is: a drawing has its limits, and so has what Girovo makes room for. */
const MAX_HEIGHT = 60_000;

const SVG_NS = 'http://www.w3.org/2000/svg';
type Drawn = Element & { girovoNode?: CleanElement; girovoHears?: Set<PageEventType>; /** The number of the newest event this field told the module of, until the module has answered it. */ girovoTold?: number; /** A drawing named a value for the field while it was ahead: the field takes it once the module has answered. */ girovoHeld?: boolean };

/** A field the user types into, as against one that is picked from. */
const typedInto = (el: Element) => el.tagName === 'INPUT' && !['checkbox', 'radio'].includes((el as HTMLInputElement).type);

/** An element's id in this frame, from the key the module gave it. */
const idOf = (key: string) => `k:${key}`;

function run(port: MessagePort): void {
  const post = (message: FromFrame) => port.postMessage(message);

  const kit = document.createElement('style');
  kit.textContent = KIT_CSS;
  const own = document.createElement('style');
  document.head.append(kit, own);
  const body = document.createElement('main');
  body.id = 'g-body';
  const foot = document.createElement('footer');
  foot.id = 'g-foot';
  foot.hidden = true;
  document.body.append(body, foot);

  /** The events told so far, and the newest of them the module has answered. */
  let events = 0;
  let answered = 0;

  const hear = (el: Drawn, type: PageEventType) => {
    el.girovoHears ??= new Set();
    if (el.girovoHears.has(type)) return;
    el.girovoHears.add(type);
    el.addEventListener(type, () => {
      const node = el.girovoNode;
      // The newest drawing decides whether the element still sends this.
      if (!node?.key || !node.on.includes(type)) return;
      const control = el as unknown as { value?: unknown; checked?: unknown };
      events += 1;
      // A field that is typed into is ahead of the module until the module has answered this (settle).
      if (typedInto(el)) el.girovoTold = events;
      post({
        t: 'event',
        n: events,
        // A press or a pick. Typing is none, and neither is leaving a field.
        press: type === 'click' || (type === 'change' && !typedInto(el)),
        key: node.key,
        type,
        value: typeof control.value === 'string' ? control.value.slice(0, 2000) : undefined,
        checked: typeof control.checked === 'boolean' ? control.checked : undefined,
      });
    });
  };

  /** The element's attributes, events and id as `next` says, given what `before` said. */
  const apply = (el: Drawn, before: CleanElement | undefined, next: CleanElement) => {
    for (const name of Object.keys(before?.attrs ?? {})) if (!(name in next.attrs)) el.removeAttribute(name);
    for (const [name, value] of Object.entries(next.attrs)) {
      const said = KEY_REFS.has(name) ? value.split(/\s+/).filter(Boolean).map(idOf).join(' ') : value;
      try {
        if (el.getAttribute(name) !== said) el.setAttribute(name, said);
      } catch {
        // A name the document does not take is left out; the rest of the page is drawn.
      }
    }
    if (next.key) {
      if (el.id !== idOf(next.key)) el.id = idOf(next.key);
    } else if (before?.key) el.removeAttribute('id');
    for (const type of next.on) hear(el, type);
    el.girovoNode = next;
  };

  /**
   * What a control holds, once its options are there. A field the user
   * types in is ahead of the module: while the module has not answered what
   * the field last told it, a drawing does not write over the field. Once
   * it has answered (`settled`), the field takes what a drawing said of it
   * in the meantime, so a module can correct or empty a field: it draws
   * before it answers the event. A module that answers without drawing
   * leaves the field as it was typed. A field in use that told nothing is
   * not written over by a drawing that only repeats itself.
   */
  const settle = (el: Drawn, before: CleanElement | undefined, next: CleanElement) => {
    const control = el as unknown as { value: string; checked: boolean };
    if (next.checked !== undefined && control.checked !== next.checked) control.checked = next.checked;
    if (next.value === undefined || control.value === next.value) return;
    if (typedInto(el)) {
      if ((el.girovoTold ?? 0) > answered) {
        el.girovoHeld = true;
        return;
      }
      if (before?.value === next.value && document.activeElement === el) return;
    }
    control.value = next.value;
  };

  /** The module has answered every event up to `n`: the fields it was told of take its word. */
  const settled = (n: number) => {
    if (n <= answered) return;
    answered = n;
    for (const el of document.querySelectorAll<HTMLInputElement>('input') as NodeListOf<HTMLInputElement & Drawn>) {
      if (el.girovoTold === undefined || el.girovoTold > answered) continue;
      el.girovoTold = undefined;
      const held = el.girovoHeld;
      el.girovoHeld = undefined;
      const said = el.girovoNode?.value;
      if (held && said !== undefined && el.value !== said) el.value = said;
    }
  };

  const make = (node: CleanNode, inSvg: boolean): Node => {
    if (typeof node === 'string') return document.createTextNode(node);
    // Held to the list once more, here where elements are made.
    if (!PAGE_TAGS.has(node.tag)) return document.createTextNode('');
    const svg = inSvg || node.tag === 'svg';
    const el: Drawn = svg ? document.createElementNS(SVG_NS, node.tag) : document.createElement(node.tag);
    apply(el, undefined, node);
    for (const child of node.children) el.append(make(child, svg));
    settle(el, undefined, node);
    return el;
  };

  const children = (parent: Element, next: readonly CleanNode[], inSvg: boolean) => {
    const keyed = new Map<string, Drawn>();
    for (const child of Array.from(parent.childNodes)) {
      const key = (child as Drawn).girovoNode?.key;
      if (key) keyed.set(key, child as Drawn);
    }
    // Where each key stands in the new drawing: an old element whose key comes later is kept for then.
    const comes = new Map<string, number>();
    next.forEach((node, i) => {
      if (typeof node !== 'string' && node.key) comes.set(node.key, i);
    });
    let cursor: ChildNode | null = parent.firstChild;
    for (let i = 0; i < next.length; i += 1) {
      const node = next[i];
      let match: ChildNode | null = null;
      if (typeof node !== 'string' && node.key) {
        const found = keyed.get(node.key);
        if (found && found.girovoNode?.tag === node.tag) {
          match = found;
          keyed.delete(node.key);
        }
      } else if (cursor) {
        const at = (cursor as Drawn).girovoNode;
        if (typeof node === 'string' ? cursor.nodeType === 3 : !!at && !at.key && at.tag === node.tag) match = cursor;
      }
      if (!match) {
        parent.insertBefore(make(node, inSvg), cursor);
        continue;
      }
      if (typeof node === 'string') {
        if (match.nodeValue !== node) match.nodeValue = node;
      } else {
        const el = match as Drawn;
        const before = el.girovoNode;
        const svg = inSvg || node.tag === 'svg';
        apply(el, before, node);
        children(el, node.children, svg);
        settle(el, before, node);
      }
      // What stands before the match and has no place later goes first: taking it away keeps
      // the match where it is, and with it the focus, which moving an element would drop.
      while (cursor && cursor !== match) {
        const key = (cursor as Drawn).girovoNode?.key;
        if (key && (comes.get(key) ?? -1) > i && keyed.get(key) === cursor) break;
        const gone: ChildNode = cursor;
        cursor = cursor.nextSibling;
        if (key && keyed.get(key) === gone) keyed.delete(key);
        gone.remove();
      }
      if (match === cursor) cursor = cursor.nextSibling;
      else {
        const move = (parent as Element & { moveBefore?: (node: Node, before: Node | null) => void }).moveBefore;
        // moveBefore, where the engine has it, keeps what the element holds: focus, a selection.
        try {
          if (move) move.call(parent, match, cursor);
          else parent.insertBefore(match, cursor);
        } catch {
          parent.insertBefore(match, cursor);
        }
      }
    }
    while (cursor) {
      const gone: ChildNode = cursor;
      cursor = cursor.nextSibling;
      gone.remove();
    }
  };

  /** In the shape "auto": how tall what is drawn is, told when it changed. What hangs out of the body (an open menu) counts. */
  let told = -1;
  const measure = () => {
    if (document.documentElement.dataset.shape !== 'auto') return;
    // Nothing drawn takes no room at all: the place is not there.
    const nothing = !body.firstChild && foot.hidden;
    const height = nothing ? 0 : Math.min(MAX_HEIGHT, Math.ceil(Math.max(document.body.offsetHeight, document.body.scrollHeight)));
    // On a dialog's sheet the frame may be shorter than that: the foot then says where the rest goes on under it.
    if (document.documentElement.dataset.ground) document.documentElement.toggleAttribute('data-scrolls', height > innerHeight + 1);
    if (height === told) return;
    told = height;
    post({ t: 'size', height });
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(measure).observe(document.body);
  addEventListener('resize', measure);

  const wear = (look: PageLook) => {
    const html = document.documentElement;
    html.lang = look.lang;
    html.dataset.theme = look.theme;
    html.dataset.veiled = look.veiled ? 'true' : 'false';
    for (const [name, value] of Object.entries(look.tokens)) {
      if (/^--[a-z0-9-]+$/.test(name) && typeof value === 'string') html.style.setProperty(name, value);
    }
  };

  const faces = (fonts: PageFont[]) => {
    for (const font of fonts) {
      try {
        const family = font.family === 'Girovo Symbols' ? 'Girovo Symbols' : 'Girovo UI';
        const face = new FontFace(family, font.bytes, { weight: font.weight || 'normal', style: font.style || 'normal', unicodeRange: font.range || 'U+0-10FFFF' });
        document.fonts.add(face);
        // A glyph is shown once its face can draw it (page-kit.ts).
        if (family === 'Girovo Symbols') void face.load().then(() => { document.documentElement.dataset.symbols = ''; }, () => {});
        // A face that came changes how tall the text is.
        void face.loaded.then(measure, () => {});
      } catch {
        // Without the face the page is set in the system's.
      }
    }
  };

  port.onmessage = (event: MessageEvent<ToFrame>) => {
    const message = event.data;
    if (!message || typeof message !== 'object') return;
    if (message.t === 'look') {
      wear(message.look);
      if (message.fonts) faces(message.fonts);
      measure();
    } else if (message.t === 'shape') {
      document.documentElement.dataset.shape = message.shape === 'auto' ? 'auto' : 'fill';
      if (message.ground === true) document.documentElement.dataset.ground = 'raised';
      if (typeof message.inset === 'number' && message.inset >= 0 && message.inset <= 64) {
        document.documentElement.style.setProperty('--g-inset', `${Math.round(message.inset)}px`);
      }
      told = -1;
      measure();
    } else if (message.t === 'settled') {
      if (typeof message.n === 'number') settled(message.n);
    } else if (message.t === 'draw') {
      try {
        if (own.textContent !== message.drawing.styles) own.textContent = message.drawing.styles;
        children(body, message.drawing.body, false);
        children(foot, message.drawing.foot, false);
        foot.hidden = message.drawing.foot.length === 0;
      } finally {
        measure();
        // The window sends the next drawing once this one is answered, whatever became of it.
        post({ t: 'drawn' });
      }
    }
  };

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
    // In a search field with something in it Escape empties the field; the layer stays.
    const at = event.target as HTMLInputElement | null;
    if (at?.tagName === 'INPUT' && at.type === 'search' && at.value) return;
    post({ t: 'key', key: 'Escape' });
  });
  post({ t: 'ready' });
}

// The window hands the port over once this script says it is there (page.ts).
addEventListener('message', function start(event: MessageEvent) {
  if (event.source !== parent || (event.data as { girovoPage?: string } | null)?.girovoPage !== 'port' || !event.ports[0]) return;
  removeEventListener('message', start);
  run(event.ports[0]);
});
parent.postMessage({ girovoPage: 'ready' }, '*');
