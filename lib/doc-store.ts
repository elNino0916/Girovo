// Documents kept on this machine (lib/docs.ts), on disk: the bank's own
// Kontoauszüge and the receipts attached to bookings.
//
// Per login, in STATE_DIR, named by a hash like the vault so the directory
// says nothing about bank or user:
//
//   <base>.docs        the index — every document's description (KeptDoc)
//   <base>.docs.<id>   one document each
//
// All of them sealed with AES-256-GCM under one key from the PIN
// (lib/crypto-box.ts): the index holds the salt, every document is sealed
// with the same one, so the key is derived once a session. Each file has its
// own AAD — the index's, and the document's with its id — so no box can be
// passed off as another. Written atomically, one operation on the index at a
// time (lib/sealed-file.ts). One family of files, so "Gespeicherte Daten
// löschen" and "Gerät vergessen" remove all of it (wipeDocs).
//
// Flat files, not a folder: the phone keeps STATE_DIR's files in memory and
// loads them at start (mobile/shims/fs.ts), so DOC_LIMITS keeps a login's
// documents within what a phone can hold.
//
// A statement the bank hands over is kept by the server itself as it
// arrives (keepStatements): some banks hand each one out once. Should the
// store not open with this PIN, it is held for the session instead, so it is
// at least there to save before the logout — never dropped.
//
// A PIN changed at the bank leaves the store unopenable, as it does the vault,
// and the way out is the vault's (lib/vault.ts resetVault): asked for, never
// done unasked, nothing deleted (resetDocs). The old index is set aside as
// `.bak`, its documents stay where they are, sealed as they were — with the
// old PIN all of it opens again — and a new index begins under this PIN, with
// what the session held taken in. Only once the bank has taken this PIN
// (Session.pinAccepted): a mistyped one on a remembered device would set the
// real store aside and begin one under the typo.
//
// No 'server-only' marker, like vault.ts. Never log a PIN, a document or a
// name — codes and counts only.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ElectronicStatement } from 'lib-fints';
import type { Session } from './session';
import { boxCost, boxSalt, deriveKey, keyCost, newSalt } from './crypto-box.ts';
import { MachineKeyMissing, needsBinding, openBound, parseBound, sealBound } from './machine-key.ts';
import {
  DOC_LIMITS, safeDocName, sanitizeDoc, sniffMime, type AwaitedBooking, type DocMime, type DocsListResponse, type DocsResetResponse,
  type KeptDoc,
} from './docs.ts';
import { msgs } from './i18n/index.ts';
import { moveAside, removeFamily, removeRetrying, serialized, writeFileAtomic } from './sealed-file.ts';
import { STATE_DIR } from './state-store.ts';

const INDEX_AAD = Buffer.from('girovo/docs/index/v1', 'utf8');
const docAad = (id: string) => Buffer.from(`girovo/docs/doc/v1/${id}`, 'utf8');

/** A refusal the route turns into an HTTP status with a message for the user (msgs().docs.server). */
export class DocError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'DocError';
    this.status = status;
  }
}

type Identity = { blz: string; userId: string; pin: string };

function identityOf(s: Session): Identity {
  const cfg = s?.client?.config;
  const blz = s?.meta?.blz;
  if (!cfg?.pin || !cfg.userId || !blz) throw new DocError(msgs().docs.server.unavailable, 409);
  return { blz: String(blz), userId: String(cfg.userId), pin: String(cfg.pin) };
}

/** A login's document files' common name, without directory. */
export function docsBaseName(blz: string, userId: string): string {
  return `${crypto.createHash('sha256').update(`${blz}|${userId}|docs`).digest('hex').slice(0, 32)}.docs`;
}

const indexFile = (id: Pick<Identity, 'blz' | 'userId'>) => path.join(STATE_DIR, docsBaseName(id.blz, id.userId));
const docFile = (index: string, docId: string) => `${index}.${docId}`;

type Unlocked = { file: string; salt: Buffer; key: Buffer };
const unlocked = new WeakMap<Session, Unlocked>();

