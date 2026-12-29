'use client';

// A module's own icon (docs/modules.md, "Icons"): a small drawing its package
// brings, or the channel's list for a module that is not installed yet.
//
// It is shown as a picture and never put into the page as markup: an SVG in
// an <img> runs no script and loads nothing from anywhere, whatever it holds.

import { ArchiveIcon } from '../icons';

export function ModuleIcon({ svg, size = 24 }: { svg: string | null | undefined; size?: number }) {
  // A module without an icon of its own, or one that is not installed and not listed with one.
  if (!svg) return <ArchiveIcon size={Math.round(size * 0.85)} />;
  return <img alt="" aria-hidden draggable={false} width={size} height={size} className="block shrink-0" style={{ width: size, height: size }} src={`data:image/svg+xml,${encodeURIComponent(svg)}`} />;
}
