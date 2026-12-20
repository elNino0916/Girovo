// Company logos come from Brandfetch as square icons with the brand's own
// ground baked in: white for most, black for some (Netflix). On the dark
// theme a white square glares, on the light theme a black one weighs; the
// owner asked for both to go (2026-12-20). Where the ground is plain white or
// plain black, it is cut away from the edges inwards and the mark sits on the
// app's own tile. A single-colour mark that would then vanish (black on the
// dark tile, white on the light one) takes the text colour, as the bank logos
// are flipped (.logo-img in app/globals.css); drawn by components/transactions/Avatar.tsx. A coloured ground (Spotify's
// green) is the brand's own tile and stays; so does a coloured mark that
// would lose its contrast.

export type LogoTheme = 'light' | 'dark';

/** keep: the icon as it came, on the white tile. own: the mark alone, on the app's tile. */
export type AdaptedLogo = { kind: 'keep' } | { kind: 'own'; data: Uint8ClampedArray<ArrayBuffer> };

const INK: Record<LogoTheme, readonly [number, number, number]> = {
  dark: [232, 234, 237],
  light: [28, 30, 33],
};

const dist = (data: Uint8ClampedArray, i: number, c: readonly number[]) =>
  Math.hypot(data[i] - c[0], data[i + 1] - c[1], data[i + 2] - c[2]);

/** sRGB relative luminance, 0 to 1. */
const luminance = (r: number, g: number, b: number) => {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};

/** A border pixel this close to the ground is ground. */
const GROUND = 24;

/**
 * How much of a pixel is mark over a known ground: the least alpha that
 * explains its colour (a white ground: how far some channel fell below 255;
 * a black one: how far some channel rose above 0).
 */
const markAlpha = (data: Uint8ClampedArray, i: number, white: boolean) =>
  white
    ? Math.max(255 - data[i], 255 - data[i + 1], 255 - data[i + 2]) / 255
    : Math.max(data[i], data[i + 1], data[i + 2]) / 255;

/**
 * Decide and, where it helps, redraw a logo's pixels (RGBA, w × h) for the
 * theme. Pure: the canvas work lives in components/transactions/Avatar.tsx.
 */
export function adaptLogo(src: Uint8ClampedArray, w: number, h: number, theme: LogoTheme): AdaptedLogo {
  if (w < 8 || h < 8 || src.length !== w * h * 4) return { kind: 'keep' };
  const border: number[] = [];
  for (let x = 0; x < w; x++) border.push(x, x + (h - 1) * w);
  for (let y = 1; y < h - 1; y++) border.push(y * w, y * w + w - 1);

  const data = new Uint8ClampedArray(src);
  const clear = border.filter((p) => data[p * 4 + 3] < 16).length / border.length;
  if (clear < 0.8) {
    // An opaque ground: plain white or plain black all round, or the icon stays.
    const opaque = border.filter((p) => data[p * 4 + 3] > 240);
    if (opaque.length < border.length * 0.9) return { kind: 'keep' };
    const ground = [0, 1, 2].map((c) => opaque.reduce((s, p) => s + data[p * 4 + c], 0) / opaque.length);
    if (opaque.filter((p) => dist(data, p * 4, ground) < GROUND).length < opaque.length * 0.9) return { kind: 'keep' };
    const white = Math.min(...ground) > 232;
    const black = Math.max(...ground) < 28;
    if (!white && !black) return { kind: 'keep' };
    // White on the light theme is the white tile already.
    if (white && theme === 'light') return { kind: 'keep' };
    const bg = white ? 255 : 0;

    // A mark in one colour (Corsair, Apple, IONOS): every pixel of the ground's
    // colour is ground, the counters of its letters too.
    const sure: number[] = [];
    for (let p = 0; p < w * h; p++) if (markAlpha(data, p * 4, white) > 0.6) sure.push(p);
    if (sure.length) {
      const mean = [0, 1, 2].map((c) => sure.reduce((t, p) => t + data[p * 4 + c], 0) / sure.length);
      if (sure.filter((p) => dist(data, p * 4, mean) < 70).length >= sure.length * 0.95) {
        for (let p = 0; p < w * h; p++) unmatPixel(data, p, white, bg);
        return finish(data, w, h, theme);
      }
    }

    // The ground, from the edges inwards (mostly ground: under half mark), so
    // a white letter inside a coloured mark stays; then the rim beside it.
    const ground1 = new Uint8Array(w * h);
    const stack = border.filter((p) => markAlpha(data, p * 4, white) < 0.5);
    for (const p of stack) ground1[p] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w;
      const y = (p - x) / w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) {
        if (q >= 0 && !ground1[q] && markAlpha(data, q * 4, white) < 0.5) {
          ground1[q] = 1;
          stack.push(q);
        }
      }
    }
    const unmat = (p: number) => unmatPixel(data, p, white, bg);
    const isGround = (q: number) => ground1[q] === 1;
    const rim: number[] = [];
    for (let p = 0; p < w * h; p++) {
      if (ground1[p]) continue;
      const x = p % w;
      const y = (p - x) / w;
      if ((x > 0 && isGround(p - 1)) || (x < w - 1 && isGround(p + 1)) || (y > 0 && isGround(p - w)) || (y < h - 1 && isGround(p + w))) rim.push(p);
    }
    for (let p = 0; p < w * h; p++) if (ground1[p]) unmat(p);
    // A rim pixel that is nearly all mark is the mark: its own colour, opaque.
    for (const p of rim) unmat(p);
  }

  return finish(data, w, h, theme);
}

