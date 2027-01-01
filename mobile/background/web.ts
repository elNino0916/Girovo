// What the background check needs of the web platform, on the iPhone only:
// there it runs in JavaScriptCore, the bare language engine
// (ios/App/Girovo/BackgroundCheck.swift), where Android has a web view with
// all of it. scripts/build-mobile.mjs puts this first in the iPhone's bundle.
//
// The part the check uses and no more, each as the standard has it as far as
// it is used; mobile/background/web.test.ts runs it against Node's own, and
// the whole bundle in an engine with nothing else in it.
//
// Timers, random numbers and scrypt are the app's (GirovoBg, setTimeout).

type Native = { random(count: number): string; log(message: string): void };
const native = () => (globalThis as unknown as { GirovoBg: Native }).GirovoBg;

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let held = 0;
  let at = 0;
  for (const c of clean) {
    held = (held << 6) | ALPHABET.indexOf(c);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (held >> bits) & 255;
    }
  }
  return out;
}

class Encoder {
  readonly encoding = 'utf-8';
  encode(text = ''): Uint8Array {
    const out: number[] = [];
    for (const c of String(text)) {
      let p = c.codePointAt(0)!;
      if (p >= 0xd800 && p <= 0xdfff) p = 0xfffd; // half a pair
      if (p < 0x80) out.push(p);
      else if (p < 0x800) out.push(0xc0 | (p >> 6), 0x80 | (p & 63));
      else if (p < 0x10000) out.push(0xe0 | (p >> 12), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
      else out.push(0xf0 | (p >> 18), 0x80 | ((p >> 12) & 63), 0x80 | ((p >> 6) & 63), 0x80 | (p & 63));
    }
    return Uint8Array.from(out);
  }
}

/** 0x80–0x9f of windows-1252, which the web means by "latin1" too. */
const WINDOWS_1252 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f'
  + '\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';

class Decoder {
  readonly encoding: string;
  readonly fatal: boolean;
  readonly ignoreBOM: boolean;

  constructor(label = 'utf-8', { fatal = false, ignoreBOM = false } = {}) {
    const name = String(label).trim().toLowerCase();
    if (/^(utf-?8)$/.test(name)) this.encoding = 'utf-8';
    else if (/^(iso-?8859-?1|latin1|windows-1252|ascii|us-ascii)$/.test(name)) this.encoding = 'windows-1252';
    else throw new RangeError(`The encoding "${label}" is not supported`);
    this.fatal = fatal;
    this.ignoreBOM = ignoreBOM;
  }

  decode(input?: ArrayBuffer | ArrayBufferView): string {
    if (!input) return '';
    const b = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    const parts: string[] = [];
    let text = '';
    const put = (s: string) => {
      text += s;
      if (text.length > 8192) {
        parts.push(text);
        text = '';
      }
    };
    if (this.encoding !== 'utf-8') {
      for (const c of b) put(c >= 0x80 && c <= 0x9f ? WINDOWS_1252[c - 0x80] : String.fromCharCode(c));
      return parts.join('') + text;
    }
    const wrong = () => {
      if (this.fatal) throw new TypeError('The encoded data was not valid');
      put('\ufffd');
    };
    let i = !this.ignoreBOM && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0;
    while (i < b.length) {
      const c = b[i++];
      if (c < 0x80) {
        put(String.fromCharCode(c));
        continue;
      }
      const more = c >= 0xc2 && c <= 0xdf ? 1 : c >= 0xe0 && c <= 0xef ? 2 : c >= 0xf0 && c <= 0xf4 ? 3 : 0;
      if (!more) {
        wrong();
        continue;
      }
      let p = c & (0x3f >> more);
      let n = 0;
      for (; n < more; n++) {
        const next = b[i];
        // The first byte after some leads has a smaller range: no overlong forms, no halves of pairs, nothing past U+10FFFF.
        const low = n === 0 && c === 0xe0 ? 0xa0 : n === 0 && c === 0xf0 ? 0x90 : 0x80;
        const high = n === 0 && c === 0xed ? 0x9f : n === 0 && c === 0xf4 ? 0x8f : 0xbf;
        if (next === undefined || next < low || next > high) break;
        p = (p << 6) | (next & 63);
        i++;
      }
      if (n < more) wrong();
      else put(String.fromCodePoint(p));
    }
    return parts.join('') + text;
  }
}

class HeaderList {
  private readonly map = new Map<string, string>();

