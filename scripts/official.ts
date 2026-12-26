// Whether this build is the official Girovo, and the values only that one has.
//
// Off by default: a build made from the source alone is a source build. It
// has its own name, icon and data folder, sends the developer nothing, never
// updates itself, and reaches a bank only with a product ID of its own
// (config.json). docs/source-builds.md has the whole list.
//
// The official values are the FinTS product IDs, the Brandfetch client ID and
// the reporting key. They come from, in this order:
//
//   GIROVO_OFFICIAL_JSON   their JSON itself (GitHub's builds: a repository secret)
//   official.json          the same in a file git ignores (the owner's PC)
//
// GIROVO_SOURCE_BUILD=1 makes a source build all the same, to try one where
// official.json lies.
//
// A release must never become a source build by accident. So the values are
// required, and a build without them fails, with --official, with
// GIROVO_REQUIRE_OFFICIAL=1, and in every GitHub run of Girovo's own
// repository. A fork's runs make source builds.
//
// src-tauri/build.rs and android/app/build.gradle read the same three
// sources by the same rule. Never print a value from here.

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(import.meta.dirname, '..');
const REPOSITORY = 'elNino0916/Girovo';

export type OfficialValues = {
  productId: string;
  fallbackProductId?: string;
  brandfetchClientId: string;
  telemetry: { endpoint: string; key: string };
};

type Env = Record<string, string | undefined>;

/** Whether this run may only make the official Girovo. */
export function officialRequired(env: Env = process.env, argv: readonly string[] = process.argv): boolean {
  return argv.includes('--official')
    || env.GIROVO_REQUIRE_OFFICIAL === '1'
    || (env.GITHUB_ACTIONS === 'true' && env.GITHUB_REPOSITORY === REPOSITORY);
}

/** The values in `text`. Throws naming what is missing, never what is there. */
export function parseOfficial(text: string, from: string): OfficialValues {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error(`${from} is not valid JSON`);
  }
  const v = (raw ?? {}) as { productId?: unknown; brandfetchClientId?: unknown; telemetry?: { endpoint?: unknown; key?: unknown } };
  const given = (x: unknown) => typeof x === 'string' && x.trim() !== '';
  const missing = [
    !given(v.productId) && 'productId',
    !given(v.brandfetchClientId) && 'brandfetchClientId',
    !given(v.telemetry?.endpoint) && 'telemetry.endpoint',
    !given(v.telemetry?.key) && 'telemetry.key',
  ].filter(Boolean);
  if (missing.length) throw new Error(`${from} lacks ${missing.join(', ')}`);
  return raw as OfficialValues;
}

/** The official values, or null for a source build. Throws where they are required and missing, or incomplete. */
export function officialValues(env: Env = process.env, root = ROOT, argv: readonly string[] = process.argv): OfficialValues | null {
  const required = officialRequired(env, argv);
  let values: OfficialValues | null = null;
  if (env.GIROVO_SOURCE_BUILD !== '1') {
    const file = path.join(root, 'official.json');
    if (env.GIROVO_OFFICIAL_JSON?.trim()) values = parseOfficial(env.GIROVO_OFFICIAL_JSON, 'GIROVO_OFFICIAL_JSON');
    else if (fs.existsSync(file)) values = parseOfficial(fs.readFileSync(file, 'utf8'), 'official.json');
  }
  if (!values && required) {
    throw new Error(
      'this has to be the official Girovo, and its values are missing: official.json, or the secret GIROVO_OFFICIAL_JSON (docs/source-builds.md)',
    );
  }
  return values;
}

/** officialValues() for a build script: says which build this is, or ends the script with the reason. */
export function officialOrExit(): OfficialValues | null {
  try {
    const values = officialValues();
    // The scripts and compilers started from here hold to the same answer.
    if (officialRequired()) process.env.GIROVO_REQUIRE_OFFICIAL = '1';
    console.log(values ? '› official build' : '› source build: own name, icon and data (docs/source-builds.md)');
    return values;
  } catch (err) {
    console.error(`✗ ${(err as Error).message}`);
    process.exit(1);
  }
}

/** config.json as the app gets it: the file's own settings, with the official values over them. */
export function appConfig(values: OfficialValues | null, root = ROOT): Record<string, unknown> {
  let own: Record<string, unknown> = {};
  try {
    own = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8')) as Record<string, unknown>;
  } catch { /* config.json is optional */ }
  return { ...own, ...values };
}
