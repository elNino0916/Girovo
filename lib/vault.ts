// The personal-data vault.
//
// What the user tells the app about their own money — the names they give
// their accounts, the people they pay regularly (IBANs included), how they file
// their bookings — has to survive a restart, but must not sit in plaintext on
// disk or in localStorage (which the desktop build wipes on every start
// anyway). So it is sealed like the device profile: AES-256-GCM under a key
// derived from the PIN (lib/crypto-box.ts), in the same STATE_DIR. It follows
// that the vault only exists while you are logged in.
//
// Where it differs from the device profile, and why:
//   - The derived key is cached per session and the file keeps its salt across
//     saves (every save still gets a fresh IV). The client saves after each
//     rename or category change, and scrypt is slow on purpose.
//   - Writes are atomic (tmp + fsync + rename). This file is the only copy of
//     what the user typed in; a torn write would lose all of it, where a torn
//     device profile merely costs one TAN.
//   - An unreadable file is never overwritten implicitly. A save that cannot
//     open the existing file is refused; only an explicit reset moves it aside
//     to .bak. A PIN change at the bank therefore costs a reset, not the data —
//     the old file still opens with the old PIN.
//   - Deleting is explicit too, and complete: wipeVault removes the file
//     together with every backup, because each of them can be tried against
//     PINs offline by whoever has the machine next.
//   - Everything is sanitised on the way in *and* out. Every future version of
//     the client shares this store, and a shape it doesn't know must never
//     reach a view.
//   - The log of sent transfers (lib/sent-orders.ts) only keeps two weeks:
//     older entries are dropped whenever the vault is read or written.
//
// No 'server-only' marker: like state-store.ts it needs node:fs, which already
// keeps it out of any client bundle, and leaving the marker off lets
// `node --test` exercise the real file round trip (lib/vault.test.ts).
//
// Never log vault contents or the PIN — not even on an error path.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeFolded, sanitizeOwnGroups } from './account-groups.ts';
import { isGrouping, sanitizeAccountOrder } from './account-overview.ts';
import { mergeAskConversations, sanitizeAskConversations } from './ask-saved.ts';
import { isAskLength, isAskTone } from './ask-style-fields.ts';
import { isRecord } from './guards.ts';
import { mergeAiNames, sanitizeAiNames } from './ai-names-store.ts';
import { sanitizeClosedNotes } from './ask-notes-line.ts';
import { sanitizeApiGrants, sanitizeApiLog } from './api/grants.ts';
import { sanitizeContractNames, sanitizeNoticed, sanitizeReminders } from './contract-watch.ts';
import { mergedModuleData, sanitizeModuleData } from './module-store.ts';
import { sanitizeManual, sanitizeManualDays } from './manual-contracts.ts';
import { sanitizeKeptBalances, sanitizeNetWorth } from './kept-balances.ts';
import type { TransferTemplate, VaultData, VaultGetResponse, VaultPutResponse } from './app-types.ts';
import type { CategoryId } from './categories.ts';
import type { SealedBox } from './crypto-box.ts';
import type { Session } from './session';
import { EMPTY_VAULT } from './app-types.ts';
import { OWN_PICTURE, isAvatarChoice, isAvatarImage } from './avatars.ts';
import { sanitizeBudgets } from './budgets.ts';
import { withoutMovedLegacy } from './booking-keys.ts';
import { boxCost, boxSalt, deriveKey, keyCost, newSalt } from './crypto-box.ts';
import { MachineKeyMissing, needsBinding, openBound, parseBound, sealBound } from './machine-key.ts';
import { msgs } from './i18n/index.ts';
import { sanitizeNotes } from './notes.ts';
import { sanitizeLinkedBanks } from './linked-banks.ts';
import { sanitizeGoals } from './savings-goal.ts';
import { moveAside, removeFamily, serialized, writeFileAtomic } from './sealed-file.ts';
import { isProfileOpen, ProfileError, profileFile, profileKey, profileVault, saveProfileVault } from './profile.ts';
import { sanitizeSentOrders } from './sent-orders.ts';
import { sanitizeSplitRequests, splitRequestId } from './split-requests.ts';
import { categoryValidator, sanitizeCustomCategories, sanitizeSplits } from './splits.ts';
import { STATE_DIR } from './state-store.ts';

/**
 * Caps applied by sanitizeVault. Generous for a person, tight for a runaway
 * client: the byte ceiling is on the plaintext JSON, and the counts keep a
 * vault well under it in practice. Budgets and notes keep their own caps
 * beside their rules (lib/budgets.ts, lib/notes.ts NOTE_LIMITS).
 */
export const VAULT_LIMITS = {
  bytes: 512 * 1024,
  templates: 200,
  aliases: 50,
  rules: 5000,
  txCategories: 5000,
  dismissed: 500,
  // String lengths in characters. name/purpose/iban are the SEPA field limits.
  label: 60,
  name: 70,
  iban: 34,
  purpose: 140,
  amount: 20,
  alias: 60,
  templateId: 64,
  accountKey: 64,
  key: 200,
};