  constructor(init?: HeaderList | Record<string, string> | Iterable<readonly [string, string]> | null) {
    if (!init) return;
    if (init instanceof HeaderList) init.forEach((v, k) => this.append(k, v));
    else if (Symbol.iterator in init) for (const [k, v] of init as Iterable<readonly [string, string]>) this.append(k, v);
    else for (const [k, v] of Object.entries(init as Record<string, string>)) this.append(k, v);
  }

  append(name: string, value: string): void {
    const key = String(name).toLowerCase();
    const before = this.map.get(key);
    this.map.set(key, before === undefined ? String(value).trim() : `${before}, ${String(value).trim()}`);
  }
  set(name: string, value: string): void { this.map.set(String(name).toLowerCase(), String(value).trim()); }
  get(name: string): string | null { return this.map.get(String(name).toLowerCase()) ?? null; }
  has(name: string): boolean { return this.map.has(String(name).toLowerCase()); }
  delete(name: string): void { this.map.delete(String(name).toLowerCase()); }
  forEach(fn: (value: string, key: string, parent: HeaderList) => void): void {
    for (const [k, v] of this) fn(v, k, this);
  }
  entries(): IterableIterator<[string, string]> { return [...this.map].sort(([a], [b]) => (a < b ? -1 : 1))[Symbol.iterator](); }
  [Symbol.iterator](): IterableIterator<[string, string]> { return this.entries(); }
}

type Payload = string | ArrayBuffer | ArrayBufferView | Bytes | null | undefined;

function bytesOf(body: Payload): Uint8Array {
  if (body == null) return new Uint8Array();
  if (body instanceof Bytes) return body.bytes;
  if (body instanceof ArrayBuffer) return new Uint8Array(body.slice(0));
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength).slice();
  return new Encoder().encode(String(body));
}

/** A Blob, as far as a body of one is concerned. */
class Bytes {
  readonly bytes: Uint8Array;
  readonly type: string;

  constructor(parts: Payload[] = [], { type = '' } = {}) {
    const all = parts.map(bytesOf);
    this.bytes = new Uint8Array(all.reduce((sum, b) => sum + b.length, 0));
    let at = 0;
    for (const b of all) {
      this.bytes.set(b, at);
      at += b.length;
    }
    this.type = type;
  }
  get size(): number { return this.bytes.length; }
  async arrayBuffer(): Promise<ArrayBuffer> { return this.bytes.slice().buffer as ArrayBuffer; }
  async text(): Promise<string> { return new Decoder().decode(this.bytes); }
}

/** The body of a request or an answer: whole from the start, and read once. */
class Message {
  bodyUsed = false;
  readonly headers: HeaderList;
  private readonly content: Uint8Array | null;

  constructor(body: Payload, headers?: ConstructorParameters<typeof HeaderList>[0]) {
    this.content = body == null ? null : bytesOf(body);
    this.headers = new HeaderList(headers);
  }
  protected raw(): Uint8Array | null { return this.content; }
  private take(): Uint8Array {
    if (this.bodyUsed) throw new TypeError('Body is unusable');
    this.bodyUsed = this.content !== null;
    return this.content ?? new Uint8Array();
  }
  async arrayBuffer(): Promise<ArrayBuffer> { return this.take().slice().buffer as ArrayBuffer; }
  async bytes(): Promise<Uint8Array> { return this.take().slice(); }
  async text(): Promise<string> { return new Decoder().decode(this.take()); }
  async json(): Promise<unknown> { return JSON.parse(await this.text()); }
}

type AnswerInit = { status?: number; statusText?: string; headers?: ConstructorParameters<typeof HeaderList>[0] };

class Answer extends Message {
  readonly status: number;
  readonly statusText: string;
  readonly redirected = false;
  readonly type = 'default';
  readonly url = '';

  constructor(body?: Payload, { status = 200, statusText = '', headers }: AnswerInit = {}) {
    if (status < 200 || status > 599) throw new RangeError(`The status provided (${status}) is outside the range [200, 599]`);
    super(body, headers);
    this.status = status;
    this.statusText = statusText;
  }
  get ok(): boolean { return this.status >= 200 && this.status < 300; }
  clone(): Answer { return new Answer(this.raw(), { status: this.status, statusText: this.statusText, headers: this.headers }); }
}

