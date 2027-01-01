// The iPhone's tab bar: iOS's own, in Liquid Glass, over the page
// (ios/App/Girovo/TabBar.swift). The page says which places there are and
// which one is current (components/shell/BottomBar.tsx); it is gone while
// something lies over the page, whose layers a native bar would cover.

import { GirovoDevice } from '../native';
import { openLayers } from './back';

type Tabs = { labels: string[]; current: number };

let tabs: Tabs | null = null;
let sent = '';

/** What lies over the page and is no layer by its role: the intro, an open menu. */
const COVER = '.intro, m3e-menu:popover-open';

function sync(): void {
  const show = !!tabs && openLayers().length === 0 && !document.querySelector(COVER);
  const tint = getComputedStyle(document.documentElement).getPropertyValue('--md-primary').trim();
  const next = show && tabs ? { ...tabs, tint } : { labels: [], current: 0, tint: '' };
  const key = JSON.stringify(next);
  if (key === sent) return;
  sent = key;
  void GirovoDevice.setTabs(next).catch(() => {});
}

export function installTabs() {
  let frame = 0;
  const soon = () => {
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      sync();
    });
  };
  new MutationObserver(soon).observe(document.documentElement, { childList: true, subtree: true });
  // A menu stays in the page and only opens; the accent follows the theme and "Farbe".
  document.addEventListener('toggle', soon, true);
  new MutationObserver(soon).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-color'] });

  return {
    show: (labels: string[], current: number) => {
      tabs = { labels, current };
      soon();
    },
    hide: () => {
      tabs = null;
      soon();
    },
    onPick: (fn: (index: number) => void) => {
      const handle = GirovoDevice.addListener('tabPicked', (e) => fn(e.index));
      return () => void handle.then((h) => h.remove()).catch(() => {});
    },
  };
}