/** Documents this session could not keep (the store does not open with this PIN): held until the logout. */
const held = new WeakMap<Session, Map<string, { doc: KeptDoc; bytes: Buffer }>>();

/**
 * Sessions whose documents were deleted ("Gespeicherte Daten löschen"):
 * nothing more is written for them until the logout, as the vault keeps
 * nothing more — a receipt is refused, a statement the bank hands over held.
 */
const wiped = new WeakSet<Session>();

type Opened =
  | { status: 'missing' }
  | { status: 'error' }
  | { status: 'ready'; docs: KeptDoc[]; entry: Unlocked };

async function openIndex(s: Session, id: Identity, file: string): Promise<Opened> {
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return { status: 'missing' };
    console.warn('[docs] read failed:', (err as NodeJS.ErrnoException)?.code || 'unknown');
    throw new DocError(msgs().docs.server.read, 500);
  }
  let box;
  try {
    box = parseBound(JSON.parse(raw));
  } catch {
    box = null;
  }
  if (!box) return { status: 'error' };
  const salt = boxSalt(box);
  const cached = unlocked.get(s);
  const key = cached && cached.file === file && cached.salt.equals(salt) && keyCost(cached.key) === boxCost(box) ? cached.key : await deriveKey(id.pin, salt, boxCost(box));
  let parsed: unknown;
  try {
    parsed = JSON.parse(openBound(key, box, INDEX_AAD).toString('utf8'));
  } catch (err) {
    // This computer's secret is not there this run: not the PIN's fault, and nothing to start over.
    if (err instanceof MachineKeyMissing) throw new DocError(msgs().docs.server.read, 503);
    return { status: 'error' }; // another PIN, or an altered file
  }
  const list = Array.isArray((parsed as { docs?: unknown })?.docs) ? (parsed as { docs: unknown[] }).docs : [];
  const docs = list.map(sanitizeDoc).filter((d): d is KeptDoc => !!d);
  const entry = { file, salt, key };
  // From before the key took this computer's secret: sealed again, bound (lib/machine-key.ts).
  if (needsBinding(box)) await rebind(entry, docs).catch(() => { /* the next opening tries again */ });
  return { status: 'ready', docs, entry };
}

/**
 * Every document, then the index, under the bound key. The index last: while
 * it is unbound the next opening comes here again, and a document already
 * bound is left as it is.
 */
async function rebind(entry: Unlocked, docs: readonly KeptDoc[]): Promise<void> {
  for (const doc of docs) {
    const at = docFile(entry.file, doc.id);
    let box;
    try {
      box = parseBound(JSON.parse(await fs.promises.readFile(at, 'utf8') as string));
    } catch {
      continue; // gone or unreadable: readDoc says so
    }
    if (!box || !needsBinding(box)) continue;
    const bytes = openBound(entry.key, box, docAad(doc.id));
    await writeFileAtomic(at, JSON.stringify(sealBound(entry.key, entry.salt, bytes, docAad(doc.id))));
  }
  await writeIndex(entry, [...docs]);
}

async function writeIndex(entry: Unlocked, docs: KeptDoc[]): Promise<void> {
  const plaintext = Buffer.from(JSON.stringify({ v: 1, docs }), 'utf8');
  try {
    await writeFileAtomic(entry.file, JSON.stringify(sealBound(entry.key, entry.salt, plaintext, INDEX_AAD)));
  } catch (err) {
    console.warn('[docs] write failed:', (err as NodeJS.ErrnoException)?.code || 'unknown');
    throw new DocError(msgs().docs.server.write, 500);
  }
}

/** The index, opened (or begun) under this session's key; a store this PIN cannot open refuses (409). */
async function ready(s: Session, id: Identity, file: string): Promise<{ docs: KeptDoc[]; entry: Unlocked }> {
  const opened = await openIndex(s, id, file);
  if (opened.status === 'error') {
    unlocked.delete(s);
    throw new DocError(msgs().docs.server.locked, 409);
  }
  if (opened.status === 'ready') {
    unlocked.set(s, opened.entry);
    return opened;
  }
  const salt = newSalt();
  const entry = { file, salt, key: await deriveKey(id.pin, salt) };
  unlocked.set(s, entry);
  return { docs: [], entry };
}

