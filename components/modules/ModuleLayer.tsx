'use client';

// The layer a module opens over its place (lib/contracts/host.ts girovo.page
// `layer`): a dialog of Girovo's with Girovo's title row and close button,
// and under the title a frame the module draws into. What the user does
// there goes to the module's place as events of the surface "layer".
//
// The dialog is Girovo's to close: its X, Escape and a press beside it close
// it and tell the module. A dialog that asks for a PIN or a TAN is never
// this one.

import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from '@/lib/i18n/react';
import { PageFrame } from '@/lib/kernel/page';
import { pageFonts, pageLook } from '@/lib/kernel/page-look';
import { pagePressed, registerLayer, type OpenPage } from '@/lib/kernel/pages';
import { subscribeTheme } from '@/lib/theme';
import { useFints } from '../FintsProvider';
import { Dialog, Spinner } from '../ui';

/** The dialog's own room at its sides (components/ui/overlay.tsx Sheet). */
const INSET = 28;

export type LayerState = {
  /** Counts the layers: a new one is a new frame. */
  n: number;
  module: string;
  /** The module's name, for the frame. */
  name: string;
  /** The place it was opened from: its events go there. */
  page: OpenPage;
  title: string;
  description: string;
  size: 'sm' | 'md';
  /** Something is typed in it: a press beside it does not close it. */
  keep: boolean;
  open: boolean;
  /** The frame is up and takes drawings. */
  ready(): void;
};

export function ModuleLayer({ layer, onClose }: { layer: LayerState; onClose: () => void }) {
  const t = useT();
  const { locale } = useLocale();
  const { privacy } = useFints();
  const holder = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState(false);
  const [broken, setBroken] = useState(false);
  const frameRef = useRef<PageFrame | null>(null);
  const now = useRef({ onClose, locale, privacy });
  now.current = { onClose, locale, privacy };

  /** Girovo's look with the colour of the sheet the frame lies on: the foot that stays in sight is drawn on it. */
  const lookNow = () => {
    const look = pageLook(now.current.locale, now.current.privacy);
    const sheet = holder.current?.closest('[data-sheet]');
    const ground = sheet ? getComputedStyle(sheet).backgroundColor : '';
    return ground ? { ...look, tokens: { ...look.tokens, '--g-ground': ground } } : look;
  };
  /** No taller than the dialog has room for: a long form scrolls in its frame, and its buttons stay in sight. */
  const fit = () => {
    const frame = frameRef.current?.element;
    const sheet = holder.current?.closest('[data-sheet]');
    if (!frame || !sheet) return;
    // What stands over the frame in the sheet, the sheet's own foot room, and the room the dialog keeps to the window's edges.
    const above = frame.getBoundingClientRect().top - sheet.getBoundingClientRect().top;
    frame.style.maxHeight = `${Math.max(160, Math.floor(window.innerHeight - 48 - above - 28))}px`;
  };

  const { module, page, n } = layer;
  useEffect(() => {
    const at = holder.current;
    if (!at) return;
    let gone = false;
    const frame = new PageFrame(layer.name, {
      event: (event, count, press) => {
        if (press) pagePressed(module, Date.now(), page);
        void page.call('event', { ...event, surface: 'layer' }).catch(() => {}).finally(() => frame.settled(count));
      },
      escape: () => now.current.onClose(),
      drawn: () => !gone && setDrawn(true),
      size: (h) => {
        if (!gone) frame.element.style.height = `${h}px`;
      },
      failed: () => !gone && setBroken(true),
    }, { shape: 'auto', inset: INSET, ground: true });
    frameRef.current = frame;
    frame.element.className = 'block border-0';
    frame.element.style.width = `calc(100% + ${2 * INSET}px)`;
    frame.element.style.marginInline = `-${INSET}px`;
    frame.element.style.height = '0px';
    frame.element.style.maxHeight = 'max(160px, calc(100dvh - 264px))';
    at.append(frame.element);
    fit();
    window.addEventListener('resize', fit);
    frame.look(lookNow());
    void pageFonts().then((fonts) => !gone && fonts.length > 0 && frame.look(lookNow(), fonts));
    const unregister = registerLayer(module, { n, draw: (drawing) => frame.draw(drawing) });
    layer.ready();
    return () => {
      gone = true;
      window.removeEventListener('resize', fit);
      unregister();
      frame.remove();
      if (frameRef.current === frame) frameRef.current = null;
    };
    // One frame per layer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [module, n]);

  useEffect(() => {
    const tell = () => frameRef.current?.look(lookNow());
    tell();
    return subscribeTheme(tell);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, privacy]);

  // The title row grew or shrank: the frame has other room.
  useEffect(fit, [layer.title, layer.description, layer.size]);

  return (
    <Dialog open={layer.open} onClose={onClose} onBackdrop={layer.keep ? () => {} : undefined} title={layer.title} description={layer.description || undefined} size={layer.size}>
      <div className="relative min-h-16">
        <div ref={holder} style={{ visibility: drawn && !broken ? 'visible' : 'hidden' }} />
        {!drawn && !broken && (
          <div role="status" aria-label={t.settings.modulesPage.page.opening} className="absolute inset-0 grid place-items-center text-ink-3">
            <Spinner size={24} />
          </div>
        )}
        {broken && <p className="text-[15px] leading-snug text-ink-2">{t.settings.modulesPage.page.stopped}</p>}
      </div>
    </Dialog>
  );
}