/** The route reads at most this much — room for a full vault plus fields sanitizeVault will drop. */
export const VAULT_REQUEST_MAX_BYTES = 2 * VAULT_LIMITS.bytes;

// A sealed file is base64 of the plaintext (4/3) plus a small envelope.
const FILE_MAX_BYTES = Math.ceil((VAULT_LIMITS.bytes * 4) / 3) + 4096;

// Binds the ciphertext to its purpose, so no other box sealed under a key from
// the same PIN (the device profile, say) can be passed off as a vault. It
// keeps the app's old name: every vault on disk was sealed with exactly these
// bytes, and a different string would make all of them unreadable.
const AAD = Buffer.from('sooskasse-fints/vault/v1', 'utf8');

/**
 * A refusal the route turns into an HTTP status with a message for the user —
 * msgs().provider.vault, in the language of the request that ran into it.
 */
export class VaultError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'VaultError';
    this.status = status;
  }
}

// ---------------------------------------------------------------------------
// Sanitisation
// ---------------------------------------------------------------------------

// C0/C1 controls and the Unicode line/paragraph separators: none belongs in a
// one-line label, and a stray one breaks a SEPA field or a CSV cell later on.
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g;
const HAS_CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** A one-line string, clipped to `max` characters ('' for anything else). */
function text(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  const s = v.replace(CONTROLS, ' ').replace(/\s+/g, ' ').trim();
  // Clip by code point, so an emoji at the boundary is not cut into a lone surrogate.
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('').trimEnd() : s;
}

/**
 * Whether `k` can serve as a map key. Keys are never clipped — a shortened key
 * is a different key — they are refused.
 */
const keyOk = (k: unknown, max: number): k is string =>
  typeof k === 'string' && k.length > 0 && k.length <= max && k !== '__proto__' && !HAS_CONTROL.test(k);

function iso(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 40) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
}

/**
 * The IBAN without spaces, if it is one. Mirrors validateIban() in
 * fints-sepa.ts; kept local so this module loads under `node --test` without
 * pulling in lib-fints.
 */