const heldOf = (s: Session) => {
  let m = held.get(s);
  if (!m) held.set(s, (m = new Map()));
  return m;
};

const newId = () => crypto.randomBytes(16).toString('hex');

// ---------------------------------------------------------------------------
// Operations (one per /api/docs op)
// ---------------------------------------------------------------------------

/**
 * Every document of the login, the session's held ones included. `locked`:
 * the store does not open with this PIN — what is listed is only what this
 * session holds. `resettable`: locked, and the bank has taken this PIN, so
 * resetDocs may begin anew.
 */
export async function listDocs(s: Session): Promise<DocsListResponse> {
  const id = identityOf(s);
  const file = indexFile(id);
  const extra = [...heldOf(s).values()].map((h) => h.doc);
  return serialized(file, async () => {
    const opened = await openIndex(s, id, file);
    if (opened.status === 'error') {
      unlocked.delete(s);
      return { docs: extra, locked: true, resettable: s.pinAccepted === true };
    }
    if (opened.status === 'ready') unlocked.set(s, opened.entry);
    return { docs: [...(opened.status === 'ready' ? opened.docs : []), ...extra], locked: false, resettable: false };
  });
}

/** One document and its bytes. */
export async function readDoc(s: Session, docId: string): Promise<{ doc: KeptDoc; bytes: Buffer }> {
  const h = heldOf(s).get(docId);
  if (h) return h;
  const id = identityOf(s);
  const file = indexFile(id);
  return serialized(file, async () => {
    const { docs, entry } = await ready(s, id, file);
    const doc = docs.find((d) => d.id === docId);
    if (!doc) throw new DocError(msgs().docs.server.gone, 404);
    try {
      const box = parseBound(JSON.parse(await fs.promises.readFile(docFile(file, docId), 'utf8') as string));
      if (!box) throw new Error('format');
      return { doc, bytes: openBound(entry.key, box, docAad(docId)) };
    } catch (err) {
      console.warn('[docs] document unreadable:', (err as NodeJS.ErrnoException)?.code || 'format');
      throw new DocError(msgs().docs.server.gone, 404);
    }
  });
}

/**
 * Keeps one document: refused when it is too large, or the login's documents
 * would be. `addedAt` is now, unless a restored one brings its own.
 */
async function add(s: Session, meta: Omit<KeptDoc, 'id' | 'size' | 'addedAt'>, bytes: Buffer, addedAt?: string): Promise<KeptDoc> {
  if (wiped.has(s)) throw new DocError(msgs().docs.server.wiped, 409);
  if (bytes.length > DOC_LIMITS.bytes) throw new DocError(msgs().docs.server.tooLarge, 413);
  const id = identityOf(s);
  const file = indexFile(id);
  return serialized(file, async () => {
    const { docs, entry } = await ready(s, id, file);
    const total = docs.reduce((n, d) => n + d.size, 0);
    if (docs.length >= DOC_LIMITS.count || total + bytes.length > DOC_LIMITS.total) {
      throw new DocError(msgs().docs.server.full, 413);
    }
    const doc = sanitizeDoc({ ...meta, id: newId(), size: bytes.length, addedAt: addedAt ?? new Date().toISOString() });
    if (!doc) throw new DocError(msgs().docs.server.format, 400);
    try {
      await writeFileAtomic(docFile(file, doc.id), JSON.stringify(sealBound(entry.key, entry.salt, bytes, docAad(doc.id))));
    } catch (err) {
      console.warn('[docs] write failed:', (err as NodeJS.ErrnoException)?.code || 'unknown');
      throw new DocError(msgs().docs.server.write, 500);
    }
    await writeIndex(entry, [...docs, doc]);
    return doc;
  });
}

/**
 * A receipt the user attaches: to a booking (`tx`), or to an order not
 * booked yet (`awaiting`). The bytes decide what it is, not the name.
 */