type AskInit = { method?: string; headers?: ConstructorParameters<typeof HeaderList>[0]; body?: Payload; signal?: Signal | null };

class Ask extends Message {
  readonly url: string;
  readonly method: string;
  readonly signal: Signal;

  constructor(input: string | Ask | { href: string }, init: AskInit = {}) {
    const from = input instanceof Ask ? input : null;
    super(init.body ?? from?.raw(), init.headers ?? from?.headers);
    this.url = from ? from.url : typeof input === 'string' ? input : (input as { href: string }).href;
    this.method = (init.method ?? from?.method ?? 'GET').toUpperCase();
    this.signal = init.signal ?? from?.signal ?? new Signal();
  }
}

class WebError extends Error {
  readonly code = 0;
  constructor(message = '', name = 'Error') {
    super(message);
    this.name = name;
  }
}

type Listener = ((event: { type: string; target: unknown }) => void) | { handleEvent(event: { type: string; target: unknown }): void };

class Signal {
  aborted = false;
  reason: unknown = undefined;
  onabort: ((event: { type: string; target: unknown }) => void) | null = null;
  private listeners: { fn: Listener; once: boolean }[] = [];

  addEventListener(type: string, fn: Listener, options?: boolean | { once?: boolean }): void {
    if (type === 'abort' && fn) this.listeners.push({ fn, once: typeof options === 'object' && options?.once === true });
  }
  removeEventListener(type: string, fn: Listener): void {
    if (type === 'abort') this.listeners = this.listeners.filter((l) => l.fn !== fn);
  }
  throwIfAborted(): void { if (this.aborted) throw this.reason; }

  /** For the controller and the static ones below. */
  static end(signal: Signal, reason: unknown = new WebError('This operation was aborted', 'AbortError')): void {
    if (signal.aborted) return;
    signal.aborted = true;
    signal.reason = reason;
    const event = { type: 'abort', target: signal };
    const told = signal.listeners;
    signal.listeners = told.filter((l) => !l.once);
    signal.onabort?.(event);
    for (const { fn } of told) typeof fn === 'function' ? fn(event) : fn.handleEvent(event);
  }
  static abort(reason?: unknown): Signal {
    const signal = new Signal();
    Signal.end(signal, reason);
    return signal;
  }
  static timeout(ms: number): Signal {
    const signal = new Signal();
    if (Number.isFinite(ms)) setTimeout(() => Signal.end(signal, new WebError('The operation was aborted due to timeout', 'TimeoutError')), ms);
    return signal;
  }
  static any(signals: Iterable<Signal>): Signal {
    const out = new Signal();
    for (const s of signals) {
      if (s.aborted) return Signal.abort(s.reason);
      s.addEventListener('abort', () => Signal.end(out, s.reason), { once: true });
    }
    return out;
  }
}

class Controller {
  readonly signal = new Signal();
  abort(reason?: unknown): void { Signal.end(this.signal, reason); }
}

/** An absolute https address, taken apart; what a bank's address is made of. */
class Address {
  readonly href: string;
  readonly protocol: string;
  readonly host: string;
  readonly hostname: string;
  readonly port: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;

