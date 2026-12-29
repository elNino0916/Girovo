// How a press looks on the iPhone (app/ios-controls.css): no ripple, the
// pressed thing darkens or dims, by :active. WebKit gives a touch that state
// only where someone listens for touches. And the focus ring is shown only to
// who moves by keyboard: a finger needs none, and a sheet that opens puts the
// focus on its first button.

const MOVES = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

export function installPress(): void {
  const root = document.documentElement;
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