export async function addReceipt(s: Session, input: {
  name: string; data: Buffer; accountNumber: string | null; tx: string | null; awaiting: AwaitedBooking | null;
}): Promise<KeptDoc> {
  const mime = sniffMime(input.data);
  if (!mime) throw new DocError(msgs().docs.server.notADocument, 415);
  return add(s, {
    kind: 'receipt', mime, name: input.name, accountNumber: input.accountNumber,
    tx: input.tx, awaiting: input.tx ? null : input.awaiting,
  }, input.data);
}

/** Attaches a waiting receipt to its booking, or moves one to another booking. */
export async function linkReceipt(s: Session, docId: string, tx: string, accountNumber: string | null): Promise<KeptDoc> {
  const id = identityOf(s);
  const file = indexFile(id);
  return serialized(file, async () => {
    const { docs, entry } = await ready(s, id, file);
    const at = docs.findIndex((d) => d.id === docId && d.kind === 'receipt');
    if (at < 0) throw new DocError(msgs().docs.server.gone, 404);
    const doc = sanitizeDoc({ ...docs[at], tx, awaiting: null, accountNumber: accountNumber ?? docs[at].accountNumber });
    if (!doc) throw new DocError(msgs().docs.server.format, 400);
    const next = docs.slice();
    next[at] = doc;
    await writeIndex(entry, next);
    return doc;
  });
}

/** Removes one document, its file with it. */
export async function removeDoc(s: Session, docId: string): Promise<void> {
  if (heldOf(s).delete(docId)) return;
  const id = identityOf(s);
  const file = indexFile(id);
  return serialized(file, async () => {
    const { docs, entry } = await ready(s, id, file);
    if (!docs.some((d) => d.id === docId)) return;
    await writeIndex(entry, docs.filter((d) => d.id !== docId));
    try {
      await removeRetrying(docFile(file, docId));
    } catch (err) {
      // The index no longer names it; the file goes with the next wipe.
      console.warn('[docs] could not delete a document file:', (err as NodeJS.ErrnoException)?.code || 'unknown');
    }
  });
}

/**
 * Removes every document of the login from this machine, and the index: one
 * file family (removeFamily). Needs no PIN — an unreadable store is the one
 * most worth removing. Nothing more is written for the session afterwards
 * (`wiped`). Returns how many files went.
 */
export async function wipeDocs(s: Session): Promise<number> {
  const blz = s?.meta?.blz;
  const userId = s?.client?.config?.userId;
  if (!blz || !userId) throw new DocError(msgs().docs.server.unavailable, 409);
  wiped.add(s);
  try {
    return await wipeFamily(String(blz), String(userId), () => {
      unlocked.delete(s);
      held.delete(s);
    });
  } catch (err) {
    // Not deleted, or not all of it: the session goes on keeping documents.
    wiped.delete(s);
    throw err;
  }
}

/**
 * A wipe that failed as a whole after this session's documents went (another
 * bank's files, the vault — lib/wipe-saved.ts): the saved data goes on being
 * saved, so documents are kept again too.
 */
export function resumeDocs(s: Session): void {
  wiped.delete(s);
}

/**
 * The same for a login known by its name alone: a further bank of the view
 * that is not logged in now, named by the primary login's own vault
 * (lib/wipe-saved.ts) — never by a request.
 */
export function wipeDocsOf(login: { blz: string; userId: string }): Promise<number> {
  return wipeFamily(login.blz, login.userId, () => {});
}

async function wipeFamily(blz: string, userId: string, forget: () => void): Promise<number> {
  const stem = docsBaseName(blz, userId);
  const file = path.join(STATE_DIR, stem);
  return serialized(file, async () => {
    forget();
    let removed: number;
    let failed: number;
    try {
      ({ removed, failed } = await removeFamily(STATE_DIR, stem, (code) => {
        console.warn('[docs] wipe: could not delete a file:', code);
      }));
    } catch (err) {
      console.warn('[docs] wipe: cannot list the state directory:', (err as NodeJS.ErrnoException)?.code || 'unknown');
      throw new DocError(msgs().docs.server.write, 500);
    }
    if (failed) throw new DocError(msgs().docs.server.write, 500);
    return removed;
  });
}

