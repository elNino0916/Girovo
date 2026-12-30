// How Girovo looks right now, read for a module's page (page.ts).
//
// The page is a frame of its own, so nothing of Girovo's style sheets
// reaches it. What it needs is handed in: the colours as they are computed
// right now (theme, the colour the user picked, black dark mode), and the
// faces of Girovo's type as bytes, since no address leads out of the frame.

import type { PageFont, PageLook } from './page-protocol.ts';

/** The custom properties the kit reads (page-kit.ts). A module's own styles may read them too. */
export const PAGE_TOKENS = [
  'paper', 'surface', 'inset', 'raised', 'ink', 'ink-2', 'ink-3', 'line', 'line-strong', 'field-line', 'field-bg', 'headline',
  'accent', 'accent-hover', 'accent-press', 'accent-ink', 'accent-soft', 'emphasis',
  'green', 'green-soft', 'red', 'red-soft', 'red-ink', 'amber', 'amber-soft', 'info', 'info-soft', 'focus',
  'chart-1', 'chart-2', 'chart-3', 'chart-4', 'chart-5', 'chart-6', 'chart-rest', 'chart-in', 'chart-out', 'chart-line', 'chart-grid', 'chart-axis',
  'md-sys-color-primary', 'md-sys-color-on-primary', 'md-sys-color-secondary-container', 'md-sys-color-on-secondary-container',
  'md-sys-color-on-surface-variant', 'md-sys-color-error', 'md-sys-color-on-error',
] as const;

export function pageLook(lang: string, veiled: boolean): PageLook {
  const root = document.documentElement;
  const computed = getComputedStyle(document.body);
  const tokens: Record<string, string> = {};
  for (const name of PAGE_TOKENS) {
    const value = computed.getPropertyValue(`--${name}`).trim();
    if (value) tokens[`--${name}`] = value;
  }
  return { theme: root.dataset.theme === 'dark' ? 'dark' : 'light', lang, veiled, tokens };
}

const SYMBOLS = 'Material Symbols Rounded';
const first = (families: string) => families.split(',')[0]?.trim().replace(/^["']|["']$/g, '') ?? '';

let kept: Promise<PageFont[]> | null = null;

/**
 * Girovo's text face and its icon face, as the page's own style sheets name
 * them, read once. A face that cannot be read is left out: the page is then
 * set in the system's.
 */
export function pageFonts(): Promise<PageFont[]> {
  kept ??= (async () => {
    const ui = first(getComputedStyle(document.body).getPropertyValue('--font-ui'));
    const wanted: { family: PageFont['family']; weight: string; style: string; range: string; url: string }[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of Array.from(rules)) {
        if (!(rule instanceof CSSFontFaceRule)) continue;
        const name = first(rule.style.getPropertyValue('font-family'));
        const family = name === SYMBOLS ? 'Girovo Symbols' : ui && name === ui ? 'Girovo UI' : null;
        const url = /url\(\s*["']?([^"')]+)["']?\s*\)/.exec(rule.style.getPropertyValue('src'))?.[1];
        if (!family || !url) continue;
        wanted.push({
          family,
          url: new URL(url, sheet.href ?? document.baseURI).href,
          weight: rule.style.getPropertyValue('font-weight').trim(),
          style: rule.style.getPropertyValue('font-style').trim(),
          range: rule.style.getPropertyValue('unicode-range').trim(),
        });
      }
    }
    const read = await Promise.all(wanted.map(async ({ url, ...face }): Promise<PageFont | null> => {
      try {
        const answer = await fetch(url);
        return answer.ok ? { ...face, bytes: await answer.arrayBuffer() } : null;
      } catch {
        return null;
      }
    }));
    return read.filter((font): font is PageFont => !!font);
  })();
  return kept;
}