function ibanOf(v: unknown): string | null {
  const iban = typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : '';
  if (iban.length > VAULT_LIMITS.iban || !/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return null;
  if (iban.startsWith('DE') && iban.length !== 22) return null;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const digits = ch >= '0' && ch <= '9' ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) rem = (rem * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return rem === 1 ? iban : null;
}

function template(v: unknown): TransferTemplate | null {
  if (!isRecord(v)) return null;
  if (!keyOk(v.id, VAULT_LIMITS.templateId)) return null;
  const name = text(v.name, VAULT_LIMITS.name);
  const iban = ibanOf(v.iban);
  // A template without a payee is nothing to transfer to.
  if (!name || !iban) return null;
  const t: TransferTemplate = {
    id: v.id,
    label: text(v.label, VAULT_LIMITS.label) || text(name, VAULT_LIMITS.label),
    name,
    iban,
    createdAt: iso(v.createdAt) ?? EMPTY_VAULT.updatedAt,
  };
  // An amount is never clipped (that would change its value) — dropped instead.
  const amount = text(v.amount, Number.MAX_SAFE_INTEGER);
  if (amount && Array.from(amount).length <= VAULT_LIMITS.amount && /\d/.test(amount)) t.amount = amount;
  const purpose = text(v.purpose, VAULT_LIMITS.purpose);
  if (purpose) t.purpose = purpose;
  if (typeof v.instant === 'boolean') t.instant = v.instant;
  const lastUsedAt = iso(v.lastUsedAt);
  if (lastUsedAt) t.lastUsedAt = lastUsedAt;
  return t;
}

function templates(v: unknown): TransferTemplate[] {
  const seen = new Set<string>();
  const out: TransferTemplate[] = [];
  for (const raw of Array.isArray(v) ? v : []) {
    const t = template(raw);
    if (!t || seen.has(t.id)) continue;
    seen.add(t.id);
    out.push(t);
  }
  if (out.length <= VAULT_LIMITS.templates) return out;
  // Over the cap, the least recently used go — in the client's own order.
  const recency = (t: TransferTemplate) => Math.max(Date.parse(t.lastUsedAt ?? '') || 0, Date.parse(t.createdAt) || 0);
  const keep = new Set([...out].sort((a, b) => recency(b) - recency(a)).slice(0, VAULT_LIMITS.templates));
  return out.filter((t) => keep.has(t));
}

/**
 * A string-keyed map, filtered entry by entry. Over the cap the *last*
 * entries survive: the client adds a new decision by spreading it onto the
 * end, so those are the newest. (JS orders digit-only keys — account numbers —
 * numerically instead; for aliases the cap is a backstop, never reached by a
 * real login's handful of accounts.)
 */
function capMap<V>(v: unknown, max: number, keyMax: number, value: (raw: unknown, key: string) => V | null): Record<string, V> {
  const entries: [string, V][] = [];
  if (isRecord(v)) {
    for (const [k, raw] of Object.entries(v)) {
      if (!keyOk(k, keyMax)) continue;
      const val = value(raw, k);
      if (val !== null) entries.push([k, val]);
    }
  }
  const out: Record<string, V> = {};
  for (const [k, val] of entries.slice(-max)) out[k] = val;
  return out;
}

/**
 * The vault as this server version understands it, or null when `input` is not
 * a vault at all (wrong type or version). Unknown keys are dropped, strings
 * clipped, IBANs and category ids validated, collections capped, sent orders
 * older than two weeks (at `now`) pruned. A vault from before budgets, notes,
 * own categories or splits existed reads as one without any.
 */
export function sanitizeVault(input: unknown, now = Date.now()): VaultData | null {
  if (!isRecord(input) || input.version !== 1) return null;
  // A category id is valid when it is the app's or one of this file's own
  // categories — never by what another login on this process registered.
  const customCategories = sanitizeCustomCategories(input.customCategories);
  const known = categoryValidator(customCategories);
  const category = (raw: unknown): CategoryId | null => (known(raw) ? raw : null);
  const dismissed = Array.isArray(input.dismissedRecurring)
    ? [...new Set(input.dismissedRecurring.filter((d): d is string => keyOk(d, VAULT_LIMITS.key)))]
    : [];
  // BLZ, name and login name of each further bank in the view — whatever
  // else an entry carries (a PIN, say) never reaches the file.
  const linkedBanks = sanitizeLinkedBanks(input.linkedBanks);
  const goals = sanitizeGoals(input.goals);
  const splitRequests = sanitizeSplitRequests(input.splitRequests);
  const accountOrder = sanitizeAccountOrder(input.accountOrder, VAULT_LIMITS.accountKey);
  const accountsHidden = sanitizeAccountOrder(input.accountsHidden, VAULT_LIMITS.accountKey);
  // Girovo Next's own groups (lib/account-groups.ts): ids, names and account keys within their caps.
  const accountGroups = sanitizeOwnGroups(input.accountGroups, VAULT_LIMITS.accountKey);
  const accountGroupsFolded = sanitizeFolded(input.accountGroupsFolded, accountGroups);
  // Switched off, nothing of them is kept, whatever the file says.
  const keepBalances = input.keepBalances !== false;
  const keptBalances = keepBalances ? sanitizeKeptBalances(input.keptBalances, VAULT_LIMITS.accountKey) : {};
  const netWorth = keepBalances ? sanitizeNetWorth(input.netWorth) : [];
  // Girovo AI's conversations (lib/ask-saved.ts): known readings only, strings clipped, the newest within the caps.
  const askConversations = sanitizeAskConversations(input.askConversations, known);
  return {
    version: 1,
    templates: templates(input.templates),
    aliases: capMap(input.aliases, VAULT_LIMITS.aliases, VAULT_LIMITS.accountKey, (raw) => text(raw, VAULT_LIMITS.alias) || null),
    // counterpartyKey() always carries one of these prefixes (lib/categories.ts).
    categoryRules: capMap(input.categoryRules, VAULT_LIMITS.rules, VAULT_LIMITS.key, (raw, k) =>
      /^(cred|iban|name):/.test(k) ? category(raw) : null),
    txCategories: capMap(input.txCategories, VAULT_LIMITS.txCategories, VAULT_LIMITS.key, category),
    customCategories,
    // Two to ten shares each, whole cents, known categories (lib/splits.ts).
    splits: sanitizeSplits(input.splits, known),
    dismissedRecurring: dismissed.slice(-VAULT_LIMITS.dismissed),
    // A real date, a lead on offer, a name each (lib/contract-watch.ts).
    ...(sanitizeReminders(input.contractReminders) ? { contractReminders: sanitizeReminders(input.contractReminders) } : {}),
    ...(sanitizeContractNames(input.contractNames) ? { contractNames: sanitizeContractNames(input.contractNames) } : {}),
    ...(sanitizeManual(input.manualContracts) ? { manualContracts: sanitizeManual(input.manualContracts) } : {}),
    ...(sanitizeManualDays(input.manualDays) ? { manualDays: sanitizeManualDays(input.manualDays) } : {}),
    // Texts under "<module id>/<key>", within what a module may keep (lib/module-store.ts).
    ...(sanitizeModuleData(input.moduleData) ? { moduleData: sanitizeModuleData(input.moduleData) } : {}),
    ...(sanitizeNoticed(input.noticedContracts) ? { noticedContracts: sanitizeNoticed(input.noticedContracts) } : {}),
    // Spending categories only, whole cents (lib/budgets.ts).
    budgets: sanitizeBudgets(input.budgets, customCategories),
    // One line each, at most 280 characters, the newest within the caps (lib/notes.ts).
    notes: sanitizeNotes(input.notes),
    sentOrders: sanitizeSentOrders(input.sentOrders, now),
    // The own picture only with a picture to show: a choice that names nothing is the initials.
    ...(isAvatarChoice(input.avatar) && (input.avatar !== OWN_PICTURE || isAvatarImage(input.avatarImage))
      ? { avatar: input.avatar }
      : {}),
    ...(isAvatarImage(input.avatarImage) ? { avatarImage: input.avatarImage } : {}),
    ...(linkedBanks.length ? { linkedBanks } : {}),
    // Keeping the Umsätze on this computer (lib/history-store.ts) is off
    // unless the vault says so in so many words: a true, nothing else.
    ...(input.keepBookings === true ? { keepBookings: true as const } : {}),
    // One goal per savings account, well formed and within the caps (lib/savings-goal.ts).
    ...(goals.length ? { goals } : {}),
    // Aufteilen's requests, one per booking and person, within the caps (lib/split-requests.ts).
    ...(splitRequests.length ? { splitRequests } : {}),
    // "Konten anordnen" (lib/account-overview.ts): account keys each once, and one of the three groupings.
    ...(accountOrder.length ? { accountOrder } : {}),
    ...(isGrouping(input.accountGrouping) ? { accountGrouping: input.accountGrouping } : {}),
    // "Eigene": the groups (an empty list stays one), whether it is chosen, and the folded groups.
    ...(accountGroups ? { accountGroups } : {}),
    ...(input.accountGroupsOn === true ? { accountGroupsOn: true as const } : {}),
    ...(accountGroupsFolded.length ? { accountGroupsFolded } : {}),
    // Konten als Ebenen: the accounts unticked in the desktop's sidebar, each once.
    ...(accountsHidden.length ? { accountsHidden } : {}),
    // The last balances and the daily figures (lib/kept-balances.ts), unless switched off.
    ...(Object.keys(keptBalances).length ? { keptBalances } : {}),
    ...(netWorth.length ? { netWorth } : {}),
    ...(keepBalances ? {} : { keepBalances: false as const }),
    // Girovo Next: asking switched off, and its sheet seen once.
    ...(input.askOff === true ? { askOff: true as const } : {}),
    ...(input.askIntroSeen === true ? { askIntroSeen: true as const } : {}),
    // Girovo AI's answer style (lib/ask-style.ts): each only while it is not the default.
    ...(isAskTone(input.askTone) && input.askTone !== 'friendly' ? { askTone: input.askTone } : {}),
    ...(isAskLength(input.askLength) && input.askLength !== 'short' ? { askLength: input.askLength } : {}),
    ...(input.askNameOff === true ? { askNameOff: true as const } : {}),
    ...(askConversations.length ? { askConversations } : {}),
    // Girovo AI's cleaned names on the desktop (lib/ai-names-store.ts): the switch, and the names within their cap.
    ...(input.aiNamesOn === true ? { aiNamesOn: true as const } : {}),
    ...(sanitizeAiNames(input.aiNames) ? { aiNames: sanitizeAiNames(input.aiNames)! } : {}),
    // Girovo AI's notes closed on the desktop Übersicht's line (lib/ask-notes-line.ts): keys, the newest within the cap.
    ...(sanitizeClosedNotes(input.aiNotesClosed) ? { aiNotesClosed: sanitizeClosedNotes(input.aiNotesClosed)! } : {}),
    // The Girovo API (lib/api/grants.ts): the switch, the apps allowed and the Verlauf, well formed and within their caps.
    ...(input.apiOn === true ? { apiOn: true as const } : {}),
    ...(sanitizeApiGrants(input.apiGrants).length ? { apiGrants: sanitizeApiGrants(input.apiGrants) } : {}),
    ...(sanitizeApiLog(input.apiLog).length ? { apiLog: sanitizeApiLog(input.apiLog) } : {}),
    updatedAt: iso(input.updatedAt) ?? EMPTY_VAULT.updatedAt,
  };
}

// ---------------------------------------------------------------------------
// Files and keys
// ---------------------------------------------------------------------------

type Identity = { blz: string; userId: string; pin: string };

/** What a session's vault is keyed by. The PIN is held by lib-fints' config, in memory only. */
function identityOf(s: Session): Identity {
  const cfg = s?.client?.config;
  const blz = s?.meta?.blz;
  if (!cfg?.pin || !cfg.userId || !blz) throw new VaultError(msgs().provider.vault.unavailable, 409);
  return { blz: String(blz), userId: String(cfg.userId), pin: String(cfg.pin) };
}

// Named by a hash like the device profile, so the directory listing says
// nothing about which bank or user it belongs to.
/** A login's vault file name without directory or extension; its backups share it. */
export function vaultBaseName(blz: string, userId: string): string {
  return crypto.createHash('sha256').update(`${blz}|${userId}|vault`).digest('hex').slice(0, 32);
}

function vaultFile(id: Pick<Identity, 'blz' | 'userId'>): string {
  return path.join(STATE_DIR, `${vaultBaseName(id.blz, id.userId)}.vault`);
}

/** A key that has opened (or created) the file at `file`. */
type Unlocked = { file: string; salt: Buffer; key: Buffer };

// Keyed by the session object, so the key goes with the session: logout, the
// idle sweeper or a hot reload drop it without any bookkeeping here.
const unlocked = new WeakMap<Session, Unlocked>();

/**
 * The key this session's vault opened with, and its salt — for what is kept
 * beside the vault under the same key (lib/sync-meta.ts) — with the vault's
 * file name. Null until the vault was loaded or saved this session.
 */
export function vaultKeyOf(s: Session): { key: Buffer; salt: Buffer; base: string } | null {
  // Girovo 7: with the profile open, what is kept beside the vault is kept beside the profile.
  if (isProfileOpen()) return profileKey();
  const entry = unlocked.get(s);
  if (!entry) return null;
  return { key: entry.key, salt: entry.salt, base: path.basename(entry.file, '.vault') };
}

// One operation per file at a time (serialized, lib/sealed-file.ts): the
// client debounces its saves, but a save can still overlap a reset, or a
// second window of the same login.

type Sealed = { kind: 'missing' } | { kind: 'corrupt' } | { kind: 'sealed'; box: SealedBox };

function readSealed(file: string): Sealed {
  let raw: string;
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > FILE_MAX_BYTES) return { kind: 'corrupt' };
    raw = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return { kind: 'missing' };
    console.warn('[vault] read failed:', (err as NodeJS.ErrnoException)?.code || 'unknown');
    throw new VaultError(msgs().provider.vault.read, 500);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: 'corrupt' };
  }
  const box = parseBound(parsed);
  return box ? { kind: 'sealed', box } : { kind: 'corrupt' };
}