/**
 * Starts the documents over once the store does not open with this PIN (it
 * was changed at the bank) and the bank has taken this PIN — refused (409)
 * before that —, as resetVault does the vault: the old index is
 * set aside (moveAside: `.bak`, never over an earlier one), the documents it
 * names stay beside it as they were sealed — all of it opens again with the
 * old PIN, and "Gespeicherte Daten löschen" takes it (wipeDocs) — and a new,
 * empty index begins under this PIN. What the session held because the store
 * would not take it (keepStatements) goes in, as far as DOC_LIMITS allow; the
 * rest stays held. A store that opens, or none yet, is left as it is
 * (`reset: false`). The only path that replaces an index this PIN cannot open.
 */
export async function resetDocs(s: Session): Promise<DocsResetResponse> {
  const id = identityOf(s);
  const file = indexFile(id);
  return serialized(file, async (): Promise<DocsResetResponse> => {
    const holding = heldOf(s);
    const stillHeld = () => [...holding.values()].map((h) => h.doc);
    const opened = await openIndex(s, id, file);
    if (opened.status === 'ready') {
      unlocked.set(s, opened.entry);
      return { docs: [...opened.docs, ...stillHeld()], locked: false, resettable: false, reset: false };
    }
    if (opened.status === 'missing') return { docs: stillHeld(), locked: false, resettable: false, reset: false };
    // A PIN the bank has not taken may be a typo: setting the real store
    // aside under it would leave the documents only in the backup.
    if (s.pinAccepted !== true) throw new DocError(msgs().docs.server.notYet, 409);
    unlocked.delete(s);
    try {
      await moveAside(file);
    } catch (err) {
      console.warn('[docs] could not move the old index aside:', (err as NodeJS.ErrnoException)?.code || 'unknown');
      throw new DocError(msgs().docs.server.write, 500);
    }
    const salt = newSalt();
    const entry: Unlocked = { file, salt, key: await deriveKey(id.pin, salt) };
    const kept: KeptDoc[] = [];
    let total = 0;
    for (const [docId, h] of holding) {
      if (kept.length >= DOC_LIMITS.count || total + h.bytes.length > DOC_LIMITS.total) continue;
      try {
        await writeFileAtomic(docFile(file, docId), JSON.stringify(sealBound(entry.key, salt, h.bytes, docAad(docId))));
      } catch (err) {
        // Still held, to be saved before the logout.
        console.warn('[docs] reset: could not keep a held document:', (err as NodeJS.ErrnoException)?.code || 'unknown');
        continue;
      }
      kept.push(h.doc);
      total += h.bytes.length;
    }
    await writeIndex(entry, kept);
    for (const doc of kept) holding.delete(doc.id);
    unlocked.set(s, entry);
    console.log(`[docs] reset; previous index kept as backup (blz=${id.blz})`);
    return { docs: [...kept, ...stillHeld()], locked: false, resettable: false, reset: true };
  });
}

// ---------------------------------------------------------------------------
// The bank's statements
// ---------------------------------------------------------------------------

const isoDay = (d: Date | undefined) => (d instanceof Date && !Number.isNaN(d.getTime())
  ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  : null);

/** The statement's file type: by its bytes, else by the format the bank named (1 MT940, 3 PDF). */
function statementMime(st: ElectronicStatement, bytes: Buffer): DocMime {
  return sniffMime(bytes) ?? (st.format === '1' ? 'text/plain' : 'application/pdf');
}

/**
 * Keeps what the bank handed out for `accountNumber`, each statement once: one
 * the index already has (same account, year and number — or, unnumbered, the
 * same days and size) is not kept again. Answers what was new. Held for the
 * session instead where the store cannot take it.
 */