/** A pixel over a white or black ground, the ground taken out: the mark's own colour, as much alpha as it holds. */
function unmatPixel(data: Uint8ClampedArray<ArrayBuffer>, p: number, white: boolean, bg: number) {
  const i = p * 4;
  const a = markAlpha(data, i, white);
  if (a <= 0.02) {
    data[i + 3] = 0;
    return;
  }
  // Nearly all mark: the mark, as it is.
  if (a >= 0.85) return;
  // Over black, dark shades of the mark (Netflix's darker reds) are its own,
  // not see-through: only what is near black fades, in the mark's colour.
  if (!white) {
    if (a >= 0.4) return;
    data[i + 3] = a <= 0.12 ? 0 : Math.round(data[i + 3] * ((a - 0.12) / 0.28));
    return;
  }
  for (let c = 0; c < 3; c++) data[i + c] = Math.round((data[i + c] - (1 - a) * bg) / a);
  data[i + 3] = Math.round(data[i + 3] * a);
}

/** The mark alone: on the theme's tile as it is, in the text colour when it would vanish there, or the icon back. */
function finish(data: Uint8ClampedArray<ArrayBuffer>, w: number, h: number, theme: LogoTheme): AdaptedLogo {
  // What is left of the mark: how light, how colourful, how much of it.
  let weight = 0;
  let lum = 0;
  let chroma = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    if (a < 0.05) continue;
    weight += a;
    lum += a * luminance(data[i], data[i + 1], data[i + 2]);
    chroma += a * (Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2])) / 255;
  }
  if (weight < w * h * 0.01) return { kind: 'keep' };
  lum /= weight;
  chroma /= weight;

  // Too faint on the theme's tile: a single-colour mark takes the text
  // colour; a coloured one keeps its white tile (recoloured, it would not be the brand).
  const faint = theme === 'dark' ? lum < 0.1 : lum > 0.7;
  if (faint) {
    if (chroma > 0.25) return { kind: 'keep' };
    const ink = INK[theme];
    for (let i = 0; i < data.length; i += 4) {
      data[i] = ink[0];
      data[i + 1] = ink[1];
      data[i + 2] = ink[2];
    }
  }
  return { kind: 'own', data };
}
