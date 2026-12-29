// mobile/background/web.ts against Node's own, and the iPhone's background
// bundle in an engine that has the language and nothing else, as
// JavaScriptCore does (ios/App/Girovo/BackgroundCheck.swift).
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { enroll, parseSecret } from '../../lib/background-check.ts';
import { WEB } from './web.ts';

(globalThis as unknown as { GirovoBg: unknown }).GirovoBg = { random: (n: number) => randomBytes(n).toString('base64'), log: () => {} };

test('text in and out of bytes, as Node has it', () => {
  const texts = ['', 'Käse € 12,50', '𝄞 und 👩‍👩‍👧', 'half \ud800 pair', '\ufeffmark'];
  for (const s of texts) assert.deepEqual([...new WEB.TextEncoder().encode(s)], [...new TextEncoder().encode(s)], JSON.stringify(s));
  const bytes = [
    Buffer.from('Käse € 𝄞'), Buffer.from([0xef, 0xbb, 0xbf, 0x61]), Buffer.from([0x61, 0xc3]), Buffer.from([0xc0, 0x80, 0x62]),
    Buffer.from([0xe2, 0x82, 0x41]), Buffer.from([0xed, 0xa0, 0x80]), Buffer.from([0xf4, 0x90, 0x80, 0x80]), Buffer.from([0xf0, 0x9f, 0x92]),
    ...Array.from({ length: 300 }, () => randomBytes(40)),
  ];
  for (const b of bytes) {
    assert.equal(new WEB.TextDecoder().decode(b), new TextDecoder().decode(b), b.toString('hex'));
    assert.equal(new WEB.TextDecoder('utf-8', { ignoreBOM: true }).decode(b), new TextDecoder('utf-8', { ignoreBOM: true }).decode(b), b.toString('hex'));
    // (Node reads 0x80–0x9f as control characters there, against the standard: checked below.)
    const high = /[\x80-\x9f]/;
    const latin = b.toString('latin1');
    if (!high.test(latin)) assert.equal(new WEB.TextDecoder('iso-8859-1').decode(b), latin, b.toString('hex'));
    const fatal = (D: typeof TextDecoder) => {
      try {
        return new D('utf-8', { fatal: true }).decode(b);
      } catch {
        return null;
      }
    };
    assert.equal(fatal(WEB.TextDecoder as unknown as typeof TextDecoder), fatal(TextDecoder), b.toString('hex'));
  }
  assert.equal(new WEB.TextDecoder('latin1').decode(Uint8Array.from([0x80, 0x9f, 0x85, 0xe4, 0xdf])), '€Ÿ…äß');
  const long = 'Überweisung '.repeat(5000);
  assert.equal(new WEB.TextDecoder().decode(new WEB.TextEncoder().encode(long)), long);
});

test('base64, as Node has it', () => {
  for (let n = 0; n < 40; n++) {
    const binary = randomBytes(n).toString('latin1');
    assert.equal(WEB.btoa(binary), btoa(binary));
    assert.equal(WEB.atob(btoa(binary)), binary);
  }
  assert.throws(() => WEB.btoa('€'));
});

test('addresses, as Node takes them apart', () => {
  const urls = [
    'https://fints.example.de/fints30', 'HTTPS://Fints.Example.de:443', 'https://a.de:8443/x/../y/./z?q=ä&b=1#f', 'https://a.de?x=1', 'https://10.0.0.1:3000/a b',
    'https://user:pw@a.de/x', 'https://a.de/a/b/..',
  ];
  const parts = ['href', 'protocol', 'host', 'hostname', 'port', 'pathname', 'search', 'hash', 'origin'] as const;
  for (const url of urls) {
    const [mine, node] = [new WEB.URL(url), new URL(url)];
    // (The name in an address is dropped here: nothing of a bank's has one.)
    if (node.username) node.username = node.password = '';
    for (const part of parts) assert.equal(mine[part], node[part], `${part} of ${url}`);
  }
  assert.equal(new WEB.URL('/b?c', 'https://a.de/x/y').href, new URL('/b?c', 'https://a.de/x/y').href);
  assert.equal(new WEB.URL('z', 'https://a.de/x/y').href, new URL('z', 'https://a.de/x/y').href);
  for (const bad of ['', 'fints.example.de', 'https://', 'ftp://a.de', 'https://a b.de']) assert.throws(() => new WEB.URL(bad), TypeError, bad);
});

