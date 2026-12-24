// Which version of the terms of use this copy needs a yes to: the newer of the
// one it was built with (TERMS_VERSION) and the one girovo.de names in
// terms.json, so the terms can change without a release. Versions are dates,
// and compare as text. Pure; the store and the screens are lib/terms.ts.

/** The terms this build knows. Raise it together with girovo.de's terms.json. */
export const TERMS_VERSION = '2026-12-24';

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * girovo.de's date, or null for anything else. One that lies ahead is no
 * version either: agreed to, it would silence every real change until then.
 * A day's grace, for a clock that is slow.
 */
export function readTermsVersion(value: unknown, now: number): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) return null;
  return value <= new Date(now + DAY_MS).toISOString().slice(0, 10) ? value : null;
}

/** The version to agree to: what girovo.de last named counts only when it is newer than the build's. */
export function requiredTerms(known: string | null, now: number): string {
  const named = readTermsVersion(known, now);
  return named && named > TERMS_VERSION ? named : TERMS_VERSION;
}

/** What the agreement stored so far is worth: 'changed' had agreed to an earlier version. */
export function termsState(agreed: string | null, known: string | null, now: number): 'agreed' | 'new' | 'changed' {
  if (!agreed) return 'new';
  return agreed >= requiredTerms(known, now) ? 'agreed' : 'changed';
}
