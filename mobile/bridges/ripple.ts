// Material's ripple and the top app bar's scroll state, for the Android page.
//
// The ripple spreads from where the finger landed to the farthest corner of
// what was pressed, and fades once the finger lifts (app/android.css,
// [data-ripple]). It is drawn as the element's own background image, so it
// needs no extra element, follows the element's corners and changes none of
// its layout. M3E's controls draw a ripple of their own, which ends where a
// press ends in a native list: once the finger turns out to be scrolling.
//
// A finger that lands to scroll must not look like a press (owner,
// 2026-12-29: every scroll began with a row's ripple). As in a native list,
// a touch waits a moment before it shows: a scroll or a move within that
// moment shows nothing, a quick tap shows its ripple as the finger lifts.
//
// The top app bar takes a container colour once the page scrolls under it
// (<html data-scrolled>, Material's on-scroll container colour).

const PRESSABLE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="option"], summary';
/** Pressables with a pressed state of their own: the switch's handle, the navigation bar's pill. */
const OWN_STATE = '[role="switch"], [data-nav-item], [data-segmented] > button';

/** How long a touch waits before it shows as a press (Android's own tap timeout), and how far it may move meanwhile. */
export const PRESS_DELAY_MS = 100;
export const PRESS_SLOP_PX = 8;

/** What a touch that has not shown yet becomes: a move past the slop or a scroll taken by the browser shows nothing. */
export function pressOutcome(event: 'move' | 'cancel' | 'up' | 'wait', movedPx: number): 'show' | 'drop' | 'keep' {
  if (event === 'cancel') return 'drop';
  if (movedPx > PRESS_SLOP_PX) return 'drop';
  return event === 'move' ? 'keep' : 'show';
}

function ripple(): void {
  document.addEventListener(
    'pointerdown',
    (down) => {
      if (!down.isPrimary || down.button > 0) return;
      const el = (down.target as Element | null)?.closest<HTMLElement>(PRESSABLE);
      if (!el || el.matches(OWN_STATE) || (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') return;
      const box = el.getBoundingClientRect();
      const x = down.clientX - box.left;
      const y = down.clientY - box.top;
      const max = Math.hypot(Math.max(x, box.width - x), Math.max(y, box.height - y));
      let shown = false;
      const show = () => {
        if (shown) return;
        shown = true;
        el.style.setProperty('--m3e-ripple-x', `${x}px`);
        el.style.setProperty('--m3e-ripple-y', `${y}px`);
        el.style.setProperty('--m3e-ripple-max', `${max}px`);
        // Restart: a second press on the same element begins a new ripple.
        el.removeAttribute('data-ripple');
        void el.offsetWidth;
        el.dataset.ripple = 'in';
      };
      // A mouse or a pen presses at once; a finger may be about to scroll.
      const waits = down.pointerType === 'touch';
      let dropped = false;
      const moved = (e: PointerEvent) => Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY);
      const timer = waits ? setTimeout(() => { if (!dropped) show(); }, PRESS_DELAY_MS) : 0;
      const move = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId || shown) return;
        if (pressOutcome('move', moved(e)) === 'drop') dropped = true;
      };
      if (waits) window.addEventListener('pointermove', move, { passive: true });
      else show();

      const lift = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        window.removeEventListener('pointerup', lift);
        window.removeEventListener('pointercancel', lift);
        window.removeEventListener('pointermove', move);
        clearTimeout(timer);
        if (!shown) {
          if (dropped || pressOutcome(e.type === 'pointercancel' ? 'cancel' : 'up', moved(e)) === 'drop') return;
          // A quick tap: its ripple begins as the finger lifts.
          show();
        } else if (e.type === 'pointercancel') {
          // The browser took the touch for scrolling after all: the press is over at once.
          el.removeAttribute('data-ripple');
          return;
        }
        // Let a quick tap's ripple reach the edge before it fades.
        setTimeout(() => {
          if (el.dataset.ripple !== 'in') return;
          el.dataset.ripple = 'out';
          el.addEventListener(
            'animationend',
            () => {
              if (el.dataset.ripple === 'out') el.removeAttribute('data-ripple');
            },
            { once: true },
          );
        }, 120);
      };
      window.addEventListener('pointerup', lift);
      window.addEventListener('pointercancel', lift);
    },
    { passive: true },
  );
}

type M3eRipple = HTMLElement & { hide(): void };

/**
 * M3E holds its ripple until the finger lifts — through a whole scroll that
 * began on a menu item or a chip, so the scroll looked like a press. The
 * browser says when it takes a touch for scrolling (pointercancel); the
 * press is over then.
 */
function endM3ePressOnScroll(): void {
  document.addEventListener(
    'pointerdown',
    (down) => {
      if (down.pointerType !== 'touch' || !down.isPrimary) return;
      const host = down.composedPath().find(
        (n): n is HTMLElement => n instanceof HTMLElement && !!n.shadowRoot?.querySelector('m3e-ripple'),
      );
      if (!host) return;
      const end = (e: PointerEvent) => {
        if (e.pointerId !== down.pointerId) return;
        window.removeEventListener('pointerup', end);
        window.removeEventListener('pointercancel', end);
        if (e.type === 'pointercancel') host.shadowRoot?.querySelectorAll<M3eRipple>('m3e-ripple').forEach((r) => r.hide());
      };
      window.addEventListener('pointerup', end);
      window.addEventListener('pointercancel', end);
    },
    { passive: true },
  );
}

function scrollState(): void {
  const root = document.documentElement;
  document.addEventListener(
    'scroll',
    (e) => {
      const el = e.target as HTMLElement | null;
      if (!el?.matches?.('[data-scroll-root]')) return;
      const scrolled = el.scrollTop > 0;
      if (scrolled !== root.hasAttribute('data-scrolled')) root.toggleAttribute('data-scrolled', scrolled);
    },
    { capture: true, passive: true },
  );
}

/** `drawn` false: no ripple of Girovo's own (the iPhone, ./press.ts). */
export function installRipple(drawn: boolean): void {
  if (drawn) ripple();
  endM3ePressOnScroll();
  scrollState();
}
