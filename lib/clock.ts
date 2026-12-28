// The time Girovo goes by (owner, 2026-12-29): the device's clock, set right
// by the PTB's time servers where the shell can ask them (src-tauri/src/clock.rs,
// android ClockPlugin.java). A device whose clock is wrong would otherwise
// show the wrong day as "Heute", date a transfer wrongly, or log out early.
//
// How it works: the shell answers with how far the device's clock is off by
// each server that replied. pickOffset wants two that agree and takes the
// middle. setClockOffset then puts a Date in place of the built-in one that
// adds the offset wherever the present moment is read (`new Date()`,
// `Date.now()`, `Date()`); a Date made from a given value is untouched. Its
// objects are ordinary Dates, so `instanceof Date` and everything received
// from a worker or parsed from JSON keep working. Timers and
// performance.now() do not read the clock and are not changed.
//
// Without an answer (offline, a network that blocks NTP, the web server) the
// device's clock stands, as before. The page and its server are two worlds:
// each calls syncClock for itself.
//
// Pure: no path aliases.

/** Answers further apart than this do not agree. */
const AGREE_MS = 1000;

/** Asked again this often while Girovo runs: a clock drifts, and a laptop wakes up hours later. */
export const RESYNC_MS = 6 * 60 * 60 * 1000;

/** Asked again this soon after a try without an answer. */
const RETRY_MS = 10 * 60 * 1000;

/**
 * The offset to use, from each server's answer: the middle one, when at least
 * two answers lie within a second of it. Null otherwise: one server alone, or
 * servers that contradict each other, decide nothing.
 */
export function pickOffset(samples: readonly number[]): number | null {
  const s = samples.filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  if (s.length < 2) return null;
  const mid = s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
  if (s.filter((n) => Math.abs(n - mid) <= AGREE_MS).length < 2) return null;
  return Math.round(mid);
}

/** A device clock further off than this is said to the user (components/ClockNotice.tsx): five minutes. */
export const FAR_OFF_MS = 5 * 60 * 1000;

/** How far off, for a sentence: whole minutes below two hours, whole hours below two days, days from there. */
export function offsetAmount(ms: number): { unit: 'minutes' | 'hours' | 'days'; n: number } {
  const minutes = Math.round(Math.abs(ms) / 60_000);
  if (minutes < 120) return { unit: 'minutes', n: minutes };
  const hours = Math.round(minutes / 60);
  if (hours < 48) return { unit: 'hours', n: hours };
  return { unit: 'days', n: Math.round(hours / 24) };
}

const Real = Date;
let offset = 0;
let installed = false;

/** How far the device's clock is off, in milliseconds; 0 until the servers have answered. */
export function clockOffset(): number {
  return offset;
}

function install(): void {
  if (installed) return;
  installed = true;
  const now = () => Real.now() + offset;
  function Clock(this: unknown, ...args: unknown[]) {
    if (!new.target) return new Real(now()).toString();
    // A subclass of Date keeps its own prototype; `new Date(...)` itself makes a plain Date.
    return Reflect.construct(Real, args.length ? args : [now()], new.target === Clock ? Real : new.target);
  }
  Clock.prototype = Real.prototype;
  Object.defineProperties(Clock, {
    name: { value: 'Date' },
    length: { value: 7 },
    now: { value: now, writable: true, configurable: true },
    parse: { value: Real.parse, writable: true, configurable: true },
    UTC: { value: Real.UTC, writable: true, configurable: true },
  });
  (globalThis as { Date: unknown }).Date = Clock;
}

const listeners = new Set<() => void>();

/** Calls `fn` whenever the clock is set: what shows a day may have to look again (components/useToday.ts). */
export function onClockSet(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Sets how far the device's clock is off. The first call puts the corrected Date in place. */
export function setClockOffset(ms: number): void {
  if (!Number.isFinite(ms)) return;
  install();
  const next = Math.round(ms);
  if (next === offset) return;
  offset = next;
  for (const fn of [...listeners]) fn();
}

/** Tests only: the built-in Date again. */
export function restoreClock(): void {
  offset = 0;
  installed = false;
  (globalThis as { Date: unknown }).Date = Real;
}

/**
 * Asks the shell for the servers' answers and sets the clock by them; again
 * every six hours. Resolves when the first answer is in (or there is none):
 * a caller may wait for it a moment, never for long.
 */
export async function syncClock(samples: () => Promise<readonly number[]>): Promise<void> {
  let retry: ReturnType<typeof setTimeout> | undefined;
  const once = async () => {
    clearTimeout(retry);
    let picked: number | null = null;
    try {
      picked = pickOffset(await samples());
    } catch {
      // No answer: the device's clock stands.
    }
    if (picked !== null) setClockOffset(picked);
    // Offline at the start, say: asked again soon, not in six hours.
    else retry = setTimeout(() => void once(), RETRY_MS);
  };
  setInterval(() => void once(), RESYNC_MS);
  await once();
}

/** `work`, but no longer than `ms`: the start never waits on the network. */
export function atMost(work: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void work.finally(() => { clearTimeout(timer); resolve(); });
  });
}