test('an answer, its headers and an end to waiting', async () => {
  const res = new WEB.Response(new Uint8Array([0x7b, 0x7d]), { status: 404, headers: { 'Content-Type': 'a', 'X-B': 'c' } });
  assert.equal(res.ok, false);
  assert.equal(res.headers.get('content-type'), 'a');
  assert.deepEqual([...res.headers], [['content-type', 'a'], ['x-b', 'c']]);
  assert.deepEqual(await res.clone().json(), {});
  assert.equal(await res.text(), '{}');
  await assert.rejects(res.text(), TypeError);
  assert.equal(await new WEB.Response(null, { status: 204 }).text(), '');
  assert.throws(() => new WEB.Response(null, { status: 101 }), RangeError);

  const controller = new WEB.AbortController();
  let heard = 0;
  controller.signal.addEventListener('abort', () => heard++, { once: true });
  controller.abort();
  controller.abort();
  assert.equal(heard, 1);
  assert.equal((controller.signal.reason as Error).name, 'AbortError');
  const late = WEB.AbortSignal.timeout(5);
  await new Promise((done) => setTimeout(done, 30));
  assert.equal((late.reason as Error).name, 'TimeoutError');
});

test('random numbers fill what they are given', () => {
  const big = WEB.crypto.getRandomValues(new Uint8Array(70000));
  assert.ok(new Set(big.subarray(69000)).size > 200);
});

const TX = (transId: string) => ({ transId, tanRequired: false, versions: [5, 6, 7], params: { maxDays: 90 } });
/** What a bank told a remembered device (lib-fints BankingInformation): one account, its Umsätze without a TAN. */
const REMEMBERED = {
  systemId: 'SYS-1',
  bpd: {
    version: 1, bankName: 'Testbank eG', countryCode: 280, bankId: '12030000', url: 'https://fints.example.de/fints',
    maxTransactionsPerMessage: 1, supportedLanguages: [1], supportedHbciVersions: [300], maxMessageSize: 0, minTimeout: 0, maxTimeout: 0,
    supportedTanMethods: [], availableTanMethodIds: [], allowedTransactions: [TX('HKKAZ'), TX('HKSAL')],
  },
  upd: {
    version: 1, usage: 0,
    bankAccounts: [{
      accountNumber: '1234567890', bank: { country: 280, bankId: '12030000' }, iban: 'DE02120300000000202051', bic: 'BYLADEM1001', currency: 'EUR',
      customerId: 'max.muster', accountType: 1, holder1: 'A', isSepaAccount: true, allowedTransactions: [{ transId: 'HKKAZ', numSignatures: 1 }, { transId: 'HKSAL', numSignatures: 1 }],
    }],
  },
  bankMessages: [],
};
/** Not the official ones: without any, no bank is asked at all (scripts/official.ts). */
const OFFICIAL = { productId: 'TESTPRODUCT0123456789ABCD', brandfetchClientId: 'none', telemetry: { endpoint: 'https://example.invalid', key: 'none' } };

