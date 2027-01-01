// Builds the phone runtime, as two scripts:
//
//   mobile-runtime.js   mobile/runtime.ts — the Android bridges — which the
//                       Android build's page loads before the app
//                       (app/layout.tsx, `/mobile-runtime.js`)
//   mobile-server.js    mobile/server/entry.ts — Girovo's route handlers
//                       (app/api/**/route.ts) and lib-fints — which the
//                       runtime starts in a Web Worker beside the page, or
//                       runs on the page's thread where no worker starts
//                       (mobile/worker/host.ts)
//
// The server's bundle reaches Capacitor's plugins only through the page
// (mobile/worker/capacitor/), and nothing of the bridges: a worker has no
// window, and no Capacitor bridge.
//
// The handlers are the desktop server's, unchanged. What a WebView lacks is
// swapped in at bundle time:
//
//   node:fs, node:crypto, node:async_hooks,     mobile/shims/*
//   next/server, server-only
//   node:path                                   path-browserify
//   Buffer, process, setImmediate (globals)     mobile/shims/globals.ts
//   lib/category-model (e5)                     mobile/server/categories.ts
//                                               (Gemini Nano, through AICore)
//
// and two modules are written here:
//
//   girovo:routes   every app/api/**/route.ts by its URL path
//   girovo:assets   banks-data.json, config.json and the names in public/logos
//                   — what the desktop server reads from its own folder
//   girovo:config   that config.json, with the official values (scripts/official.ts), for the page
//
// Usage:
//   node scripts/build-mobile.mjs [--out <dir>] [--dev] [--platform android|ios]
//   (default out: out/, where `next build` put the Android page export)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { appConfig, officialValues } from './official.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : process.argv[at + 1];
};
const OUT = path.resolve(ROOT, arg('--out') ?? 'out');
const DEV = process.argv.includes('--dev');
const PLATFORM = arg('--platform') ?? 'android';

const shim = (name) => path.join(ROOT, 'mobile', 'shims', name);

// Shared with scripts/build-desktop.mjs, which bundles the same handlers for the Tauri window.
export const ALIASES = {
  'node:fs': shim('fs.ts'),
  fs: shim('fs.ts'),
  'node:fs/promises': shim('fs.ts'),
  'node:crypto': shim('crypto.ts'),
  crypto: shim('crypto.ts'),
  'node:async_hooks': shim('async-hooks.ts'),
  async_hooks: shim('async-hooks.ts'),
  'node:path': 'path-browserify',
  path: 'path-browserify',
  'next/server': shim('next-server.ts'),
  'server-only': shim('empty.ts'),
  // The category guess (app/api/category-guesses/route.ts): Nano on the phone, not e5.
  '@/lib/category-model': path.join(ROOT, 'mobile', 'server', 'categories.ts'),
};

/** Every route handler, by URL path: app/api/connect/cancel/route.ts → /api/connect/cancel. */
function routesModule() {
  const api = path.join(ROOT, 'app', 'api');
  const found = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name === 'route.ts') found.push(full);
    }
  };
  walk(api);
  found.sort();
  const lines = found.map((file, i) => `import * as r${i} from ${JSON.stringify(file)};`);
  const table = found.map((file, i) => {
    const url = `/api/${path.relative(api, path.dirname(file)).split(path.sep).join('/')}`;
    return `  ${JSON.stringify(url)}: r${i},`;
  });
  return { contents: `${lines.join('\n')}\nexport const ROUTES = {\n${table.join('\n')}\n};\n`, resolveDir: ROOT, loader: 'js' };
}

/** `bankData` false: the bank directory comes from Core's module store instead (the desktop, desktop/server/modules.ts). */
function assetsModule({ bankData = true } = {}) {
  const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
  const assets = {
    ...(bankData ? { '/app/banks-data.json': read('banks-data.json') } : {}),
    '/app/config.json': JSON.stringify(appConfig(officialValues())),
  };
  const listings = {
    '/app/public/logos': fs.readdirSync(path.join(ROOT, 'public', 'logos')).sort(),
  };
  return { contents: `export const ASSETS = ${JSON.stringify(assets)};\nexport const LISTINGS = ${JSON.stringify(listings)};\n`, loader: 'js' };
}

