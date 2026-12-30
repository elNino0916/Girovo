// The frame a module's page is drawn into (docs/modules.md, "Pages").
//
// The module's script is not in it. It runs in its worker behind the wall
// (frame.ts) and only describes its page; the one script in this frame is
// Girovo's own (page-draw.ts, built to module-page.js), which draws the
// description from a fixed list of elements.
//
// The frame is sealed the way a module's worker is:
//
//   sandbox="allow-scripts"   an origin that is no origin: nothing of
//                             Girovo's is in its reach
//   a content security policy that lets one script run, the one carrying
//                             this frame's own random mark, and names no
//                             address: no request, no image, no font, no
//                             style sheet from anywhere. A module's own
//                             style sheet is text put into the frame and
//                             can load nothing either.
//
// With no link, form or script among what is drawn, nothing a module was
// handed can leave through its page.

import { cleanDrawing, type CleanDrawing, type PageEventType } from './page-clean.ts';
import type { FromFrame, PageFont, PageLook, PageShape, ToFrame } from './page-protocol.ts';

/** Girovo's drawing script for the frame, beside the page (scripts/build-kernel.mjs). */
export const PAGE_SCRIPT_URL = '/module-page.js';

/** What the frame may do: run the script that carries `mark`, take styles as text, and show bytes it was handed. */
export const pagePolicy = (mark: string): string => [
  "default-src 'none'",
  `script-src 'nonce-${mark}'`,
  "style-src 'unsafe-inline'",
  'img-src data:',
  'font-src data: blob:',
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

/** The frame's whole document: its policy and Girovo's drawing script. */
export function pageDocument(script: string, mark: string): string {
  // The script is text inside a script element: its end tag must not be in it.
  if (/<\/script/i.test(script)) throw new Error('the drawing script cannot be put into a document');
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${pagePolicy(mark)}"><title></title></head><body><script nonce="${mark}">${script}</script></body></html>`;
}

const scripts = new Map<string, Promise<string>>();
function scriptText(url: string): Promise<string> {
  let text = scripts.get(url);
  if (!text) {
    text = fetch(url).then((answer) => {
      if (!answer.ok) throw new Error(`the drawing script is not there (${answer.status})`);
      return answer.text();
    });
    text.catch(() => scripts.delete(url));
    scripts.set(url, text);
  }
  return text;
}

/** How long the frame has to say that a drawing is on the page before the next one goes anyway. */
const DRAWN_MS = 5000;
/** How long the frame has to come up. */
const READY_MS = 15_000;

function mark(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export type PageHandlers = {
  /**
   * What the user did on the page. `n` numbers it: once the module has
   * answered, `settled(n)` tells the frame. `press`: a press or a pick, as
   * against typing.
   */
  event(event: { key: string; type: PageEventType; value?: string; checked?: boolean }, n: number, press: boolean): void;
  /** Escape was pressed inside the page. */
  escape(): void;
  /** A drawing is on the page. */
  drawn?(): void;
  /** How tall what is drawn is (shape "auto"). */
  size?(height: number): void;
  /** The frame could not be put up. */
  failed(message: string): void;
};

/** A module's page: the frame, and what goes in and comes out of it. */
export class PageFrame {
  readonly element: HTMLIFrameElement;
  private readonly port: MessagePort;
  private readonly heard: (event: MessageEvent) => void;
  private up = false;
  private gone = false;
  private queue: ToFrame[] = [];
  /**
   * The newest drawing the frame has not been sent yet, as the module sent
   * it: one at a time goes in, and an older one that waited is passed over
   * unread. It is held to the list only when its turn comes, so a module
   * that draws faster than the frame does costs one check per drawing shown.
   */
  private next: { raw: unknown; done(took: boolean): void } | null = null;
  private drawing = false;
  private watch: ReturnType<typeof setTimeout> | null = null;
  /** Every event up to this one is answered; the frame is told of it once no drawing waits. */
  private answered = 0;
  /** Events answered ahead of an earlier one that is not: the module works on several at a time. */
  private ahead = new Set<number>();

  constructor(title: string, handlers: PageHandlers, options: { shape?: PageShape; inset?: number; ground?: boolean; scriptUrl?: string } = {}) {
    const scriptUrl = options.scriptUrl ?? PAGE_SCRIPT_URL;
    if (options.shape === 'auto') this.queue.push({ t: 'shape', shape: 'auto', ...(options.inset != null ? { inset: options.inset } : {}), ...(options.ground ? { ground: true } : {}) });
    const channel = new MessageChannel();
    this.port = channel.port1;
    this.port.onmessage = (event: MessageEvent<FromFrame>) => {
      const said = event.data;
      if (this.gone || !said || typeof said !== 'object') return;
      if (said.t === 'ready') {
        if (this.up) return;
        this.up = true;
        for (const message of this.queue.splice(0)) this.port.postMessage(message);
        this.pass();
      } else if (said.t === 'drawn') {
        this.free();
        handlers.drawn?.();
      }
      else if (said.t === 'key') handlers.escape();
      else if (said.t === 'size') {
        if (typeof said.height === 'number' && said.height >= 0 && said.height <= 60_000) handlers.size?.(Math.ceil(said.height));
      }
      else if (said.t === 'event' && typeof said.key === 'string' && (said.type === 'click' || said.type === 'change' || said.type === 'input')) {
        handlers.event(
          {
            key: said.key,
            type: said.type,
            value: typeof said.value === 'string' ? said.value : undefined,
            checked: typeof said.checked === 'boolean' ? said.checked : undefined,
          },
          typeof said.n === 'number' ? said.n : 0,
          said.press === true,
        );
      } else if (said.t === 'event' && typeof (said as { n?: unknown }).n === 'number') {
        // Not an event Girovo hands on: nobody will answer it.
        this.settled((said as { n: number }).n);
      }
    };
    const frame = document.createElement('iframe');
    this.element = frame;
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.title = title;
    let handed = false;
    this.heard = (event) => {
      // The frame has no origin to tell it by: only its own window is taken for it.
      if (!event.source || event.source !== frame.contentWindow || this.gone || handed) return;
      if ((event.data as { girovoPage?: string } | null)?.girovoPage !== 'ready') return;
      handed = true;
      frame.contentWindow?.postMessage({ girovoPage: 'port' }, '*', [channel.port2]);
    };
    window.addEventListener('message', this.heard);
    scriptText(scriptUrl).then(
      (script) => {
        if (this.gone) return;
        try {
          frame.srcdoc = pageDocument(script, mark());
        } catch (err) {
          this.fail(handlers, err instanceof Error ? err.message : 'the page could not be put up');
        }
      },
      (err) => !this.gone && this.fail(handlers, err instanceof Error ? err.message : 'the drawing script could not be read'),
    );
    // A frame that never comes up is a page that could not be put up.
    this.late = setTimeout(() => !this.up && !this.gone && this.fail(handlers, 'the page did not come up'), READY_MS);
  }

  private late: ReturnType<typeof setTimeout> | null = null;
  private failed = false;
  /** The page cannot be drawn: whoever waits for a drawing is answered, and later drawings are at once. */
  private fail(handlers: PageHandlers, message: string): void {
    if (this.failed) return;
    this.failed = true;
    this.next?.done(true);
    this.next = null;
    handlers.failed(message);
  }

  private send(message: ToFrame, transfer: Transferable[] = []): void {
    if (this.gone) return;
    if (this.up) this.port.postMessage(message, transfer);
    else this.queue.push(message);
  }

  /** How Girovo looks right now; `fonts` once, with the first look. */
  look(look: PageLook, fonts?: PageFont[]): void {
    this.send({ t: 'look', look, fonts });
  }

  /**
   * Draws what a module described, held to the list first. Answers once the
   * drawing has had its turn: false for a description larger than a page may
   * be (nothing of it is drawn, and what was on the page stays), true for
   * one that was sent to the frame or that a newer one overtook.
   */
  draw(drawing: unknown): Promise<boolean> {
    if (this.gone || this.failed) return Promise.resolve(true);
    return new Promise((done) => {
      this.next?.done(true);
      this.next = { raw: drawing, done };
      this.pass();
    });
  }

  /** The module has answered the event with this number (PageHandlers.event). */
  settled(n: number): void {
    if (this.gone || n <= this.answered) return;
    // In the order the events were told: a later answer says nothing of an earlier event's field.
    this.ahead.add(n);
    const was = this.answered;
    while (this.ahead.delete(this.answered + 1)) this.answered += 1;
    // Far more answered ahead than a page has open at a time: the one in between is not coming.
    if (this.ahead.size > 64) {
      this.answered = Math.max(...this.ahead);
      this.ahead.clear();
    }
    if (this.answered === was) return;
    // A drawing that still waits is the module's answer too: the frame hears of the event after it.
    if (!this.next) this.tell();
  }

  private told = 0;
  private tell(): void {
    if (this.gone || !this.up || this.answered <= this.told) return;
    this.told = this.answered;
    this.port.postMessage({ t: 'settled', n: this.answered } satisfies ToFrame);
  }

  /** The frame has drawn, or did not say so in time: the next drawing may go. */
  private free(): void {
    if (this.watch) clearTimeout(this.watch);
    this.watch = null;
    this.drawing = false;
    this.pass();
  }

  /** Sends the newest drawing once the frame is up and has answered the one before. */
  private pass(): void {
    if (this.gone || !this.up || this.drawing) return;
    while (this.next) {
      const { raw, done } = this.next;
      this.next = null;
      const drawing = cleanDrawing(raw);
      if (drawing.over) {
        done(false);
        continue;
      }
      this.drawing = true;
      // A frame that does not answer does not hold every later drawing back.
      this.watch = setTimeout(() => this.free(), DRAWN_MS);
      this.port.postMessage({ t: 'draw', drawing } satisfies ToFrame);
      done(true);
      break;
    }
    this.tell();
  }

  remove(): void {
    this.gone = true;
    if (this.watch) clearTimeout(this.watch);
    if (this.late) clearTimeout(this.late);
    this.next?.done(true);
    this.next = null;
    window.removeEventListener('message', this.heard);
    this.port.close();
    this.element.remove();
  }
}