type Opened =
  | { status: 'missing' }
  | { status: 'error'; reason: 'decrypt' | 'corrupt' }
  | { status: 'ready'; data: VaultData; entry: Unlocked };

async function openVaultFile(s: Session, id: Identity, file: string): Promise<Opened> {
  const sealed = readSealed(file);
  if (sealed.kind === 'missing') return { status: 'missing' };
  if (sealed.kind === 'corrupt') return { status: 'error', reason: 'corrupt' };
  const salt = boxSalt(sealed.box);
  const cached = unlocked.get(s);
  const key = cached && cached.file === file && cached.salt.equals(salt) && keyCost(cached.key) === boxCost(sealed.box) ? cached.key : await deriveKey(id.pin, salt, boxCost(sealed.box));
  let plaintext: Buffer;
  try {
    plaintext = openBound(key, sealed.box, AAD);
  } catch (err) {
    // This computer's secret is not there this run: not the PIN's fault, and nothing to start over.
    if (err instanceof MachineKeyMissing) throw new VaultError(msgs().provider.vault.read, 503);
    return { status: 'error', reason: 'decrypt' }; // other PIN, or the file was altered
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(plaintext.toString('utf8'));
  } catch {
    // Not rethrown: the parser's message would quote the decrypted text.
    return { status: 'error', reason: 'corrupt' };
  }
  const data = sanitizeVault(parsed);
  if (!data) return { status: 'error', reason: 'corrupt' };
  const entry = { file, salt, key };
  // From before the key took this computer's secret: sealed again, bound (lib/machine-key.ts).
  if (needsBinding(sealed.box)) await writeVault(entry, data).catch(() => { /* the next save does it */ });
  return { status: 'ready', data, entry };
}

