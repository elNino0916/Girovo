// What the kernel's two halves say to each other: the page's (host.ts) and
// the one inside a module's worker (worker.ts). Both ship with the app, so
// this is no contract a module is built against.

import type { ContractError } from './context.ts';

/** Page → worker. */
export type ToWorker =
  /** The module's script, as Core handed it out, and who it is. Sent once. */
  | { t: 'start'; id: string; version: string; core: string; provides: Record<string, string>; code: ArrayBuffer }
  | { t: 'call'; n: number; contract: string; method: string; input: unknown }
  /** The answer to a `read`. */
  | { t: 'file'; n: number; bytes?: ArrayBuffer; error?: string }
  /** The answer to an `ask`. */
  | { t: 'answer'; n: number; output?: unknown; error?: ContractError }
  /** Let go: the worker ends right after. */
  | { t: 'stop' };

/** Worker → page. */
export type FromWorker =
  /** The module is up, and offers these contracts at these versions. */
  | { t: 'ready'; provides: Record<string, string> }
  | { t: 'failed'; message: string }
  | { t: 'result'; n: number; output?: unknown; error?: ContractError }
  /** One of the module's own files, please. */
  | { t: 'read'; n: number; path: string }
  /** One of Girovo's own contracts, please (lib/contracts/host.ts). */
  | { t: 'ask'; n: number; contract: string; method: string; input: unknown }
  | { t: 'log'; level: 'info' | 'warn' | 'error'; message: string }
  | { t: 'stopped' };

/** "documents.read@1.0.0" → its name and version, or null. */
export function parseOffer(offer: string): { name: string; version: string } | null {
  const at = offer.lastIndexOf('@');
  if (at <= 0) return null;
  const [name, version] = [offer.slice(0, at), offer.slice(at + 1)];
  return /^[a-z][a-z0-9-]*(\.[a-z][a-z0-9-]*)*$/.test(name) && /^\d+\.\d+\.\d+$/.test(version) ? { name, version } : null;
}

/** Whether `version` serves a caller built for `major` (and, within it, at least `minor`). */
export function serves(version: string, major: number, minor = 0): boolean {
  const [a, b] = version.split('.').map(Number);
  return a === major && b >= minor;
}

/** Every buffer in a plain value, to hand over instead of copying. */
export function buffersIn(value: unknown, depth = 0, found: ArrayBuffer[] = []): ArrayBuffer[] {
  if (value instanceof ArrayBuffer) {
    if (!found.includes(value)) found.push(value);
  } else if (ArrayBuffer.isView(value)) {
    if (value.buffer instanceof ArrayBuffer && !found.includes(value.buffer)) found.push(value.buffer);
  } else if (value && typeof value === 'object' && depth < 6) {
    for (const inner of Array.isArray(value) ? value : Object.values(value as Record<string, unknown>)) buffersIn(inner, depth + 1, found);
  }
  return found;
}
