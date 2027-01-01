// A sheet, a dialog or a drawer leaves the way it came (the iPhone).
//
// React takes a closed layer off the page at once, and what the finger just
// sent away was simply gone. The layer still closes at once, with its focus
// and the page behind it; what moves out is a picture of it: a copy that
// nothing can press, read out or find, gone after LEAVE_MS.

const LEAVE_MS = 300;
/** iOS's own curve for a sheet. */
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)';

/** `layer` is still on the page: called from the cleanup of its layout effect. */
export function leave(layer: HTMLElement): void {
  if (!layer.parentNode || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const panelOf = (root: Element) => root.querySelector<HTMLElement>('[data-sheet], .anim-drawer');
  const live = panelOf(layer);
  const pulled = live ? getComputedStyle(live).translate : 'none';
  const ghost = layer.cloneNode(true) as HTMLElement;

  // A copy has neither what was typed nor how far it was scrolled. A PIN is not copied: only its dots.
  const fields = ghost.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  layer.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('input, textarea').forEach((field, i) => {
    const copy = fields[i];
    copy?.removeAttribute('autofocus');
    if (!copy || field.type === 'checkbox' || field.type === 'radio' || field.type === 'file') return;
    if (field.type === 'password') copy.setAttribute('value', '');
    copy.value = field.type === 'password' ? '0'.repeat(field.value.length) : field.value;
  });
  for (const name of ['role', 'aria-modal', 'aria-labelledby', 'aria-describedby', 'tabindex']) ghost.removeAttribute(name);
  ghost.setAttribute('aria-hidden', 'true');
  ghost.inert = true;
  ghost.dataset.leaving = '';
  layer.parentNode.insertBefore(ghost, layer);
  const copies = ghost.querySelectorAll('*');
  layer.querySelectorAll('*').forEach((el, i) => {
    if (el.scrollTop) copies[i].scrollTop = el.scrollTop;
  });

  const timing: KeyframeAnimationOptions = { duration: LEAVE_MS, easing: EASE, fill: 'forwards' };
  const panel = panelOf(ghost);
  if (panel) {
    ghost.animate({ backgroundColor: 'transparent' }, timing);
    if (panel.dataset.dialog === 'basic') panel.animate({ opacity: 0, scale: '0.92' }, { ...timing, duration: 200 });
    else {
      panel.style.transition = 'none';
      const to = panel.classList.contains('anim-drawer') ? '100% 0' : '0 calc(100% + 40px)';
      panel.animate([{ translate: pulled === 'none' ? '0 0' : pulled }, { translate: to }], timing);
    }
  } else ghost.animate({ opacity: 0 }, { ...timing, duration: 200 });
  setTimeout(() => ghost.remove(), LEAVE_MS);
}