/** The modules written here, for a bundle with or without the bank directory inside. */
export const virtualWith = (options = {}) => ({
  name: 'girovo-virtual',
  setup(build) {
    build.onResolve({ filter: /^girovo:/ }, (args) => ({ path: args.path, namespace: 'girovo' }));
    build.onLoad({ filter: /.*/, namespace: 'girovo' }, (args) => {
      if (args.path === 'girovo:routes') return routesModule();
      if (args.path === 'girovo:assets') return assetsModule(options);
      if (args.path === 'girovo:config') {
        const { telemetry } = appConfig(officialValues());
        return { contents: `export const CONFIG = ${JSON.stringify({ telemetry })};\n`, loader: 'js' };
      }
      return null;
    });
  },
});

export const virtual = virtualWith();

/** Fails the build on a Node built-in no shim covers, instead of shipping a bundle that throws at start. */
export const noStrayBuiltins = {
  name: 'girovo-no-node',
  setup(build) {
    build.onResolve({ filter: /^node:/ }, (args) => {
      if (Object.hasOwn(ALIASES, args.path)) return undefined; // esbuild's alias takes it from here
      return { errors: [{ text: `${args.path} has no phone shim (imported by ${path.relative(ROOT, args.importer)}) — add one to scripts/build-mobile.mjs` }] };
    });
  },
};

/**
 * Fails the server's bundle on what only the page has: the bridges
 * (mobile/bridges/, window and Capacitor's), and a Capacitor package
 * `allowed` does not stand in for.
 */
export function serverOnly(allowed) {
  const bridges = path.join(ROOT, 'mobile', 'bridges') + path.sep;
  return {
    name: 'girovo-server-only',
    setup(build) {
      build.onResolve({ filter: /^@capacitor\// }, (args) => {
        if (Object.hasOwn(allowed, args.path)) return undefined;
        return { errors: [{ text: `${args.path} is the page's, not the server's (imported by ${path.relative(ROOT, args.importer)})` }] };
      });
      build.onResolve({ filter: /bridges/ }, (args) => {
        const resolved = path.resolve(args.resolveDir, args.path);
        if (!resolved.startsWith(bridges)) return undefined;
        return { errors: [{ text: `${path.relative(ROOT, resolved)} is a page bridge, not part of the server (imported by ${path.relative(ROOT, args.importer)})` }] };
      });
    },
  };
}

/** The phone server's Capacitor: the page's plugins, across the worker's line. */
const SERVER_ALIASES = {
  ...ALIASES,
  '@capacitor/core': path.join(ROOT, 'mobile', 'worker', 'capacitor', 'core.ts'),
  '@capacitor/filesystem': path.join(ROOT, 'mobile', 'worker', 'capacitor', 'filesystem.ts'),
  '@capacitor/app': path.join(ROOT, 'mobile', 'worker', 'capacitor', 'app.ts'),
};

const size = (file) => `${(fs.statSync(file).size / 1024).toFixed(0)} KB`;

/** WKWebView comes with iOS; the app asks for iOS 17 (ios/project.yml). */
const TARGETS = { android: ['chrome111'], ios: ['safari17'] };