/** The bundle, run to its end with what BackgroundCheck.swift gives it and no more. */
async function run(box: { text: string | null; secret: string }, files: Record<string, string>, answer: (request: { url: string; body: string }) => object) {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-bg-'));
  try {
    const { buildBackground } = (await import(new URL('../../scripts/build-mobile.mjs', import.meta.url).href)) as {
      buildBackground(o: { out: string; platform: string }): Promise<void>;
    };
    process.env.GIROVO_OFFICIAL_JSON = JSON.stringify(OFFICIAL);
    try {
      await buildBackground({ out, platform: 'ios' });
    } finally {
      delete process.env.GIROVO_OFFICIAL_JSON;
    }
    const script = fs.readFileSync(path.join(out, 'mobile-background.js'), 'utf8');
    const logs: string[] = [];
    const notes: string[] = [];
    const asked: string[] = [];
    let cancelled = false;
    let done!: (summary: string) => void;
    const ended = new Promise<string>((resolve) => (done = resolve));
    const timers = new Set<NodeJS.Timeout>();
    const context = vm.createContext({
      setTimeout: (fn: () => void, ms?: number) => {
        const timer = setTimeout(fn, ms);
        timers.add(timer);
        return Number(timer);
      },
      clearTimeout: (id: number) => clearTimeout(id),
      GirovoBg: {
        secret: () => box.secret,
        readBox: () => box.text,
        writeBox: (text: string | null) => void (box.text = text),
        writeBoxIf: (expected: string | null, text: string | null) => {
          if (box.text !== expected) return false;
          box.text = text;
          return true;
        },
        inFront: () => false,
        cancel: () => void (cancelled = true),
        pinRefused: () => {},
        listFiles: () => JSON.stringify(Object.keys(files)),
        readFile: (name: string) => files[name] ?? null,
        http: (request: string) => {
          const parsed = JSON.parse(request) as { url: string; body: string };
          asked.push(parsed.url);
          return JSON.stringify(answer(parsed));
        },
        notify: (payload: string) => void notes.push(payload),
        log: (message: string) => void logs.push(message),
        done,
        random: (n: number) => randomBytes(n).toString('base64'),
        scrypt: (password: string, salt: string, N: number, r: number, p: number, length: number) =>
          scryptSync(Buffer.from(password, 'base64'), Buffer.from(salt, 'base64'), length, { N, r, p, maxmem: 512 * 1024 * 1024 }).toString('base64'),
      },
    });
    new vm.Script(script, { filename: 'mobile-background.js' }).runInContext(context);
    const summary = await Promise.race([ended, new Promise<string>((r) => timers.add(setTimeout(() => r('hung'), 20_000)))]);
    timers.forEach((t) => clearTimeout(t));
    return { summary, logs, notes, asked, cancelled };
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

test('the bundle runs in the bare engine: with no box there is nothing to check', async () => {
  const result = await run({ text: null, secret: randomBytes(32).toString('base64') }, {}, () => ({ error: 'no', code: 'ENOTFOUND' }));
  assert.equal(result.summary, 'files=0 checked=0 notices=0', result.logs.join('\n'));
  assert.equal(result.cancelled, true);
  assert.deepEqual(result.asked, []);
});

test('and with a login in the box it asks that bank, whose silence changes nothing', async () => {
  const secret = randomBytes(32);
  const box = { text: null as string | null, secret: secret.toString('base64') };
  const store = {
    read: async () => box.text,
    write: async (text: string | null) => {
      box.text = text;
      return true;
    },
  };
  await enroll(store, parseSecret(box.secret)!, [{ blz: '12030000', userId: 'max.muster', pin: '99999', bank: 'DKB' }], true);
  // The remembered device, as the page's runtime saved it: a scrypt key to open.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-bg-state-'));
  process.env.FINTS_STATE_DIR = dir;
  const { saveProfile } = await import('../../lib/state-store.ts');
  const profile = { productId: OFFICIAL.productId, bankingInformation: REMEMBERED };
  assert.ok(saveProfile('12030000', 'max.muster', '99999', profile as unknown as Parameters<typeof saveProfile>[3]));
  const files = Object.fromEntries(fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]));
  fs.rmSync(dir, { recursive: true, force: true });
  // Nothing answers: a bank's refusal has to come from the bank.
  const silent = await run(box, files, () => ({ error: 'The network connection was lost.', code: 'ECONNRESET' }));
  assert.match(silent.summary, /^files=1 checked=\d notices=0$/, silent.logs.join('\n'));
  assert.deepEqual(silent.asked, ['https://fints.example.de/fints']);
  assert.equal(silent.cancelled, false);
  assert.ok(box.text, 'the login stays');
  assert.doesNotMatch(silent.logs.join(' '), /99999|max\.muster|12030000|7890/);

  // One that answers, but has no time now: read through lib-fints, and no refusal either.
  const said = "HNHBK:1:3+000000000091+300+0+1'HIRMG:2:2+9800::Dialog abgebrochen für heute.'HNHBS:3:1+1'";
  const away = await run(box, files, () => ({ status: 200, headers: {}, body: Buffer.from(Buffer.from(said, 'latin1').toString('base64')).toString('base64') }));
  assert.match(away.summary, /^files=1 checked=\d notices=0$/, away.logs.join('\n'));
  assert.equal(away.asked.length >= 1, true);
});