export async function keepStatements(s: Session, accountNumber: string, statements: ElectronicStatement[]): Promise<{ added: KeptDoc[]; held: boolean }> {
  const added: KeptDoc[] = [];
  let heldAny = false;
  let known: KeptDoc[];
  try {
    known = (await listDocs(s)).docs;
  } catch {
    known = [];
  }
  for (const st of statements) {
    const bytes = Buffer.from(st.document ?? new Uint8Array());
    if (!bytes.length) continue;
    const mime = statementMime(st, bytes);
    const meta = {
      kind: 'statement' as const,
      mime,
      accountNumber,
      number: Number.isInteger(st.number) ? st.number! : null,
      year: Number.isInteger(st.year) ? st.year! : null,
      from: isoDay(st.from),
      to: isoDay(st.to),
      date: isoDay(st.date),
    };
    const same = known.some((d) => d.kind === 'statement' && d.accountNumber === accountNumber && (
      meta.number != null && meta.year != null
        ? d.number === meta.number && d.year === meta.year
        : d.from === meta.from && d.to === meta.to && d.date === meta.date && d.size === bytes.length
    ));
    if (same) continue;
    const word = msgs().docs.fileName.statement;
    const name = safeDocName(
      meta.number != null && meta.year != null ? `${word} ${meta.year}-${String(meta.number).padStart(3, '0')}` : `${word} ${meta.date ?? meta.to ?? ''}`,
      mime, word,
    );
    let doc: KeptDoc;
    try {
      doc = await add(s, { ...meta, name }, bytes);
    } catch (err) {
      if (!(err instanceof DocError)) throw err;
      // Not lost: held for this session, to be saved before the logout.
      const kept = sanitizeDoc({ ...meta, name, id: newId(), size: bytes.length, addedAt: new Date().toISOString() });
      if (!kept) continue;
      heldOf(s).set(kept.id, { doc: kept, bytes });
      doc = kept;
      heldAny = true;
    }
    known.push(doc);
    added.push(doc);
  }
  return { added, held: heldAny };
}

// ---------------------------------------------------------------------------
// Backup and restore (lib/backup.ts)
// ---------------------------------------------------------------------------

/** Every document of the login with its bytes — what a backup carries. One that cannot be read is left out and counted. */
export async function exportDocs(s: Session): Promise<{ docs: { doc: KeptDoc; bytes: Buffer }[]; unreadable: number }> {
  const { docs, locked } = await listDocs(s);
  if (locked) throw new DocError(msgs().docs.server.locked, 409);
  const out: { doc: KeptDoc; bytes: Buffer }[] = [];
  let unreadable = 0;
  for (const doc of docs) {
    try {
      out.push(await readDoc(s, doc.id));
    } catch {
      unreadable++;
    }
  }
  return { docs: out, unreadable };
}

/** Whether `a` and `b` are the same document: a statement by its account, year and number, anything else by what it is and its size. */
function sameDoc(a: KeptDoc, b: KeptDoc): boolean {
  if (a.kind !== b.kind || a.size !== b.size || a.accountNumber !== b.accountNumber) return false;
  if (a.kind === 'statement') {
    return a.number != null && a.year != null
      ? a.number === b.number && a.year === b.year
      : a.from === b.from && a.to === b.to && a.date === b.date;
  }
  return a.name === b.name && (a.tx ?? null) === (b.tx ?? null);
}

/**
 * Keeps the documents of a backup that the login does not have yet, each
 * sealed anew under this PIN with a new id. Answers how many were added and
 * how many did not fit (DOC_LIMITS).
 */
export async function restoreDocs(s: Session, items: readonly { doc: KeptDoc; bytes: Buffer }[]): Promise<{ added: number; full: number }> {
  let known = (await listDocs(s)).docs;
  let added = 0;
  let full = 0;
  for (const { doc, bytes } of items) {
    if (bytes.length !== doc.size || known.some((k) => sameDoc(k, doc))) continue;
    const { id: _id, size: _size, addedAt, ...meta } = doc;
    try {
      const kept = await add(s, meta, bytes, addedAt);
      known = [...known, kept];
      added++;
    } catch (err) {
      if (err instanceof DocError && err.status === 413) {
        full++;
        continue;
      }
      throw err;
    }
  }
  return { added, full };
}
