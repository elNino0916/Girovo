// How a press looks and feels on the iPhone (app/ios-controls.css): what is
// pressed gives way under the finger, glass swells towards it, and both
// spring back; a light spreads from where the finger is; a row darkens and
// its picture gives way. The icon then plays what it stands for: "Neu laden"
// turns, the bin shakes, a copied text's tick pops in.
//
// By script and not by :active, which a quick tap is over before anyone sees:
// a press shows for SHOWN_MS at least. The movement is the browser's own
// animation (scale alone), so it leaves no style behind and disturbs no
// transition of the thing itself. "Bewegung reduzieren" keeps the shades and
// drops every movement.
//
// And the focus ring is shown only to who moves by keyboard: a finger needs
// none, and a sheet that opens puts the focus on its first button.

import { springEasing } from '@/lib/spring';
import { GirovoDevice } from '../native';

const MOVES = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

const PRESSABLE = 'button, a[href], summary, [role="button"], [role="tab"], [role="option"], [data-pressable], input[role="switch"], input[type="checkbox"]';
/** Pressed as a whole, from edge to edge: it changes its shade and keeps its size. */
const ROW = '[data-item], [data-tx-row], [data-account-row], [role="option"], [data-options] > li > *, summary';
/** Moved by the style sheet: the segmented control's thumb, the switch's, the check mark. */
const OWN = 'input, [role="tab"], .ios-segmented > button';
/** Liquid Glass grows under a finger. */
const GLASS = '[data-topbar] [data-icon-button], [data-ask-bar] [data-icon-button], [data-search-bar] [data-icon-button]';

const SHOWN_MS = 100;
/** A row waits this long, so a list that is scrolled does not flash. */
const ROW_WAIT_MS = 45;
/** By how much a side gives way, in px: the same for a chip and for a wide button. */
const GIVE_PX = 12;

const still = matchMedia('(prefers-reduced-motion: reduce)');
let spring = '';

type Press = { el: HTMLElement; part: HTMLElement | null; anim?: Animation; timer?: ReturnType<typeof setTimeout>; at: number; pointer: number };
let press: Press | null = null;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** What of a row moves: the picture it starts with. */
function rowPicture(row: HTMLElement): HTMLElement | null {
  const first = row.firstElementChild;
  if (!(first instanceof HTMLElement)) return null;
  const { width, height } = first.getBoundingClientRect();
  return width > 0 && width <= 64 && height <= 64 ? first : null;
}