async function freshKey(id: Identity, file: string): Promise<Unlocked> {
  const salt = newSalt();
  return { file, salt, key: await deriveKey(id.pin, salt) };
}

async function writeVault(entry: Unlocked, data: VaultData): Promise<void> {
  const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
  if (plaintext.length > VAULT_LIMITS.bytes) throw new VaultError(msgs().provider.vault.tooLarge, 413);
  try {
    await writeFileAtomic(entry.file, JSON.stringify(sealBound(entry.key, entry.salt, plaintext, AAD)));
  } catch (err) {
    console.warn('[vault] write failed:', (err as NodeJS.ErrnoException)?.code || 'unknown');
    throw new VaultError(msgs().provider.vault.write, 500);
  }
}

// ---------------------------------------------------------------------------
// The profile (Girovo 7 on the desktop, lib/profile.ts)
// ---------------------------------------------------------------------------
//
// With a profile open, the vault is the profile's, whichever bank's session
// asks: no bank holds the data any more. Each operation below takes this way
// first. A profile that exists but is closed never lets a bank's own vault be
// written: the data moved into the profile, and an old file written behind
// its back would only fork it. Reading one stays possible, so the profile can
// take a 6.x vault over when it begins (app/api/profile).

/** Whether a profile exists on this computer, open or not. */
function profileExists(): boolean {
  try {
    return fs.existsSync(profileFile());
  } catch {
    return false;
  }
}

async function writeToProfile(data: VaultData): Promise<VaultPutResponse> {
  const updatedAt = new Date().toISOString();
  const next = { ...data, updatedAt };
  if (Buffer.byteLength(JSON.stringify(next), 'utf8') > VAULT_LIMITS.bytes) throw new VaultError(msgs().provider.vault.tooLarge, 413);
  try {
    await saveProfileVault(next);
  } catch (err) {
    if (err instanceof ProfileError && err.code === 'tooLarge') throw new VaultError(msgs().provider.vault.tooLarge, 413);
    if (err instanceof ProfileError && err.code === 'locked') throw new VaultError(msgs().provider.vault.locked, 409);
    throw new VaultError(msgs().provider.vault.write, 500);
  }
  return { ok: true, updatedAt };
}

