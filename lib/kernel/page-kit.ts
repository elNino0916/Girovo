// The kit: Girovo's look for a module's page (docs/modules.md, "Pages").
//
// A module's page is drawn in a frame of its own, so none of Girovo's style
// sheets reach it. This one is put into every such frame. It reads Girovo's
// colours from custom properties the window hands in with each look
// (page.ts PAGE_TOKENS), so a page follows the theme and the colour the
// user picked without knowing either.
//
// Classes begin with "g-". A module's own style sheet comes after this one
// and may add to it.

export const KIT_CSS = `
*, *::before, *::after { box-sizing: border-box; }
html, body { height: 100%; margin: 0; }
html { color-scheme: light; }
html[data-theme="dark"] { color-scheme: dark; }
body {
  display: flex; flex-direction: column;
  background: var(--raised); color: var(--ink);
  font: 400 16px/24px "Girovo UI", "Segoe UI", system-ui, sans-serif;
  -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
}
h2, h3, h4, p, ul, ol, dl, dd, fieldset { margin: 0; padding: 0; }
ul, ol { list-style: none; }
fieldset { border: 0; min-width: 0; }
button, input, select { font: inherit; color: inherit; }
[hidden] { display: none !important; }
:focus-visible { outline: 2px solid var(--focus, var(--accent)); outline-offset: 2px; }

::selection { background: color-mix(in srgb, var(--accent) 24%, transparent); }
#g-body {
  flex: 1 1 auto; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 20px 24px;
  scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--ink) 26%, transparent) transparent;
}
#g-foot { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; border-top: 1px solid var(--line); padding: 12px 24px; }
@media (max-width: 480px) {
  #g-body { padding: 20px 16px; }
  #g-foot { padding: 12px 16px; flex-direction: column-reverse; }
  #g-foot > .g-button { width: 100%; }
  .g-wide-only { display: none !important; }
}

.g-text { font-size: 16px; line-height: 24px; color: var(--ink-2); }
.g-small { font-size: 14px; line-height: 20px; color: var(--ink-3); }
.g-strong { font-weight: 500; }
.g-title { font-size: 16px; line-height: 24px; font-weight: 500; color: var(--headline); }
.g-section { margin-top: 24px; border-top: 1px solid var(--line); padding-top: 20px; }
.g-label { display: block; margin-bottom: 6px; font-size: 14px; line-height: 20px; font-weight: 500; color: var(--ink-2); }
.g-subhead { flex: 0 0 100%; padding: 8px 0 4px; font-size: 12px; line-height: 18px; font-weight: 500; color: var(--ink-3); }
.g-error { font-size: 14px; line-height: 20px; font-weight: 500; color: var(--red); }
.g-stack { display: grid; gap: 12px; }
.g-grow { flex: 1 1 0; min-width: 0; }
.g-mt-1 { margin-top: 4px; } .g-mt-2 { margin-top: 8px; } .g-mt-3 { margin-top: 12px; } .g-mt-5 { margin-top: 20px; } .g-mt-6 { margin-top: 24px; }
.g-line { display: flex; align-items: center; gap: 8px; }

.g-list { margin-top: 8px; }
.g-row { display: flex; align-items: flex-start; gap: 12px; border-bottom: 1px solid var(--line); padding: 10px 0; }
.g-row--center { align-items: center; gap: 0 12px; padding: 8px 0; flex-wrap: wrap; }
.g-row:last-child { border-bottom: 0; }

.g-money { font-variant-numeric: tabular-nums; white-space: nowrap; font-size: 16px; font-weight: 500; text-align: right; }
.g-money--credit { color: var(--green); }

.g-plate { display: grid; place-items: center; flex: none; width: 32px; height: 32px; border-radius: 9999px; background: var(--inset); color: var(--ink-2); }
.g-plate svg { display: block; }
/* A glyph of Girovo's icon face, by its name: <span class="g-symbol">receipt_long</span>. */
.g-symbol {
  display: inline-block; overflow: hidden; flex: none; width: 1em; height: 1em; font-size: 18px;
  font-family: "Girovo Symbols"; font-weight: normal; font-style: normal; line-height: 1; letter-spacing: normal;
  text-transform: none; white-space: nowrap; direction: ltr; font-feature-settings: "liga";
  font-variation-settings: "FILL" 0, "wght" 400, "GRAD" 0, "opsz" 24; user-select: none;
}
.g-plate > .g-symbol { font-size: 16px; }
/* Until the icon face is there a glyph's name would stand in its place as letters. */
html:not([data-symbols]) .g-symbol { visibility: hidden; }

.g-select {
  display: block; width: 100%; height: 56px; padding: 0 44px 0 16px;
  border: 1px solid var(--md-sys-color-outline, var(--field-line)); border-radius: 4px; background-color: transparent;
  appearance: none; font-size: 16px; cursor: pointer;
  /* The caret is drawn in the text's own colour: a gradient needs no address and no second colour. */
  background-image: linear-gradient(45deg, transparent 50%, currentColor 50%), linear-gradient(135deg, currentColor 50%, transparent 50%);
  background-size: 5px 5px, 5px 5px; background-repeat: no-repeat;
  background-position: right 21px center, right 16px center;
}
.g-select option { background: var(--raised); color: var(--ink); }
.g-select:hover { border-color: var(--ink); }
.g-select:focus-visible { outline: 0; border-color: var(--md-sys-color-primary, var(--accent)); box-shadow: inset 0 0 0 1px var(--md-sys-color-primary, var(--accent)); }

.g-check { display: inline-flex; align-items: flex-start; gap: 14px; font-size: 16px; line-height: 22px; color: var(--ink); cursor: pointer; }
.g-check > input {
  appearance: none; flex: none; width: 18px; height: 18px; margin: 2px 0 0; border-radius: 2px; cursor: pointer;
  border: 2px solid var(--md-sys-color-on-surface-variant, var(--ink-2)); background: transparent;
  transition: background-color 120ms, border-color 120ms;
}
.g-check > input:checked {
  border-color: var(--md-sys-color-primary, var(--accent)); background-color: var(--md-sys-color-primary, var(--accent));
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 18 18' fill='none' stroke='white' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 9.5 3.2 3.2L14 5.8'/%3E%3C/svg%3E");
}
html[data-theme="dark"] .g-check > input:checked { background-blend-mode: difference; }
.g-check > input:disabled { opacity: 0.38; cursor: not-allowed; }
.g-check > span { min-width: 0; }
.g-check small { display: block; margin-top: 2px; font-size: 14px; line-height: 19px; color: var(--ink-3); }

.g-button {
  display: inline-flex; align-items: center; justify-content: center; gap: 8px;
  height: 40px; padding: 0 16px; border: 0; border-radius: 9999px; cursor: pointer; white-space: nowrap;
  font-size: 14px; line-height: 20px; font-weight: 500; letter-spacing: 0.006em;
  background: var(--md-sys-color-secondary-container, var(--accent-soft)); color: var(--md-sys-color-on-secondary-container, var(--ink));
  transition: border-radius 160ms, filter 120ms, background-color 120ms;
}
.g-button:hover { filter: brightness(0.96); }
html[data-theme="dark"] .g-button:hover { filter: brightness(1.12); }
.g-button:active { border-radius: 12px; }
.g-button--primary { background: var(--md-sys-color-primary, var(--accent)); color: var(--md-sys-color-on-primary, var(--accent-ink)); }
.g-button--tertiary { background: transparent; color: var(--md-sys-color-primary, var(--accent)); padding: 0 12px; }
.g-button--tertiary:hover { filter: none; background: color-mix(in srgb, currentColor 8%, transparent); }
.g-button--danger { background: var(--md-sys-color-error, var(--red)); color: var(--md-sys-color-on-error, #fff); }
.g-button--xs { height: 32px; padding: 0 12px; }
.g-button:disabled { cursor: not-allowed; filter: none; background: color-mix(in srgb, var(--ink) 10%, transparent); color: color-mix(in srgb, var(--ink) 38%, transparent); }
.g-button--tertiary:disabled { background: transparent; }
.g-button[aria-busy="true"]::before {
  content: ""; width: 16px; height: 16px; border-radius: 9999px; border: 2px solid currentColor; border-right-color: transparent;
  animation: g-spin 800ms linear infinite;
}
@keyframes g-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .g-button, .g-check > input { transition: none; } .g-button[aria-busy="true"]::before { animation-duration: 2400ms; } }

/* A message in the page: a tonal plate and a glyph in the tone's colour. A warning is the neutral plate, as in Girovo. */
.g-alert { display: flex; align-items: flex-start; gap: 12px; border-radius: 12px; padding: 12px 12px 12px 16px; font-size: 14px; line-height: 20px; color: var(--ink); }
.g-alert::before {
  content: "info" / ""; flex: none; width: 18px; height: 18px; margin-top: 1px; overflow: hidden;
  font: normal 18px/1 "Girovo Symbols"; font-feature-settings: "liga"; white-space: nowrap;
  font-variation-settings: "FILL" 0, "wght" 400, "GRAD" 0, "opsz" 24; color: var(--info);
}
html:not([data-symbols]) .g-alert::before { visibility: hidden; }
.g-alert--warn { background: var(--inset); }
.g-alert--warn::before { content: "warning" / ""; color: var(--emphasis); }
.g-alert--info { background: var(--info-soft); }
.g-alert--error { background: var(--red-soft); }
.g-alert--error::before { content: "warning" / ""; color: var(--red); }
.g-hint { display: flex; align-items: center; gap: 8px; font-size: 14px; line-height: 20px; color: var(--ink-3); }
`;