  constructor(input: string | { href: string }, base?: string | { href: string }) {
    let text = String(typeof input === 'string' ? input : input.href).trim();
    if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) {
      if (base === undefined) throw new TypeError('Invalid URL');
      const from = new Address(base);
      text = text.startsWith('//') ? from.protocol + text
        : from.origin + (text.startsWith('/') ? text : text.startsWith('?') ? from.pathname + text : from.pathname.replace(/[^/]*$/, '') + text);
    }
    const m = /^(https?):\/\/(?:[^/?#@]*@)?(\[[0-9a-f:.]+\]|[^/?#:\s\\]+)(?::(\d*))?([/\\][^?#]*)?(\?[^#]*)?(#.*)?$/i.exec(text);
    if (!m) throw new TypeError('Invalid URL');
    this.protocol = `${m[1].toLowerCase()}:`;
    this.hostname = m[2].toLowerCase();
    this.port = !m[3] || m[3] === (this.protocol === 'https:' ? '443' : '80') ? '' : String(Number(m[3]));
    this.host = this.hostname + (this.port && `:${this.port}`);
    // Dot segments and characters a request line cannot carry, as every parser has them.
    const path: string[] = [];
    const parts = (m[4] || '/').replace(/\\/g, '/').split('/').slice(1);
    parts.forEach((part, i) => {
      const last = i === parts.length - 1;
      if (part === '..') path.pop();
      if (part === '.' || part === '..') {
        if (last) path.push('');
      } else path.push(part);
    });
    const safe = (s: string) => s.replace(/[^\x21-\x7e]|["<>`{}]/gu, (c) => encodeURIComponent(c));
    this.pathname = safe(`/${path.join('/')}`);
    this.search = m[5] && m[5] !== '?' ? safe(m[5]) : '';
    this.hash = m[6] && m[6] !== '#' ? safe(m[6]) : '';
    this.href = `${this.protocol}//${this.host}${this.pathname}${this.search}${this.hash}`;
  }
  get origin(): string { return `${this.protocol}//${this.host}`; }
  toString(): string { return this.href; }
  toJSON(): string { return this.href; }
}

const repeats = new Map<number, number>();
let lastRepeat = 0;

/** Where it comes from and what kind of error, as mobile/background/entry.ts: what a server or an account says goes into no log. */
const say = (...args: unknown[]) => {
  const named = args.map((a) => (a instanceof Error ? a.name : /^\[[\w-]+\]/.exec(String(a))?.[0] ?? '')).filter(Boolean);
  if (named.length) native().log(named.join(' '));
};

export const WEB = {
  TextEncoder: Encoder,
  TextDecoder: Decoder,
  Headers: HeaderList,
  Response: Answer,
  Request: Ask,
  Blob: Bytes,
  AbortController: Controller,
  AbortSignal: Signal,
  DOMException: WebError,
  URL: Address,
  atob: (text: string) => String.fromCharCode(...fromBase64(text)),
  btoa: (text: string) => {
    let out = '';
    for (let i = 0; i < text.length; i += 3) {
      const [a, b, c] = [text.charCodeAt(i), text.charCodeAt(i + 1), text.charCodeAt(i + 2)];
      if (a > 255 || b > 255 || c > 255) throw new WebError('The string contains invalid characters', 'InvalidCharacterError');
      const n = (a << 16) | ((b || 0) << 8) | (c || 0);
      out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63] + (i + 1 < text.length ? ALPHABET[(n >> 6) & 63] : '=') + (i + 2 < text.length ? ALPHABET[n & 63] : '=');
    }
    return out;
  },
  crypto: {
    getRandomValues<T extends ArrayBufferView>(into: T): T {
      const bytes = new Uint8Array(into.buffer, into.byteOffset, into.byteLength);
      for (let at = 0; at < bytes.length; at += 65536) {
        const part = bytes.subarray(at, at + 65536);
        const fresh = fromBase64(native().random(part.length));
        // Never a key half made of zeros.
        if (fresh.length !== part.length) throw new WebError('no random numbers', 'OperationError');
        part.set(fresh);
      }
      return into;
    },
  },
  queueMicrotask: (fn: () => void) => void Promise.resolve().then(fn),
  setInterval: (fn: () => void, ms?: number) => {
    const id = ++lastRepeat;
    const next = () => repeats.set(id, setTimeout(() => {
      if (!repeats.has(id)) return;
      next();
      fn();
    }, Math.max(1, ms ?? 0)) as unknown as number);
    next();
    return id;
  },
  clearInterval: (id?: number) => {
    const timer = repeats.get(id ?? 0);
    repeats.delete(id ?? 0);
    if (timer !== undefined) clearTimeout(timer);
  },
  console: { log: say, info: say, warn: say, error: say, debug: () => {}, trace: () => {} },
};

/** Only what the engine lacks. */
export function installWeb(on: Record<string, unknown> = globalThis as unknown as Record<string, unknown>): void {
  for (const [name, value] of Object.entries(WEB)) {
    if (on[name] === undefined || name === 'console') Object.defineProperty(on, name, { value, writable: true, configurable: true, enumerable: false });
  }
}
