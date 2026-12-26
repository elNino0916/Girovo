// node --test: the desktop shell's bridge (src-tauri/src/bridge.js) hands the
// page's calls to the Tauri commands unchanged where the shell decides. Run in
// a sandbox with a fake Tauri that records what it is asked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../src-tauri/src/bridge.js', import.meta.url), 'utf8');

/** The window the bridge leaves behind, and the commands it sent. */
function load({ official = true } = {}) {
  const calls = [];
  const noop = () => {};
  const element = { addEventListener: noop, removeEventListener: noop, setAttribute: noop, style: {}, classList: { add: noop, remove: noop, toggle: noop } };
  const window = {
    __GIROVO_BOOT__: { official },
    __TAURI_INTERNALS__: {
      invoke: (cmd, args) => {
        calls.push([cmd, args]);
        return Promise.resolve(null);
      },
      transformCallback: () => 0,
    },
    addEventListener: noop,
    removeEventListener: noop,
    matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
    setTimeout,
    clearTimeout,
  };
  window.window = window;
  const document = { documentElement: element, addEventListener: noop, removeEventListener: noop, readyState: 'complete', querySelector: () => null, createElement: () => element, body: element };
  vm.runInNewContext(source, { window, document, navigator: { userAgent: 'test' }, console, Promise, Object, JSON, setTimeout, clearTimeout });
  return { window, calls };
}

test('a channel of girovo.de’s list reaches the updater as it is (Girovo Next fell back to Stabil)', async () => {
  const { window, calls } = load();
  for (const id of ['next', 'preview', 'stable']) await window.electronUpdater.setChannel(id);
  await window.electronUpdater.setChannel(42);
  const sent = calls.filter(([cmd]) => cmd === 'updater_set_channel').map(([, args]) => args.channel);
  assert.deepEqual(sent, ['next', 'preview', 'stable', 'stable']);
});

test('a source build gets no bridge to updates, reports or the certificate, and every other one', () => {
  const names = ({ window }) => Object.getOwnPropertyNames(window).filter((n) => /^electron/.test(n));
  const kept = names(load({ official: false }));
  const gone = names(load()).filter((n) => !kept.includes(n));
  assert.deepEqual(gone.sort(), ['electronPublisherCert', 'electronTelemetry', 'electronUpdater']);
});

test('the Girovo API: a reply goes to api_reply as a result or an error, never both', async () => {
  const { window, calls } = load();
  const api = window.electronGirovoApi;
  await api.setEnabled('yes');
  await api.setEnabled(true);
  await api.reply('a', { result: { granted: ['accounts.read'] } });
  await api.reply('b', { result: { x: 1 }, error: { code: 'not_permitted', message: 'Nicht erlaubt', data: { permission: 'accounts.read' } } });
  await api.reply('c', {});
  await api.reply(7, { error: { message: 'kaputt' } });
  assert.deepEqual(calls.filter(([cmd]) => cmd === 'api_set_enabled').map(([, args]) => args.on), [false, true]);
  // Through JSON, as Tauri sends them (and the sandbox's objects have its own prototypes).
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([cmd]) => cmd === 'api_reply').map(([, args]) => args))), [
    { id: 'a', result: { granted: ['accounts.read'] } },
    { id: 'b', error: { code: 'not_permitted', message: 'Nicht erlaubt', data: { permission: 'accounts.read' } } },
    { id: 'c', result: null },
    { id: '7', error: { code: 'internal', message: 'kaputt' } },
  ]);
  assert.equal(await api.icon(null).then(() => calls.at(-1)[1].exe), '');
  assert.equal(typeof api.onCall(() => {}), 'function');
  assert.equal(typeof api.onClosed(() => {}), 'function');
});

test('the Girovo API: notify goes to api_notify with its three arguments, focus to api_focus_window', async () => {
  const { window, calls } = load();
  const api = window.electronGirovoApi;
  await api.notify('conn-1', 'girovo.event', { kind: 'booking' });
  await api.notify('conn-1', 'girovo.ping');
  await api.notify(7, 'girovo.event', [1]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.filter(([cmd]) => cmd === 'api_notify').map(([, args]) => args))), [
    { connection: 'conn-1', method: 'girovo.event', params: { kind: 'booking' } },
    { connection: 'conn-1', method: 'girovo.ping', params: null },
    { connection: '7', method: 'girovo.event', params: [1] },
  ]);
  await api.focus();
  assert.deepEqual(calls.at(-1)[0], 'api_focus_window');
});

test('the Girovo API: notify and focus answer false when the shell throws', async () => {
  const { window } = load();
  // A shell from before these commands: Tauri rejects the unknown command.
  window.__TAURI_INTERNALS__.invoke = () => Promise.reject(new Error('no such command'));
  assert.equal(await window.electronGirovoApi.notify('c', 'girovo.event', {}), false);
  assert.equal(await window.electronGirovoApi.focus(), false);
  assert.equal(JSON.stringify(await window.electronGirovoApi.waiting()), '[]');
  // ready never throws at the page.
  await window.electronGirovoApi.ready(true);
});

test('the Girovo API: ready goes to api_page_ready after the call listeners are registered, in order', async () => {
  const { window, calls } = load();
  // The shell takes its time to register a listener.
  let register;
  const tauri = window.__TAURI_INTERNALS__;
  const plain = tauri.invoke;
  tauri.invoke = (cmd, args) => {
    if (cmd === 'plugin:event|listen' && args.event === 'api:call') {
      calls.push([cmd, args]);
      return new Promise((resolve) => { register = resolve; });
    }
    return plain(cmd, args);
  };
  const api = window.electronGirovoApi;
  api.onCall(() => {});
  const first = api.ready(true);
  const second = api.ready('yes');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.filter(([cmd]) => cmd === 'api_page_ready').length, 0, 'not before the listener is there');
  register(1);
  await first;
  await second;
  assert.deepEqual(calls.filter(([cmd]) => cmd === 'api_page_ready').map(([, args]) => args.ready), [true, false]);
});

test('the Girovo API: waiting asks api_waiting, onWaiting hears api:waiting', async () => {
  const { window, calls } = load();
  const api = window.electronGirovoApi;
  window.__TAURI_INTERNALS__.invoke = (cmd, args) => {
    calls.push([cmd, args]);
    return Promise.resolve(cmd === 'api_waiting' ? [{ pid: 1, name: 'Haushaltsbuch' }] : 'not a list');
  };
  assert.deepEqual(JSON.parse(JSON.stringify(await api.waiting())), [{ pid: 1, name: 'Haushaltsbuch' }]);
  assert.equal(typeof api.onWaiting(() => {}), 'function');
  assert.equal(calls.at(-1)[1].event, 'api:waiting');
});
