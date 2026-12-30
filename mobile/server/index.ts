// The phone server: Girovo's route handlers (app/api/**/route.ts), unchanged,
// running inside the app's WebView instead of a Node process.
//
// The desktop app is a Next.js server the Electron window talks to over
// localhost. A phone has no such process, so scripts/build-mobile.mjs bundles
// the same handlers — and lib-fints with them — for the WebView, with the Node
// modules they import replaced by mobile/shims/*. They run in a Web Worker
// beside the page (mobile/server/entry.ts, mobile/worker/), which answers the
// page's fetch('/api/…') here, and the bank is reached through the app's
// native HTTP stack. Nothing about a session leaves the phone except the
// FinTS messages to the bank — the same promise the desktop makes.
//
// Order matters: ./assets puts banks-data.json and config.json in place before
// the route modules, which read them while they load.

import './assets';
import { App } from '@capacitor/app';
import { ROUTES } from 'girovo:routes';
import { bankPolicy, describeError } from '../../lib/bank-fetch.ts';
import { keepsNothing, type Integrity } from '../../lib/device-integrity.ts';
import { msgs } from '../../lib/i18n/index.ts';
import { activeLocale } from '../../lib/i18n/locale.ts';
import type { AsyncLocalStorage } from '../shims/async-hooks';
import { flush, mountData, refuseData } from '../shims/fs';
import { IS_IOS } from '../../lib/platform';
import { GirovoBackground, GirovoSync } from '../native';
import { page } from '../worker/server';
import { startNano } from './categories';

// The bank's minute to start answering is timed by the native HTTP stack
// (HttpPlugin.java): a timer in the page stops while the app is in the
// background — the user approving in their bank's app — and would fire late
// on the way back, ending a request the bank had answered.
bankPolicy.firstByteMs = Infinity;

// "Neue Umsätze melden": its sealed box lives in the app's preferences, one
// for this server and the background job's alike (lib/background-store.ts).
(globalThis as typeof globalThis & { __girovoBackgroundStore?: unknown }).__girovoBackgroundStore = {
  read: () => GirovoBackground.read().then((r) => r.text ?? null),
  write: (text: string | null, expected?: string | null) =>
    GirovoBackground.write(expected === undefined ? { text } : { text, expected }).then((r) => r.written),
};

// Sync "Direkt im WLAN": the way to the desktop app's shelf (lib/sync-stores.ts lanStore). Android's only.
(globalThis as typeof globalThis & { __girovoLanHttp?: unknown }).__girovoLanHttp = IS_IOS ? undefined :
  (req: { method: 'GET' | 'PUT' | 'DELETE'; url: string; token: string; body?: string }) => GirovoSync.lan(req);

/** Whether this phone has Gemini Nano, asked once at start (mobile/server/categories.ts). */
const nano = startNano();

/** What a route needs done before it runs. */
const BEFORE: Record<string, () => Promise<unknown>> = {
  '/api/category-guesses': () => nano,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * The routes that keep something on the phone: the vault, the kept Umsätze
 * and their import, the documents and the bank's Kontoauszüge (each kept as
 * it arrives — a bank may hand one out only once), the backup.
 */
const KEEPING = new Set(['/api/vault', '/api/history', '/api/history-import', '/api/docs', '/api/bank-statements', '/api/backup']);

/** True on a phone that is modified or cannot prove it is not (lib/device-integrity.ts). */
let nothingKept = false;

async function boot(): Promise<void> {
  // Whether this phone may keep anything, before anything is read: on one it
  // may not, what earlier starts saved stays where it is, unread, and nothing
  // new is written (mobile/shims/fs.ts). The check is the page's
  // (mobile/bridges/integrity.ts): the user's choice is in its storage.
  const verdict = await page().call<Integrity | null>('integrity').catch(() => null);
  if (keepsNothing(verdict)) {
    nothingKept = true;
    refuseData();
    // …and "Neue Umsätze melden" keeps no PIN on it either: the box and the job go.
    void GirovoBackground.write({ text: null }).catch(() => {});
    void GirovoBackground.schedule({ on: false }).catch(() => {});
  } else {
    await mountData('fints-state');
  }
  // A login the user calls off must end the bank request it is waiting on,
  // several awaits after withBankSignal set the signal (mobile/shims/async-hooks.ts).
  type BankScope = { signal?: AbortSignal; bankCall?: boolean; inPolicy?: boolean };
  const bankScope = (globalThis as { __girovoBankScope?: AsyncLocalStorage<BankScope> }).__girovoBankScope;
  if (bankScope) bankScope.keepAcrossAwait = (s) => Boolean(s?.signal) && !s.bankCall && !s.inPolicy;
}

// A start that cannot read the saved files still answers: without them the
// app is a first start (no remembered device, no vault), never a dead one.
export const ready = boot().catch((err) => {
  console.error('[server] start', err);
});

export async function handle(req: Request): Promise<Response> {
  await ready;
  const url = new URL(req.url);
  const route = ROUTES[url.pathname];
  if (!route) return json(404, { error: 'Not found' });
  const method = req.method.toUpperCase() as keyof typeof route;
  const handler = route[method];
  if (!handler) return json(405, { error: 'Method not allowed' });
  // Refused as an unavailable vault is (409): the page goes on in memory, and says why.
  if (nothingKept && KEEPING.has(url.pathname)) return json(409, { error: msgs().android.integrity.notKept });

  // What Next adds to a request, and what the browser would send: the page's
  // language (lib/i18n/server.ts answers in it).
  Object.defineProperty(req, 'nextUrl', { value: url });
  req.headers.set('accept-language', activeLocale());

  try {
    await BEFORE[url.pathname]?.();
    return await handler(req);
  } catch (err) {
    // What wrap() (lib/api.ts) answers; the handlers without it end up here.
    console.error(`[server] ${url.pathname}`, err);
    return json(500, { error: describeError(err) });
  }
}

// What has been written is on disk before Android may end the app in the background.
void App.addListener('pause', () => {
  void flush();
});