// ---------------------------------------------------------------------------
// Operations (one per /api/vault op)
// ---------------------------------------------------------------------------

/**
 * The session's vault. `data: null` means there is none yet — a first use,
 * not an error. A file this PIN cannot open answers `error` and stays
 * untouched until the user resets it.
 */
export async function loadVault(s: Session): Promise<VaultGetResponse> {
  if (isProfileOpen()) {
    const raw = profileVault();
    if (raw == null) return { status: 'ready', data: null };
    const data = sanitizeVault(raw);
    return data ? { status: 'ready', data } : { status: 'error', reason: 'corrupt' };
  }
  // A closed profile: the bank's old file is stale, and edits could not be
  // saved anyway. Reading it for the profile's beginning happens before one exists.
  if (profileExists()) return { status: 'error', reason: 'decrypt' };
  const id = identityOf(s);
  const file = vaultFile(id);
  return serialized(file, async (): Promise<VaultGetResponse> => {
    const opened = await openVaultFile(s, id, file);
    if (opened.status === 'missing') return { status: 'ready', data: null };
    if (opened.status === 'error') {
      unlocked.delete(s);
      return { status: 'error', reason: opened.reason };
    }
    unlocked.set(s, opened.entry);
    return { status: 'ready', data: opened.data };
  });
}

/**
 * Replace the vault with `input` (sanitised). The server stamps `updatedAt`.
 * Refused (409) while the file on disk cannot be opened with this PIN.
 */
export async function saveVault(s: Session, input: unknown): Promise<VaultPutResponse> {
  const data = sanitizeVault(input);
  if (!data) throw new VaultError(msgs().provider.vault.format, 400);
  if (isProfileOpen()) return writeToProfile(data);
  if (profileExists()) throw new VaultError(msgs().provider.vault.locked, 409);
  const id = identityOf(s);
  const file = vaultFile(id);
  return serialized(file, async (): Promise<VaultPutResponse> => {
    let entry = unlocked.get(s);
    if (!entry || entry.file !== file) {
      // First save of this session without a prior load: prove the key on
      // the existing file before replacing it.
      const opened = await openVaultFile(s, id, file);
      if (opened.status === 'error') throw new VaultError(msgs().provider.vault.locked, 409);
      entry = opened.status === 'ready' ? opened.entry : await freshKey(id, file);
      unlocked.set(s, entry);
    }
    const updatedAt = new Date().toISOString();
    await writeVault(entry, { ...data, updatedAt });
    return { ok: true, updatedAt };
  });
}

/**
 * Start over: move whatever is there aside to `.bak` and write an empty vault
 * under a fresh salt. The only path that replaces a file this PIN cannot open
 * — and only once the bank has taken this PIN (Session.pinAccepted): a
 * remembered device opens without asking the bank, and a mistyped PIN would
 * set the real vault aside and begin an empty one under the typo (409).
 */
export async function resetVault(s: Session): Promise<VaultPutResponse> {
  // The profile always opens once it is open: starting over is an empty vault in it.
  if (isProfileOpen()) return writeToProfile(EMPTY_VAULT);
  if (profileExists()) throw new VaultError(msgs().provider.vault.locked, 409);
  if (s?.pinAccepted !== true) throw new VaultError(msgs().provider.vault.notYet, 409);
  const id = identityOf(s);
  const file = vaultFile(id);
  return serialized(file, async (): Promise<VaultPutResponse> => {
    unlocked.delete(s);
    let moved: boolean;
    try {
      moved = await moveAside(file);
    } catch (err) {
      console.warn('[vault] could not move the old file aside:', (err as NodeJS.ErrnoException)?.code || 'unknown');
      throw new VaultError(msgs().provider.vault.write, 500);
    }
    const entry = await freshKey(id, file);
    const updatedAt = new Date().toISOString();
    await writeVault(entry, { ...EMPTY_VAULT, updatedAt });
    unlocked.set(s, entry);
    if (moved) console.log(`[vault] reset; previous file kept as backup (blz=${id.blz})`);
    return { ok: true, updatedAt };
  });
}

/**
 * Remove this login's personal data from the machine for good: the vault,
 * every backup a reset set aside (`.bak`, `.<time>.bak`) and any temp file a
 * crashed write left behind. Each of them opens with a PIN, so each is a file
 * someone with this machine could try PINs against offline — "Gerät
 * vergessen" before handing a computer on must not leave them behind.
 *
 * Needs no PIN (an unreadable file is the one most worth removing) and only
 * the session's own login: the identity comes from the session, never from
 * the request. The session's cached key goes too. The client stops saving
 * before it asks for this, so nothing writes the file again afterwards.
 * Returns how many files were removed.
 */
