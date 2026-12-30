// What modules keep with the profile (lib/contracts/host.ts "girovo.storage"):
// small texts by key, in the vault under `moduleData`, each under
// "<module id>/<key>". So they are in the profile's backup and its sync, they
// stay when the module is removed, and the user deletes them in the module's
// information.
//
// Pure and node-test-safe: no path aliases, `.ts` on sibling imports.

/** A module's key: a short plain name. */
export const MODULE_KEY = /^[A-Za-z0-9_.-]{1,64}$/;
const MODULE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/**
 * Sizes are bytes as the vault's file holds the text (lib/vault.ts
 * VAULT_LIMITS.bytes), so a text of control characters or of signs outside
 * ASCII counts for what it takes there. All modules together stay far under
 * what a vault may be: what a module keeps never stands in the way of a save.
 */
export const MODULE_DATA_LIMITS = {
  /** Keys per module. */
  keys: 64,
  /** Bytes per value. */
  value: 16_000,
  /** Bytes a module keeps in all. */
  module: 64_000,
  /** Modules that keep something. */
  modules: 32,
  /** Bytes all modules keep together, their keys counted too. */
  all: 128_000,
} as const;

const encoder = new TextEncoder();
/** A text's size in the vault's file: its JSON, in UTF-8, without the quotes. */
export function textBytes(text: string): number {
  return encoder.encode(JSON.stringify(text)).length - 2;
}

export type ModuleData = Record<string, string>;

const path = (module: string, key: string) => `${module}/${key}`;

/** What a module kept, by its key. The answer has no keys but these: "constructor" is a key like any other. */
export function moduleEntries(data: ModuleData | undefined, module: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  const head = `${module}/`;
  for (const [at, value] of Object.entries(data ?? {})) if (at.startsWith(head)) out[at.slice(head.length)] = value;
  return out;
}

/** The modules that keep something, and how much. */
export function moduleDataSizes(data: ModuleData | undefined): Map<string, { keys: number; bytes: number }> {
  const out = new Map<string, { keys: number; bytes: number }>();
  for (const [at, value] of Object.entries(data ?? {})) {
    const cut = at.indexOf('/');
    if (cut < 1) continue;
    const id = at.slice(0, cut);
    const was = out.get(id) ?? { keys: 0, bytes: 0 };
    out.set(id, { keys: was.keys + 1, bytes: was.bytes + textBytes(value) });
  }
  return out;
}

/**
 * The data with one of a module's keys set, or taken out (`value: null`).
 * Null where it would be more than a module may keep; the same object where
 * nothing changes.
 */
export function withModuleValue(data: ModuleData | undefined, module: string, key: string, value: string | null): ModuleData | null {
  const base = data ?? {};
  if (!MODULE_ID.test(module) || !MODULE_KEY.test(key)) return null;
  const at = path(module, key);
  if (value === null) {
    if (!(at in base)) return base;
    const { [at]: _gone, ...rest } = base;
    return rest;
  }
  const size = textBytes(value);
  if (size > MODULE_DATA_LIMITS.value) return null;
  if (base[at] === value) return base;
  const own = moduleEntries(base, module);
  const keys = Object.keys(own).length + (key in own ? 0 : 1);
  const bytes = Object.entries(own).reduce((sum, [k, v]) => sum + (k === key ? 0 : textBytes(v)), 0) + size;
  if (keys > MODULE_DATA_LIMITS.keys || bytes > MODULE_DATA_LIMITS.module) return null;
  if (!(at in base) && !Object.keys(own).length && moduleDataSizes(base).size >= MODULE_DATA_LIMITS.modules) return null;
  const all = Object.entries(base).reduce((sum, [k, v]) => sum + (k === at ? 0 : textBytes(k) + textBytes(v)), 0) + textBytes(at) + size;
  if (all > MODULE_DATA_LIMITS.all) return null;
  return { ...base, [at]: value };
}

/** The data without anything of this module's. */
export function withoutModule(data: ModuleData | undefined, module: string): ModuleData {
  const head = `${module}/`;
  return Object.fromEntries(Object.entries(data ?? {}).filter(([at]) => !at.startsWith(head)));
}

/**
 * What a vault read from a file or from another device may hold of this:
 * texts under well-formed paths, within the limits. What comes first is kept
 * first. One pass with running sums: this runs at every save and load.
 */
export function sanitizeModuleData(raw: unknown): ModuleData | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: ModuleData = {};
  const sizes = new Map<string, { keys: number; bytes: number }>();
  let all = 0;
  for (const [at, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value !== 'string') continue;
    const cut = at.indexOf('/');
    if (cut < 1) continue;
    const id = at.slice(0, cut);
    if (!MODULE_ID.test(id) || !MODULE_KEY.test(at.slice(cut + 1))) continue;
    const size = textBytes(value);
    if (size > MODULE_DATA_LIMITS.value) continue;
    const was = sizes.get(id);
    if (!was && sizes.size >= MODULE_DATA_LIMITS.modules) continue;
    if ((was?.keys ?? 0) + 1 > MODULE_DATA_LIMITS.keys || (was?.bytes ?? 0) + size > MODULE_DATA_LIMITS.module) continue;
    const whole = textBytes(at) + size;
    if (all + whole > MODULE_DATA_LIMITS.all) continue;
    out[at] = value;
    sizes.set(id, { keys: (was?.keys ?? 0) + 1, bytes: (was?.bytes ?? 0) + size });
    all += whole;
  }
  return sizes.size ? out : undefined;
}

/** Two devices' or a backup's notes in one: `first` is kept first, and of `more` what it does not have and what still fits. */
export function mergedModuleData(first: ModuleData | undefined, more: ModuleData | undefined): ModuleData | undefined {
  const a = first ?? {};
  return sanitizeModuleData({ ...a, ...Object.fromEntries(Object.entries(more ?? {}).filter(([at]) => !Object.hasOwn(a, at))) });
}
