// Where the devices of a sync group meet (lib/sync.ts) — each a place that
// keeps files by name, and holds nothing it could read:
//
// - 'lan': the computer itself. Its shell serves the folder below to the home
//   network while the app runs (src-tauri/src/sync_lan.rs); the computer's own
//   server reads and writes it as a plain folder, the phone reaches it over
//   plain HTTP to a private address (SyncPlugin.java) — every file is sealed,
//   so the network learns sizes and times only. Not on the iPhone, which would
//   have to ask the user for the local network.
// - 'webdav': a WebDAV folder over HTTPS (Nextcloud, ownCloud, a NAS), with
//   its user and an app password. The folder has to exist.
// - 'folder': a folder on the computer that a sync tool keeps in step with the
//   other computer (OneDrive, Dropbox, Syncthing, Google Drive for desktop).
//
// A file's name is checked before it touches any of them.

import fs from 'node:fs';
import path from 'node:path';
import { IS_ANDROID, IS_IOS } from './platform.ts';
import { removeRetrying, renameRetrying } from './sealed-file.ts';
import { STATE_DIR } from './state-store.ts';
import { groupOf, lanToken, type SyncPlace, type SyncStore } from './sync.ts';

const NAME = /^[0-9a-f]{24}(\.[0-9a-f]{16,32})?\.(devices|state|doc)$/;
const MAX_BYTES = 64 * 1024 * 1024;

function checked(name: string): string {
  if (!NAME.test(name)) throw new Error(`sync: not a sync file name: ${name.slice(0, 40)}`);
  return name;
}

/** The folder the computer's shell serves to the home network (src-tauri/src/sync_lan.rs reads the same). */
export function lanHostDir(): string {
  return path.join(STATE_DIR, 'sync-lan');
}

/**
 * The group's token beside its files, for the shelf to check every request
 * against: the phone sends it, a stranger on the network does not know it.
 * The shelf never serves this file (its name is no sync file's).
 */
export function keepLanToken(key: Buffer): void {
  const dir = lanHostDir();
  const file = path.join(dir, `${groupOf(key)}.token`);
  const token = lanToken(key);
  try {
    if (fs.readFileSync(file, 'utf8') === token) return;
  } catch {
    // not there yet
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, token, { mode: 0o600 });
}

export function folderStore(dir: string): SyncStore {
  return {
    async get(name) {
      try {
        const file = path.join(dir, checked(name));
        const st = await fs.promises.stat(file);
        if (st.size > MAX_BYTES) return null;
        return await fs.promises.readFile(file);
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
        throw err;
      }
    },
    async put(name, bytes) {
      const file = path.join(dir, checked(name));
      await fs.promises.mkdir(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await fs.promises.writeFile(tmp, bytes);
      try {
        // Riding out the brief locks OneDrive or a virus scanner hold on Windows.
        await renameRetrying(tmp, file);
      } catch (err) {
        // No half-written file left for the other devices (or the shelf's file count).
        await fs.promises.rm(tmp, { force: true }).catch(() => {});
        throw err;
      }
    },
    async remove(name) {
      // Gone already is fine; a brief lock (OneDrive, a scanner) is ridden out.
      await removeRetrying(path.join(dir, checked(name)));
    },
  };
}

/**
 * The place could not be reached (no network, its server down or too slow),
 * turned this device away (WebDAV's login) or has no room for one more file
 * (the desktop's shelf is full, a WebDAV quota — runSync skips a receipt's
 * file for that): an everyday state of a place on the network, said to the
 * user and never reported as a fault.
 */
export class SyncPlaceError extends Error {
  readonly reason: 'unreachable' | 'refused' | 'full';
  constructor(reason: 'unreachable' | 'refused' | 'full', detail: string) {
    super(`sync place ${reason}: ${detail}`);
    this.name = 'SyncPlaceError';
    this.reason = reason;
  }
}

const OFFLINE_CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT']);

/** A request that never got an answer: fetch's "fetch failed", a timeout, a refused or reset connection. */
function offline(err: unknown): boolean {
  const e = err as { name?: string; message?: string; code?: string; cause?: { code?: string } } | null;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return true;
  if (e?.message === 'fetch failed') return true;
  return OFFLINE_CODES.has(e?.cause?.code ?? '') || OFFLINE_CODES.has(e?.code ?? '');
}

/** An answer that says no: the login refused, or the server unable now. Anything else stays a fault. */
function answerError(status: number, who: string): Error {
  if (status === 401 || status === 403) return new SyncPlaceError('refused', `${who} ${status}`);
  if (status === 507) return new SyncPlaceError('full', `${who} ${status}`);
  if (status >= 500 || status === 408 || status === 429) return new SyncPlaceError('unreachable', `${who} ${status}`);
  return new Error(`${who} ${status}`);
}

async function reaching<T>(who: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (offline(err)) throw new SyncPlaceError('unreachable', `${who}: ${(err as Error)?.name || 'error'}`);
    throw err;
  }
}

