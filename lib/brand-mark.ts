// The Girovo mark, "G€": a G whose left side carries the euro sign's two
// bars. One geometry for every place the mark appears — the masthead plate
// (components/shell/BrandMark.tsx), the favicon (app/layout.tsx), the app
// icon and the installer images (scripts/build-brand-assets.mjs).
//
// Drawn on a 512 grid inside a rounded plate. All strokes are round-capped;
// the G is a 136-radius arc around (274, 256), open to the upper right, whose
// lower end turns inward as the G's bar. The euro bars cross its left side
// and stand out past it, as on a "€".

export const MARK_GRID = 512;
/** Corner radius of the plate on the 512 grid (the app icon's squircle-ish corner). */
export const MARK_PLATE_RADIUS = 112;

/** The G: the arc and the bar its lower end turns into. */
export const MARK_ARC = 'M361.4 151.8A136 136 0 1 0 405.1 292H280';
export const MARK_ARC_WIDTH = 46;
/** The euro sign's two bars. */
export const MARK_BARS = 'M100 222H244M100 292H208';
export const MARK_BAR_WIDTH = 40;

/**
 * A source build's sign (lib/edition.ts), in place of the G€, which is
 * Girovo's logo: a pair of code brackets in the same round strokes.
 */
export const SOURCE_BRACKETS = 'M204 152L100 256L204 360M308 152L412 256L308 360';

/** The mark's strokes, for an SVG on the 512 grid: the G€, or a source build's brackets. */
export function markStrokes(source = false): { d: string; width: number }[] {
  return source
    ? [{ d: SOURCE_BRACKETS, width: MARK_ARC_WIDTH }]
    : [{ d: MARK_ARC, width: MARK_ARC_WIDTH }, { d: MARK_BARS, width: MARK_BAR_WIDTH }];
}

/** The mark as a standalone SVG document: `ink` on a `plate`-coloured rounded square. */
export function markSvg({ plate, ink, size, source = false }: { plate: string; ink: string; size?: number; source?: boolean }): string {
  const dims = size ? ` width="${size}" height="${size}"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MARK_GRID} ${MARK_GRID}"${dims}>` +
    `<rect width="${MARK_GRID}" height="${MARK_GRID}" rx="${MARK_PLATE_RADIUS}" fill="${plate}"/>` +
    `<g fill="none" stroke="${ink}" stroke-linecap="round" stroke-linejoin="round">` +
    markStrokes(source).map((s) => `<path d="${s.d}" stroke-width="${s.width}"/>`).join('') +
    `</g></svg>`
  );
}
