'use client';

// Einstellungen → Darstellung → Farbe: the colour the app is drawn in, as a
// row of swatches (lib/theme-color.ts). Each is the colour's own primary, by
// day and by night (app/colors.css), so what is picked is what a button will
// look like; the whole app takes it at once. On a phone with Material You the
// wallpaper's colours come first and are the default.
//
// Native radio buttons under the swatches: the arrow keys, the focus and what
// a screen reader says come with them.

import { useId } from 'react';
import type { CSSProperties } from 'react';
import { hasWallpaperColors, setColorPref } from '@/lib/theme';
import { COLOR_MAJOR, DEFAULT_COLOR, THEME_COLORS, prefFor, swatchOf, type ThemeColor } from '@/lib/theme-color';
import { useT } from '@/lib/i18n/react';
import { CheckIcon, PaletteIcon, WallpaperIcon } from '../icons';
import { useColorPref } from '../ThemeToggle';
import { SegmentedItem } from './rows';

export function ColorItem() {
  const t = useT();
  const words = t.common.theme;
  const group = useId();
  const pref = useColorPref();
  // The page is drawn after the login, so the phone has long said what it has (mobile/bridges/appearance.ts).
  const wallpaper = hasWallpaperColors();
  const current = swatchOf(pref, wallpaper);
  const nameOf = (c: ThemeColor | null) => (c === null ? words.wallpaper
    : c === DEFAULT_COLOR ? words.colorDefault(words.colors[c], COLOR_MAJOR) : words.colors[c]);
  const swatches: (ThemeColor | null)[] = wallpaper ? [null, ...THEME_COLORS] : [...THEME_COLORS];

  return (
    <SegmentedItem icon={<PaletteIcon />} title={words.color} summary={nameOf(current)} setting="color" wide>
      <span role="radiogroup" aria-label={words.color} className="swatches">
        {swatches.map((c) => {
          const id = c ?? 'wallpaper';
          return (
            <label key={id} title={nameOf(c)} style={{ '--swatch': `var(--swatch-${id})`, '--on-swatch': `var(--on-swatch-${id})` } as CSSProperties}>
              <input
                type="radio"
                name={group}
                aria-label={nameOf(c)}
                checked={c === current}
                onChange={() => setColorPref(c === null ? 'auto' : prefFor(c, wallpaper))}
              />
              <span aria-hidden>{c === current ? <CheckIcon size={20} /> : c === null ? <WallpaperIcon size={20} /> : null}</span>
            </label>
          );
        })}
      </span>
    </SegmentedItem>
  );
}
