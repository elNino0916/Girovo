// Farbe: the one colour Girovo is drawn in, for everything that can be pressed
// and the surfaces around it (Material's roles, app/colors.css).
//
// Every major version has a colour of its own (Girovo 6 blue, Girovo 7 green).
// It is what the app has until someone picks another, and whoever keeps the
// default moves on to the next version's colour with it: the default is stored
// as 'auto', never as the colour's name. A new major version gets its colour
// in MAJOR_COLORS; then `node scripts/build-colors.mjs` writes the CSS again.
//
// No red, orange, yellow or leaf green here: those carry a value (an error,
// vorgemerkt, a credit), and a button in one of them would read as it.
//
// Free of the DOM, for the pre-paint script (app/layout.tsx), the generator
// and the tests; lib/theme.ts puts the choice on the page.

/** In the order the setting shows them: once around the colour wheel, then grey. */
export const THEME_COLORS = ['green', 'cyan', 'blue', 'violet', 'pink', 'grey'] as const;
export type ThemeColor = (typeof THEME_COLORS)[number];

/** 'auto': the version's own colour, on a phone with Material You the wallpaper's. */
export type ColorPref = ThemeColor | 'auto';

export const COLOR_KEY = 'fints.color';

export const MAJOR_COLORS: Readonly<Record<number, ThemeColor>> = { 6: 'blue', 7: 'green', 8: 'violet' };

/** The major version this source is, whose colour is the default. */
export const COLOR_MAJOR = 8;
export const DEFAULT_COLOR: ThemeColor = MAJOR_COLORS[COLOR_MAJOR];

export const isThemeColor = (v: unknown): v is ThemeColor => (THEME_COLORS as readonly unknown[]).includes(v);

/** A stored value as the choice it is; anything unknown is the default. */
export const colorPrefOf = (v: unknown): ColorPref => (isThemeColor(v) ? v : 'auto');

/**
 * What picking a swatch stores. The version's own colour is 'auto', so it
 * follows the next major version. With the wallpaper's colours at hand 'auto'
 * means those, and the version's colour is a choice like any other.
 */
export const prefFor = (color: ThemeColor, wallpaper: boolean): ColorPref => (color === DEFAULT_COLOR && !wallpaper ? 'auto' : color);

/** The swatch a choice stands on; null: the wallpaper's. */
export const swatchOf = (pref: ColorPref, wallpaper: boolean): ThemeColor | null => (pref !== 'auto' ? pref : wallpaper ? null : DEFAULT_COLOR);