/** `platform`: 'android' or 'ios' — what lib/platform.ts reads, and the WebView the script is written for. */
export async function buildMobile({ out = OUT, dev = DEV, platform = PLATFORM } = {}) {
  fs.mkdirSync(out, { recursive: true });
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const common = {
    absWorkingDir: ROOT,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    // Android System WebView updates through Play; Capacitor 8 needs a recent one anyway.
    target: TARGETS[platform],
    inject: [shim('globals.ts')],
    define: {
      global: 'globalThis',
      // lib/platform.ts: the route handlers' texts in the phone's words (lib/i18n/messages/phone.ts).
      'process.env.NEXT_PUBLIC_GIROVO_PLATFORM': JSON.stringify(platform),
      'process.env.NEXT_PUBLIC_APP_VERSION': JSON.stringify(version),
      'process.env.NEXT_PUBLIC_GIROVO_OFFICIAL': JSON.stringify(officialValues() ? '1' : '0'),
    },
    minify: !dev,
    sourcemap: dev ? 'inline' : false,
    legalComments: 'none',
    metafile: true,
    logLevel: 'warning',
  };
  const result = await esbuild.build({
    ...common,
    entryPoints: [path.join(ROOT, 'mobile', 'runtime.ts')],
    outfile: path.join(out, 'mobile-runtime.js'),
    alias: ALIASES,
    plugins: [virtual, noStrayBuiltins],
  });
  console.log(`  mobile-runtime.js  ${size(path.join(out, 'mobile-runtime.js'))}`);
  await esbuild.build({
    ...common,
    entryPoints: [path.join(ROOT, 'mobile', 'server', 'entry.ts')],
    outfile: path.join(out, 'mobile-server.js'),
    alias: SERVER_ALIASES,
    plugins: [virtual, noStrayBuiltins, serverOnly(SERVER_ALIASES)],
  });
  console.log(`  mobile-server.js  ${size(path.join(out, 'mobile-server.js'))}`);
  await buildBackground({ out, dev, platform });
  return result;
}

/** Fails the background bundle on anything of Capacitor's: its WebView has no bridge (mobile/background/). */
const noCapacitor = {
  name: 'girovo-no-capacitor',
  setup(build) {
    build.onResolve({ filter: /^@capacitor\// }, (args) => {
      if (Object.hasOwn(BACKGROUND_ALIASES, args.path)) return undefined;
      return { errors: [{ text: `${args.path} cannot run in the background check (imported by ${path.relative(ROOT, args.importer)})` }] };
    });
  },
};

const BACKGROUND_ALIASES = {
  ...ALIASES,
  // The state folder, read through BackgroundJob.java instead of Capacitor.
  '@capacitor/filesystem': path.join(ROOT, 'mobile', 'background', 'filesystem.ts'),
};

/**
 * The iPhone's check runs in the bare engine (ios/App/Girovo/BackgroundCheck.swift):
 * what it needs of the web platform comes along, and scrypt is the app's.
 */
const IOS_BACKGROUND = {
  inject: [path.join(ROOT, 'mobile', 'background', 'web-install.ts')],
  alias: { '@noble/hashes/scrypt.js': path.join(ROOT, 'mobile', 'background', 'scrypt.ts') },
};

/**
 * "Neue Umsätze melden" on the phone: mobile/background/entry.ts as
 * mobile-background.js, which BackgroundJob.java runs every six hours in a
 * WebView of its own, and BackgroundCheck.swift when iOS lets it — the same
 * shims as the page's runtime, no Capacitor.
 */
export async function buildBackground({ out = OUT, dev = DEV, platform = PLATFORM } = {}) {
  const own = platform === 'ios' ? IOS_BACKGROUND : { inject: [], alias: {} };
  await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(ROOT, 'mobile', 'background', 'entry.ts')],
    outfile: path.join(out, 'mobile-background.js'),
    bundle: true,
    format: 'iife',
    platform: 'browser',
    target: TARGETS[platform],
    alias: { ...BACKGROUND_ALIASES, ...own.alias },
    inject: [...own.inject, shim('globals.ts')],
    define: {
      global: 'globalThis',
      'process.env.NEXT_PUBLIC_GIROVO_PLATFORM': JSON.stringify(platform),
      'process.env.NEXT_PUBLIC_APP_VERSION': JSON.stringify(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version),
      'process.env.NEXT_PUBLIC_GIROVO_OFFICIAL': JSON.stringify(officialValues() ? '1' : '0'),
    },
    plugins: [virtual, noStrayBuiltins, noCapacitor],
    minify: !dev,
    sourcemap: dev ? 'inline' : false,
    legalComments: 'none',
    logLevel: 'warning',
  });
  const bytes = fs.statSync(path.join(out, 'mobile-background.js')).size;
  console.log(`  mobile-background.js  ${(bytes / 1024).toFixed(0)} KB`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await buildMobile();
}
