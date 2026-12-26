// Writes app/colors.css: Material's colour roles for every colour Einstellungen
// offers (lib/theme-color.ts), by day and by night, and the version's default.
//
//   node scripts/build-colors.mjs           write it
//   node scripts/build-colors.mjs --check   fail when it is not what this writes
//
// Girovo 7's green (Tanne, owner 2026-12-20) is the drawn scheme. Every other
// colour is that scheme turned around the wheel in HCT: each role keeps its
// tone and its distance from the primary's hue. Tone is what contrast is made
// of, so every pair of roles reads as well in each colour as in the green
// (lib/theme-color.test.ts measures it).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { DEFAULT_COLOR, THEME_COLORS } from '../lib/theme-color.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS = path.join(ROOT, 'app', 'colors.css');

/**
 * primary's hue; `accent`: how colourful the pressed roles are next to the
 * green's (greens reach less chroma than blues at the same tone); `ground`:
 * the same for surfaces, ink and lines. `away`: the tertiary on the other
 * side of the primary, where the usual side is an error's red.
 */
const RECIPE = {
  cyan: { hue: 222, accent: 1, ground: 1 },
  blue: { hue: 256, accent: 1.3, ground: 1.2 },
  violet: { hue: 296, accent: 1.3, ground: 1.2 },
  pink: { hue: 346, accent: 1.3, ground: 1, away: true },
  grey: { hue: 235, accent: 0.2, ground: 1 },
};

const GREEN = {
  light: {
    primary: '#006b59', 'on-primary': '#ffffff', 'primary-container': '#c6eade', 'on-primary-container': '#005143',
    'inverse-primary': '#8fd4c1', secondary: '#386664', 'on-secondary': '#ffffff', 'secondary-container': '#d9e8e1',
    'on-secondary-container': '#123f35', tertiary: '#1a6871', 'on-tertiary': '#ffffff', 'tertiary-container': '#a9eef8',
    'on-tertiary-container': '#004f57', surface: '#f9f9f7', 'surface-dim': '#d7dbd8', 'surface-bright': '#f9f9f7',
    'surface-container-lowest': '#ffffff', 'surface-container-low': '#f0f5f1', 'surface-container': '#ebefec',
    'surface-container-high': '#e5e9e6', 'surface-container-highest': '#dfe3e0', 'on-surface': '#181d1b',
    'on-surface-variant': '#404845', outline: '#717975', 'outline-variant': '#c0c8c4', 'inverse-surface': '#2c312f',
    'inverse-on-surface': '#edf2ee', scrim: '#000000',
  },
  dark: {
    primary: '#8fd4c1', 'on-primary': '#00382d', 'primary-container': '#005143', 'on-primary-container': '#c6eade',
    'inverse-primary': '#006b59', secondary: '#a0cfcd', 'on-secondary': '#003736', 'secondary-container': '#22433b',
    'on-secondary-container': '#cbe9de', tertiary: '#8dd2dc', 'on-tertiary': '#00363c', 'tertiary-container': '#004f57',
    'on-tertiary-container': '#a9eef8', surface: '#101413', 'surface-dim': '#101413', 'surface-bright': '#353a38',
    'surface-container-lowest': '#0a0f0e', 'surface-container-low': '#181d1b', 'surface-container': '#1c211f',
    'surface-container-high': '#262b29', 'surface-container-highest': '#313634', 'on-surface': '#dfe3e0',
    'on-surface-variant': '#c0c8c4', outline: '#8a938f', 'outline-variant': '#404845', 'inverse-surface': '#dfe3e0',
    'inverse-on-surface': '#2c312f', scrim: '#000000',
  },
};
const PRESSED = /primary|secondary|tertiary/;

/** HCT from Material's own library, whose package neither exports the file nor loads in Node unbundled. */
async function hct() {
  const dir = path.join(ROOT, 'node_modules', '@material', 'material-color-utilities').replaceAll('\\', '/');
  const out = await build({
    stdin: {
      contents: `export { Hct } from '${dir}/hct/hct.js'; export { argbFromHex, hexFromArgb } from '${dir}/utils/string_utils.js';`,
      resolveDir: ROOT,
    },
    bundle: true, format: 'esm', write: false, platform: 'node',
  });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString('base64')}`);
}

export async function schemes() {
  const { Hct, argbFromHex, hexFromArgb } = await hct();
  const read = (hex) => Hct.fromInt(argbFromHex(hex));
  const from = read(GREEN.light.primary).hue;
  const turned = (scheme, { hue, accent, ground, away }) => Object.fromEntries(Object.entries(scheme).map(([role, hex]) => {
    const c = read(hex);
    // Black and white stay what they are.
    if (c.tone < 0.5 || c.tone > 99.5) return [role, hex];
    // Surfaces, ink and lines are tints of the colour itself; what is pressed keeps its distance from the primary.
    if (!PRESSED.test(role)) return [role, hexFromArgb(Hct.from(hue, c.chroma * ground, c.tone).toInt())];
    const apart = (c.hue - from) * (away && role.includes('tertiary') ? -1 : 1);
    return [role, hexFromArgb(Hct.from((hue + apart + 720) % 360, c.chroma * accent, c.tone).toInt())];
  }));
  return Object.fromEntries(THEME_COLORS.map((id) => [id, id === 'green' ? GREEN
    : { light: turned(GREEN.light, RECIPE[id]), dark: turned(GREEN.dark, RECIPE[id]) }]));
}

export function css(all) {
  const roles = (scheme) => Object.entries(scheme).map(([role, hex]) => `    --md-${role}: ${hex};`).join('\n');
  const swatches = (theme) => THEME_COLORS.map((id) => `    --swatch-${id}: ${all[id][theme].primary};\n    --on-swatch-${id}: ${all[id][theme]['on-primary']};`).join('\n');
  const root = ":root[data-look='material']";
  const dark = `${root}[data-theme='dark']`;
  const out = [
    `/* Generated by scripts/build-colors.mjs from lib/theme-color.ts: do not edit.
   Material's colour roles for every colour of Einstellungen → Darstellung.
   The default stands at zero specificity, so Material You's roles win over it
   where a phone has them; a picked colour (<html data-color>) wins over both. */

@media screen {
  /* ---- the default, Girovo's own: ${DEFAULT_COLOR} ---- */
  :where(${root}) {
${roles(all[DEFAULT_COLOR].light)}
${swatches('light')}
  }
  :where(${dark}) {
${roles(all[DEFAULT_COLOR].dark)}
${swatches('dark')}
  }`,
    ...THEME_COLORS.map((id) => `
  /* ---- ${id} ---- */
  :root:where([data-look='material'])[data-color='${id}'] {
${roles(all[id].light)}
  }
  :root:where([data-look='material'])[data-color='${id}'][data-theme='dark'] {
${roles(all[id].dark)}
  }`),
    '}',
  ];
  return `${out.join('\n')}\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = css(await schemes());
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(CSS, 'utf8').replaceAll('\r\n', '\n') !== text) {
      console.error('✗ app/colors.css is out of date: node scripts/build-colors.mjs');
      process.exit(1);
    }
  } else fs.writeFileSync(CSS, text);
  console.log(`✓ app/colors.css: ${THEME_COLORS.length} colours, default ${DEFAULT_COLOR}`);
}