export async function wipeVault(s: Session): Promise<number> {
  const blz = s?.meta?.blz;
  const userId = s?.client?.config?.userId;
  if (!blz || !userId) throw new VaultError(msgs().provider.vault.unavailable, 409);
  // With the profile open its vault is emptied first (the banks and their PINs
  // stay: "Profil löschen" is the way to end it), then this login's own 6.x
  // file goes as before, since it holds the same kind of data.
  if (isProfileOpen()) await writeToProfile(EMPTY_VAULT);
  const stem = `${vaultBaseName(String(blz), String(userId))}.vault`;
  const file = path.join(STATE_DIR, stem);
  return serialized(file, async () => {
    unlocked.delete(s);
    let removed: number;
    let failed: number;
    try {
      // A state directory that does not exist yet removes nothing: never saved anything.
      ({ removed, failed } = await removeFamily(STATE_DIR, stem, (code) => {
        console.warn('[vault] wipe: could not delete a file:', code);
      }));
    } catch (err) {
      console.warn('[vault] wipe: cannot list the state directory:', (err as NodeJS.ErrnoException)?.code || 'unknown');
      throw new VaultError(msgs().provider.vault.wipe, 500);
    }
    console.log(`[vault] wiped ${removed} file(s)${failed ? `, ${failed} left` : ''} (blz=${blz})`);
    if (failed) throw new VaultError(msgs().provider.vault.wipe, 500);
    return removed;
  });
}

/**
 * Girovo 7: a login's 6.x vault and every copy of it, without a session or
 * its PIN. "Profil löschen" takes the files the profile was made from along
 * (app/api/profile), so the next login with that bank cannot bring them back.
 */
export async function removeLegacyVault(blz: string, userId: string): Promise<number> {
  const stem = `${vaultBaseName(blz, userId)}.vault`;
  return serialized(path.join(STATE_DIR, stem), async () => {
    const { removed, failed } = await removeFamily(STATE_DIR, stem, (code) => console.warn('[vault] could not delete a file:', code));
    if (failed) throw new VaultError(msgs().provider.vault.wipe, 500);
    return removed;
  });
}

// ---------------------------------------------------------------------------
// Restoring a backup (lib/backup.ts)
// ---------------------------------------------------------------------------

/** Per account the kept balance read last, whichever side holds it (this computer's on a tie). */
function newestKept(backup: VaultData['keptBalances'], current: VaultData['keptBalances']): NonNullable<VaultData['keptBalances']> {
  const out = { ...(backup ?? {}) };
  for (const [key, k] of Object.entries(current ?? {})) {
    const other = out[key];
    if (!other || !(Date.parse(other.readAt) > Date.parse(k.readAt))) out[key] = k;
  }
  return out;
}

/**
 * A backup's vault folded into the one on this machine. What is here wins
 * wherever both say something — a name, a rule, a note, a budget — and the
 * backup fills in what is missing: templates and own categories it has and
 * this one lacks, its rules and notes for bookings this one says nothing
 * about. An own category of the backup with the name of one here is that one:
 * its rules, budget and splits go to it. Both sanitised, so the caps apply.
 *
 * A backup from before the booking keys went by the bank's day brings
 * entries under keys from before: one whose booking this vault already has an
 * entry for under its key now is left out (lib/booking-keys.ts
 * withoutMovedLegacy) — beside it, it would come back over the newer one.
 */
