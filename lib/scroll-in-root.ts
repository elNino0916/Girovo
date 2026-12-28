// Scrolling one element into view inside the app's scroll container
// ([data-scroll-root], components/Dashboard.tsx), and nowhere else.
//
// Element.scrollIntoView moves every box above the element that can scroll,
// also one that only hides its overflow: the desktop frame around the page.
// With `block: 'center'` on a row near a page's end the page could not centre
// it alone, so the frame moved too, and the whole window stood shifted up with
// an empty band below it (owner, 2026-12-28, searching in Einstellungen).
//
// Pure but for the DOM calls in scrollInRoot: no path aliases.

export type ScrollBlock = 'start' | 'center';

/** Where the root's scrollTop belongs, from the element's and the root's place on screen. */
export function scrollTopFor(
  block: ScrollBlock,
  el: { top: number; height: number },
  root: { top: number; height: number; scrollTop: number; scrollHeight: number },
  margin = 0,
): number {
  const offset = el.top - root.top + root.scrollTop;
  const wanted = block === 'start' ? offset - margin : offset - (root.height - el.height) / 2;
  return Math.max(0, Math.min(wanted, root.scrollHeight - root.height));
}

/** Scrolls `el` to the start or the middle of its scroll container; outside one, as the browser does. */
export function scrollInRoot(el: HTMLElement, block: ScrollBlock, behavior: ScrollBehavior = 'auto'): void {
  const root = el.closest<HTMLElement>('[data-scroll-root]');
  if (!root) {
    el.scrollIntoView({ block, behavior });
    return;
  }
  const a = el.getBoundingClientRect();
  const b = root.getBoundingClientRect();
  const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  const top = scrollTopFor(block, { top: a.top, height: a.height },
    { top: b.top + root.clientTop, height: root.clientHeight, scrollTop: root.scrollTop, scrollHeight: root.scrollHeight }, margin);
  root.scrollTo({ top, behavior });
}