export function webdavStore(place: Extract<SyncPlace, { kind: 'webdav' }>): SyncStore {
  const auth = `Basic ${Buffer.from(`${place.user}:${place.password}`, 'utf8').toString('base64')}`;
  const url = (name: string) => `${place.url}/${checked(name)}`;
  return {
    get(name) {
      return reaching('WebDAV', async () => {
        const res = await fetch(url(name), { headers: { authorization: auth }, signal: AbortSignal.timeout(30_000) });
        if (res.status === 404) return null;
        if (!res.ok) throw answerError(res.status, 'WebDAV');
        return new Uint8Array(await res.arrayBuffer());
      });
    },
    put(name, bytes) {
      return reaching('WebDAV', async () => {
        const res = await fetch(url(name), {
          method: 'PUT',
          headers: { authorization: auth, 'content-type': 'application/octet-stream' },
          body: Buffer.from(bytes),
          signal: AbortSignal.timeout(120_000),
        });
        if (!res.ok) throw answerError(res.status, 'WebDAV');
      });
    },
    remove(name) {
      return reaching('WebDAV', async () => {
        const res = await fetch(url(name), { method: 'DELETE', headers: { authorization: auth }, signal: AbortSignal.timeout(30_000) });
        // Gone already: what was asked for.
        if (!res.ok && res.status !== 404) throw answerError(res.status, 'WebDAV');
      });
    },
  };
}

/** The phone's way to the computer: plain HTTP to a private address, through the app (mobile/runtime.ts). */
type LanHttp = (req: { method: 'GET' | 'PUT' | 'DELETE'; url: string; token: string; body?: string }) => Promise<{ status: number; body?: string }>;

export function lanStore(place: Extract<SyncPlace, { kind: 'lan' }>, key: Buffer): SyncStore {
  const token = lanToken(key);
  const found = (globalThis as typeof globalThis & { __girovoLanHttp?: LanHttp }).__girovoLanHttp;
  if (!found) throw new Error('sync: no way to the computer here');
  const http: LanHttp = found;
  let working: string | null = null;
  /** The computer at whichever of its addresses answers — the last one that did first. */
  async function ask(method: 'GET' | 'PUT' | 'DELETE', name: string, body?: Uint8Array) {
    const order = working ? [working, ...place.addresses.filter((a) => a !== working)] : place.addresses;
    let lastError: unknown = null;
    for (const address of order) {
      try {
        const res = await http({
          method,
          url: `http://${address}:${place.port}/girovo-sync/v1/${checked(name)}`,
          token,
          ...(body ? { body: Buffer.from(body).toString('base64') } : {}),
        });
        working = address;
        return res;
      } catch (err) {
        lastError = err;
      }
    }
    // None of its addresses answered: the computer is off, Girovo closed there, another network.
    throw new SyncPlaceError('unreachable', `computer: ${(lastError as Error)?.name || 'no answer'}`);
  }
  return {
    async get(name) {
      const res = await ask('GET', name);
      if (res.status === 404) return null;
      if (res.status !== 200) throw answerError(res.status, 'computer');
      return Buffer.from(res.body ?? '', 'base64');
    },
    async put(name, bytes) {
      const res = await ask('PUT', name, bytes);
      if (res.status !== 200 && res.status !== 204) throw answerError(res.status, 'computer');
    },
    async remove(name) {
      const res = await ask('DELETE', name);
      // 404: gone already. 405: a desktop app from before it removed anything — the bytes stay there, as they did.
      if (res.status !== 200 && res.status !== 204 && res.status !== 404 && res.status !== 405) throw answerError(res.status, 'computer');
    },
  };
}

/**
 * The Tauri desktop's folders, read from disk through its shell
 * (desktop/server/folders.ts): `lan` for the shelf, else a folder's path.
 * The page holds the state folder in memory, which would never see what the
 * phone or a sync tool put there meanwhile.
 */
const shellFolder = (place: string): SyncStore | undefined =>
  (globalThis as { __girovoFolderStore?: (place: string) => SyncStore }).__girovoFolderStore?.(place);

/** The place, as this device reaches it; null where it cannot (a folder on the phone, the Wi-Fi on the iPhone). */
export function storeFor(place: SyncPlace, key: Buffer): SyncStore | null {
  if (place.kind === 'webdav') return webdavStore(place);
  if (place.kind === 'lan' && IS_IOS) return null;
  if (place.kind === 'lan') return IS_ANDROID ? lanStore(place, key) : shellFolder('lan') ?? folderStore(lanHostDir());
  if (place.kind === 'folder' && place.path && !IS_ANDROID) return shellFolder(place.path) ?? folderStore(place.path);
  return null;
}
