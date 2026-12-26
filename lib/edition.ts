// Which Girovo a build is. A release ("6.1.0") is Girovo 6.1. A build of the
// Next channel (7.0.0-next.<time>.g<commit>, docs/update-channels.md) is
// Girovo Next. Anything else with a pre-release part is Girovo Nightly: the
// nightlies (6.0.0-nightly.<time>.g<commit>), the one bridge named
// 6.0.0-preview.<time>, a hand-made preview, CI's development builds
// (-dev.<run>). Each pre-release edition has its own name and plate (amber for
// Nightly, violet for Next), so a test build is never taken for the release
// or for the other one. The same rule names the shell's windows
// (src-tauri/src/edition.rs) and picks the app icon (scripts/dist-desktop.mjs
// swaps in src-tauri/icons-nightly or src-tauri/icons-next).
//
// A fourth one does not go by the version: a build without the official values
// (scripts/official.ts) is a source build, somebody's own. It is not Girovo:
// it has a plain name, a grey plate with no G€ on it, a label where the
// release has its publisher, and data of its own (docs/source-builds.md).
//
// Only the looks and the name tell Next from Nightly. Whatever a build does
// because it is a test build goes by isPreReleaseVersion, which both are.

/** The editions: Girovo, Girovo Nightly, Girovo Next, and a build somebody made from the source. */
export type Edition = 'release' | 'nightly' | 'next' | 'source';

/** The edition of `version`: a pre-release part starting with "next." is Next, any other one Nightly. */
export function editionOf(version: string): Exclude<Edition, 'source'> {
  const m = /^v?\d+\.\d+\.\d+-([^+]*)/.exec(version.trim());
  if (!m) return 'release';
  return m[1].startsWith('next.') ? 'next' : 'nightly';
}

/** Whether `version` has a pre-release part, i.e. is a Girovo Nightly or a Girovo Next build. */
export function isPreReleaseVersion(version: string): boolean {
  return editionOf(version) !== 'release';
}

/** A source build's name, the same in both languages: the program, its installer and its data folder carry it. */
export const SOURCE_NAME = 'Eigener Build';

/** The app's name in `edition`: "Girovo Nightly", "Girovo Next", "Girovo", or a source build's "Eigener Build". */
export function nameOf(edition: Edition): string {
  if (edition === 'source') return SOURCE_NAME;
  return edition === 'nightly' ? 'Girovo Nightly' : edition === 'next' ? 'Girovo Next' : 'Girovo';
}

/**
 * The wordmark's numeral: major and minor ("6.1.0" → "6.1"), the minor left
 * out when it is 0 ("7.0.0" → "7"). A patch release keeps the name. Null when unknown.
 */
export function numeralOf(version: string): string | null {
  const m = /^v?(\d+)\.(\d+)\.\d+/.exec(version.trim());
  if (!m) return null;
  return Number(m[2]) ? `${Number(m[1])}.${Number(m[2])}` : String(Number(m[1]));
}

const VERSION = process.env.NEXT_PUBLIC_APP_VERSION || '';

/**
 * Whether this is the official Girovo. Every build says so itself
 * (next.config.ts and the esbuild steps, by scripts/official.ts): '0' in a
 * source build. Unset only where nothing is built, in the tests.
 */
export const OFFICIAL = process.env.NEXT_PUBLIC_GIROVO_OFFICIAL !== '0';

/** This build's edition. */
export const EDITION: Edition = OFFICIAL ? editionOf(VERSION) : 'source';

/** The app's name as this build shows it: "Girovo Nightly" on a nightly, "Girovo Next" on Next, "Girovo" on a release, "Eigener Build" on a source build. */
export const APP_NAME = nameOf(EDITION);

/** The release's numeral in the wordmark ("Girovo 6.1"); null when unknown. */
export const NUMERAL = numeralOf(VERSION);

/** The nightly's plate and the G€ on it: Girovo's navy on amber, as on the nightly app icon. */
export const NIGHTLY_PLATE = '#f5a623';
export const NIGHTLY_INK = '#0a2c5e';

/** Next's: the G€ in white on violet, as on the Next app icon. Navy on violet reads too weakly; white has about 5.8:1. */
export const NEXT_PLATE = '#7b4fe0';
export const NEXT_INK = '#ffffff';

/** A source build's: grey, with the code brackets (lib/brand-mark.ts) in white, 6:1. */
export const SOURCE_PLATE = '#5f6368';
export const SOURCE_INK = '#ffffff';

/** The plate and the mark on it in `edition`; null on a release, whose plate is Girovo's navy with a white G€. */
export function plateOf(edition: Edition): { plate: string; ink: string } | null {
  if (edition === 'nightly') return { plate: NIGHTLY_PLATE, ink: NIGHTLY_INK };
  if (edition === 'next') return { plate: NEXT_PLATE, ink: NEXT_INK };
  if (edition === 'source') return { plate: SOURCE_PLATE, ink: SOURCE_INK };
  return null;
}