function show(p: Press, scale: number): void {
  p.at = performance.now();
  p.el.dataset.pressed = '';
  p.el.querySelector<HTMLElement>('input[role="switch"], input[type="checkbox"]')?.setAttribute('data-pressed', '');
  if (!p.part || still.matches) return;
  p.anim = p.part.animate({ scale: String(scale) }, { duration: 130, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)', fill: 'forwards' });
}

function settle(p: Press): void {
  p.el.removeAttribute('data-pressed');
  p.el.querySelector('[data-pressed]')?.removeAttribute('data-pressed');
  if (!p.part || !p.anim) return;
  const from = getComputedStyle(p.part).scale;
  p.anim.cancel();
  p.part.animate([{ scale: from === 'none' ? '1' : from }, { scale: '1' }], { duration: 560, easing: spring });
}

function begin(down: PointerEvent): void {
  if (!down.isPrimary || down.button > 0) return;
  const el = (down.target as Element | null)?.closest<HTMLElement>(PRESSABLE);
  if (!el || el.matches(':disabled, [aria-disabled="true"]')) return;
  if (press) end(true);
  const box = el.getBoundingClientRect();
  el.style.setProperty('--press-x', `${Math.round(down.clientX - box.left)}px`);
  el.style.setProperty('--press-y', `${Math.round(down.clientY - box.top)}px`);
  const row = el.matches(ROW) && !el.matches('.ios-btn, .ios-chip, .ios-icon-btn');
  const p: Press = { el, part: el.matches(OWN) ? null : row ? rowPicture(el) : el, at: 0, pointer: down.pointerId };
  press = p;
  if (!row) {
    const side = Math.max(box.width, box.height, 1);
    show(p, el.matches(GLASS) ? 1.14 : clamp(1 - GIVE_PX / side, 0.88, 0.985));
  } else if (down.pointerType === 'mouse') show(p, 0.88);
  else p.timer = setTimeout(() => { p.timer = undefined; show(p, 0.88); }, ROW_WAIT_MS);
}

/** `scrolled`: the finger turned out to be moving the page. */
function end(scrolled: boolean): void {
  const p = press;
  if (!p) return;
  press = null;
  if (p.timer !== undefined) {
    clearTimeout(p.timer);
    if (scrolled) return;
    show(p, 0.88);
  }
  const left = scrolled ? 0 : SHOWN_MS - (performance.now() - p.at);
  if (left <= 0) settle(p);
  else setTimeout(() => settle(p), left);
}

// ---------------------------------------------------------------------------
// The icon's own movement
// ---------------------------------------------------------------------------

const turn = (deg: number): Keyframe[] => [{ transform: 'none' }, { transform: `rotate(${deg}deg)` }];
const hop = (x: number, y: number): Keyframe[] => [
  { transform: 'none', easing: 'ease-out' }, { transform: `translate(${x}px, ${y}px)`, offset: 0.25 }, { transform: 'none' },
];
const shake = (deg: number, transformOrigin = 'center'): Keyframe[] =>
  [0, -1, 0.85, -0.6, 0.35, 0].map((k) => ({ transform: `rotate(${k * deg}deg)`, transformOrigin }));
const bounce: Keyframe[] = [
  { transform: 'none', easing: 'ease-out' }, { transform: 'scale(1.28)', offset: 0.25 }, { transform: 'none' },
];

/** By the name the page has for it (components/icons.tsx); any other bounces. */
const PLAYS: Record<string, Keyframe[]> = {
  refresh: turn(360),
  settings: turn(120),
  add: turn(90),
  close: turn(90),
  swap_vert: turn(180),
  swap_horiz: turn(180),
  history: turn(-360),
  undo: turn(-360),
  delete: shake(16),
  lock: shake(12),
  notifications: shake(22, '50% 10%'),
  share: hop(0, -5),
  upload: hop(0, -5),
  download: hop(0, 5),
  move_to_inbox: hop(0, 5),
  open_in_new: hop(3, -3),
  logout: hop(5, 0),
};
/** Chevrons turn with what they open. */
const QUIET = new Set(['chevron_right', 'chevron_left', 'expand_more', 'expand_less']);

const ICON = '.ms-icon[data-ms]';
const POP: Keyframe[] = [{ transform: 'scale(0.3)', opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: 'none', opacity: 1 }];

let watch: MutationObserver | undefined;
let watchEnd: ReturnType<typeof setTimeout> | undefined;

/** Another icon in the pressed one's place (the eye struck through, the tick after copying) pops in. */
function watchIcon(button: HTMLElement): void {
  watch?.disconnect();
  clearTimeout(watchEnd);
  const known = new WeakSet<Element>(button.querySelectorAll(ICON));
  watch = new MutationObserver((changes) => {
    for (const change of changes) {
      const now = change.type === 'attributes' ? [change.target as Element] : [...button.querySelectorAll(ICON)].filter((i) => !known.has(i));
      for (const icon of now) {
        known.add(icon);
        icon.getAnimations().forEach((a) => a.cancel());
        icon.animate(POP, { duration: 420, easing: spring });
      }
    }
  });
  watch.observe(button, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-ms'] });
  watchEnd = setTimeout(() => watch?.disconnect(), 2600);
}

function playIcon(click: MouseEvent): void {
  const button = (click.target as Element | null)?.closest<HTMLElement>('button, a[href], [role="button"]');
  if (!button || button.matches(':disabled, [aria-disabled="true"]')) return;
  if (button.matches('.ios-icon-btn, .ios-btn:is([data-variant="primary"], [data-variant="danger"])')) {
    void GirovoDevice.haptic({ kind: 'tap' }).catch(() => {});
  }
  if (still.matches || button.matches(ROW)) return;
  watchIcon(button);
  for (const icon of button.querySelectorAll<HTMLElement>(ICON)) {
    if (QUIET.has(icon.dataset.ms!) || icon.getAnimations().length) continue;
    icon.animate(PLAYS[icon.dataset.ms!] ?? bounce, { duration: 620, easing: spring });
  }
}

export function installPress(): void {
  const root = document.documentElement;
  spring = springEasing(0.42);
  document.addEventListener('pointerdown', begin, { capture: true, passive: true });
  window.addEventListener('pointerup', (e) => { if (e.pointerId === press?.pointer) end(false); }, true);
  window.addEventListener('pointercancel', (e) => { if (e.pointerId === press?.pointer) end(true); }, true);
  document.addEventListener('click', playIcon, true);

  document.addEventListener('touchstart', () => root.removeAttribute('data-keys'), { passive: true });
  document.addEventListener('keydown', (e) => {
    if (MOVES.has(e.key)) root.dataset.keys = '';
  }, true);

  // Without WebKit's bar over the keyboard (KeyboardBar.swift), a tap beside
  // the field is what puts the number pad away.
  document.addEventListener('click', (e) => {
    const field = document.activeElement;
    if (!(field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)) return;
    if (field instanceof HTMLInputElement && ['checkbox', 'radio'].includes(field.type)) return;
    const on = e.target as Element | null;
    if (!on?.closest('input, textarea, select, label, button, a, summary, [role="button"], [role="option"], [role="menuitem"], .ios-box')) field.blur();
  });
}