export function mergeVaults(current: VaultData, fromBackup: VaultData): VaultData {
  // The Girovo API's switch, apps and Verlauf are this computer's: a backup's never come in (`...current` keeps these).
  const backup = withoutDeviceApi(withoutMovedLegacy(fromBackup, current));
  const own = new Map(current.customCategories.map((c) => [c.name.toLocaleLowerCase('de'), c.id]));
  const ids = new Set(current.customCategories.map((c) => c.id));
  const idMap = new Map<CategoryId, CategoryId>();
  const added: VaultData['customCategories'] = [];
  for (const c of backup.customCategories) {
    const same = own.get(c.name.toLocaleLowerCase('de'));
    if (same) idMap.set(c.id, same);
    else if (!ids.has(c.id)) added.push(c);
  }
  const map = (id: CategoryId) => idMap.get(id) ?? id;
  const mapped = <V>(rec: Record<string, V>, fn: (v: V) => V) =>
    Object.fromEntries(Object.entries(rec).map(([k, v]) => [k, fn(v)])) as Record<string, V>;
  const templateIds = new Set(current.templates.map((t) => t.id));
  const merged: VaultData = {
    ...current,
    templates: [...current.templates, ...backup.templates.filter((t) => !templateIds.has(t.id))],
    // Sparziele, one per account: this computer's where both have one, the backup's for the rest.
    ...(() => {
      const here = new Set((current.goals ?? []).map((g) => g.accountNumber));
      const goals = [...(current.goals ?? []), ...(backup.goals ?? []).filter((g) => !here.has(g.accountNumber))];
      return goals.length ? { goals } : {};
    })(),
    // Aufteilen's requests: this computer's where both have one, the backup's for the rest.
    ...(() => {
      const here = new Set((current.splitRequests ?? []).map(splitRequestId));
      const splitRequests = [...(backup.splitRequests ?? []).filter((r) => !here.has(splitRequestId(r))), ...(current.splitRequests ?? [])];
      return splitRequests.length ? { splitRequests } : {};
    })(),
    aliases: { ...backup.aliases, ...current.aliases },
    customCategories: [...current.customCategories, ...added],
    categoryRules: { ...mapped(backup.categoryRules, map), ...current.categoryRules },
    txCategories: { ...mapped(backup.txCategories, map), ...current.txCategories },
    splits: { ...mapped(backup.splits, (parts) => parts.map((p) => ({ ...p, id: map(p.id) }))), ...current.splits },
    budgets: { ...Object.fromEntries(Object.entries(backup.budgets).map(([k, v]) => [map(k as CategoryId), v])), ...current.budgets },
    notes: { ...backup.notes, ...current.notes },
    dismissedRecurring: [...new Set([...current.dismissedRecurring, ...backup.dismissedRecurring])],
    ...(current.contractReminders || backup.contractReminders
      ? { contractReminders: { ...backup.contractReminders, ...current.contractReminders } }
      : {}),
    ...(current.contractNames || backup.contractNames
      ? { contractNames: { ...backup.contractNames, ...current.contractNames } }
      : {}),
    ...(current.manualContracts || backup.manualContracts
      ? { manualContracts: { ...backup.manualContracts, ...current.manualContracts } }
      : {}),
    ...(current.manualDays || backup.manualDays
      ? { manualDays: { ...backup.manualDays, ...current.manualDays } }
      : {}),
    // This computer's notes first: where there is not room for both, the backup's give way.
    ...(mergedModuleData(current.moduleData, backup.moduleData)
      ? { moduleData: mergedModuleData(current.moduleData, backup.moduleData) }
      : {}),
    ...(current.avatar || !backup.avatar ? {} : { avatar: backup.avatar, ...(backup.avatarImage ? { avatarImage: backup.avatarImage } : {}) }),
    ...(current.linkedBanks || backup.linkedBanks
      ? { linkedBanks: [...(current.linkedBanks ?? []), ...(backup.linkedBanks ?? [])] }
      : {}),
    ...(current.keepBookings || backup.keepBookings ? { keepBookings: true as const } : {}),
    // Girovo AI's cleaned names: this computer's, the backup's added where they are of the same prompt version.
    ...(mergeAiNames(current.aiNames, backup.aiNames) ? { aiNames: mergeAiNames(current.aiNames, backup.aiNames)! } : {}),
    // How the accounts are arranged is this computer's while it says anything; else the backup's.
    ...(current.accountOrder || !backup.accountOrder ? {} : { accountOrder: backup.accountOrder }),
    ...(current.accountGrouping || !backup.accountGrouping ? {} : { accountGrouping: backup.accountGrouping }),
    // The own groups likewise, with their choice and folds: this computer's once it has groups, else the backup's.
    ...(current.accountGroups || !backup.accountGroups ? {} : {
      accountGroups: backup.accountGroups,
      ...(backup.accountGroupsOn ? { accountGroupsOn: true as const } : {}),
      ...(backup.accountGroupsFolded ? { accountGroupsFolded: backup.accountGroupsFolded } : {}),
    }),
    // Girovo AI's answer style: this computer's where it chose one, else the backup's.
    ...(current.askTone || !backup.askTone ? {} : { askTone: backup.askTone }),
    ...(current.askLength || !backup.askLength ? {} : { askLength: backup.askLength }),
    ...(current.askNameOff || !backup.askNameOff ? {} : { askNameOff: true as const }),
    // Girovo AI's conversations: this computer's, and the backup's it does not have (the caps keep the newest).
    ...(current.askConversations || backup.askConversations
      ? { askConversations: mergeAskConversations(current.askConversations, backup.askConversations) }
      : {}),
    // The newest read of each account, and every day either of them knows — unless this computer said no.
    ...(current.keepBalances === false ? {} : {
      keptBalances: newestKept(backup.keptBalances, current.keptBalances),
      netWorth: [...(backup.netWorth ?? []), ...(current.netWorth ?? [])],
    }),
  };
  return sanitizeVault(merged) ?? current;
}

/**
 * The vault without the Girovo API's switch, apps and Verlauf: they are the
 * computer's they were allowed on, so a backup brings none of them along.
 */
export function withoutDeviceApi(v: VaultData): VaultData {
  if (!v.apiOn && !v.apiGrants && !v.apiLog) return v;
  const rest = { ...v };
  delete rest.apiOn;
  delete rest.apiGrants;
  delete rest.apiLog;
  return rest;
}

/**
 * Restores a backup's vault into this login's: written as it is when there
 * is none here yet, folded in (mergeVaults) when there is. Refused (409) while
 * the file here does not open with this PIN — a reset comes first.
 */
export async function restoreVault(s: Session, backup: unknown): Promise<VaultPutResponse> {
  const incoming = sanitizeVault(backup);
  if (!incoming) throw new VaultError(msgs().provider.vault.format, 400);
  const current = await loadVault(s);
  if (current.status === 'error') throw new VaultError(msgs().provider.vault.locked, 409);
  return saveVault(s, current.data ? mergeVaults(current.data, incoming) : withoutDeviceApi(incoming));
}
