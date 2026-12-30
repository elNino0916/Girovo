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

/* ---- A place drawn in line, and the layer a module opens (page.ts, shape "auto") ----
   The frame is as tall as what is drawn and stands on Girovo's own ground, so it has no
   ground of its own. --g-inset is the room at its sides that Girovo gives back by setting
   the frame that much wider: a row's hover and a focus ring have somewhere to go. */
html[data-shape="auto"], html[data-shape="auto"] body { height: auto; }
html[data-shape="auto"] body { display: block; background: transparent; padding: 4px var(--g-inset, 20px); }
html[data-shape="auto"] #g-body { overflow: visible; padding: 0; }
html[data-shape="auto"] #g-foot { position: sticky; bottom: 0; border-top: 0; padding: 16px 0 4px; background: var(--g-ground, transparent); }
/* In line the frame is as tall as its drawing: nothing scrolls in it, also not for the moment before it has grown. */
html[data-shape="auto"]:not([data-ground]) { overflow: hidden; }
/* On a dialog's sheet the frame may be shorter than its drawing: it scrolls, and the foot stays on the sheet's colour. */
html[data-ground="raised"] { scrollbar-width: thin; }
html[data-ground="raised"] #g-foot { padding-bottom: 6px; background: var(--g-ground, var(--raised)); }
html[data-ground="raised"][data-scrolls] #g-foot { box-shadow: 0 -1px 0 var(--line); }
/* A dialog's buttons stand side by side at its end, also in a narrow one. */
html[data-ground="raised"] #g-foot { flex-direction: row; }
html[data-ground="raised"] #g-foot > .g-button { width: auto; }

.g-sr { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.g-num { font-variant-numeric: tabular-nums lining-nums; }
.g-truncate { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

/* The head of a block: its name, a line under it, and what can be done with it at the right. */
.g-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 4px 12px; padding: 12px 0; }
.g-head-title { font-size: 18px; line-height: 24px; font-weight: 500; color: var(--headline); }
.g-head-sub { margin-top: 2px; font-size: 14px; line-height: 20px; color: var(--ink-3); }
.g-head-actions { display: flex; flex: none; align-items: center; gap: 4px; margin: -4px -4px 0 0; }

/* A block whose ground reaches the frame's edges. */
.g-band { margin-inline: calc(-1 * var(--g-inset, 20px)); padding-inline: var(--g-inset, 20px); }
/* A row that is pressed as a whole. */
.g-rowbutton {
  display: flex; align-items: center; gap: 12px; width: calc(100% + 2 * var(--g-inset, 20px)); margin-inline: calc(-1 * var(--g-inset, 20px));
  padding: 12px var(--g-inset, 20px); border: 0; background: transparent; text-align: left; cursor: pointer; transition: background-color 150ms;
}
.g-rowbutton:hover { background: color-mix(in srgb, var(--ink) 6%, transparent); }
.g-rowbutton:focus-visible { outline: 0; box-shadow: inset 0 0 0 2px var(--focus, var(--accent)); }
.g-chev { flex: none; color: var(--ink-3); transition: transform 150ms; }
[aria-expanded="true"] > .g-chev, [aria-expanded="true"] .g-chev--own { transform: rotate(180deg); }

.g-tag { display: inline-flex; flex: none; align-items: center; gap: 4px; height: 20px; padding: 0 6px; border-radius: 6px; background: var(--inset); color: var(--ink-2); font-size: 12.5px; line-height: 1; font-weight: 600; white-space: nowrap; }
.g-tag > .g-symbol { font-size: 12px; }
.g-tag--emphasis::before { content: ""; flex: none; width: 6px; height: 6px; border-radius: 9999px; background: var(--emphasis); }
.g-tag--pending { background: var(--amber-soft); color: var(--ink); }

.g-avatar { display: grid; place-items: center; flex: none; width: 40px; height: 40px; border-radius: 9999px; background: var(--inset); color: var(--ink-2); font-size: 15px; line-height: 1; font-weight: 600; }
.g-avatar--sm { width: 32px; height: 32px; font-size: 13px; }

/* A bar that reports: the track is the whole, the span inside how far it has come (g-w-0 to g-w-100). */
.g-track { display: block; height: 6px; overflow: hidden; border-radius: 9999px; background: var(--inset); }
.g-track > span { display: block; height: 100%; border-radius: 9999px; background: var(--headline); }
.g-w-0 { width: 0%; } .g-w-1 { width: 1%; } .g-w-2 { width: 2%; } .g-w-3 { width: 3%; } .g-w-4 { width: 4%; } .g-w-5 { width: 5%; } .g-w-6 { width: 6%; } .g-w-7 { width: 7%; } .g-w-8 { width: 8%; } .g-w-9 { width: 9%; } .g-w-10 { width: 10%; } .g-w-11 { width: 11%; } .g-w-12 { width: 12%; } .g-w-13 { width: 13%; } .g-w-14 { width: 14%; } .g-w-15 { width: 15%; } .g-w-16 { width: 16%; } .g-w-17 { width: 17%; } .g-w-18 { width: 18%; } .g-w-19 { width: 19%; } .g-w-20 { width: 20%; } .g-w-21 { width: 21%; } .g-w-22 { width: 22%; } .g-w-23 { width: 23%; } .g-w-24 { width: 24%; } .g-w-25 { width: 25%; } .g-w-26 { width: 26%; } .g-w-27 { width: 27%; } .g-w-28 { width: 28%; } .g-w-29 { width: 29%; } .g-w-30 { width: 30%; } .g-w-31 { width: 31%; } .g-w-32 { width: 32%; } .g-w-33 { width: 33%; } .g-w-34 { width: 34%; } .g-w-35 { width: 35%; } .g-w-36 { width: 36%; } .g-w-37 { width: 37%; } .g-w-38 { width: 38%; } .g-w-39 { width: 39%; } .g-w-40 { width: 40%; } .g-w-41 { width: 41%; } .g-w-42 { width: 42%; } .g-w-43 { width: 43%; } .g-w-44 { width: 44%; } .g-w-45 { width: 45%; } .g-w-46 { width: 46%; } .g-w-47 { width: 47%; } .g-w-48 { width: 48%; } .g-w-49 { width: 49%; } .g-w-50 { width: 50%; } .g-w-51 { width: 51%; } .g-w-52 { width: 52%; } .g-w-53 { width: 53%; } .g-w-54 { width: 54%; } .g-w-55 { width: 55%; } .g-w-56 { width: 56%; } .g-w-57 { width: 57%; } .g-w-58 { width: 58%; } .g-w-59 { width: 59%; } .g-w-60 { width: 60%; } .g-w-61 { width: 61%; } .g-w-62 { width: 62%; } .g-w-63 { width: 63%; } .g-w-64 { width: 64%; } .g-w-65 { width: 65%; } .g-w-66 { width: 66%; } .g-w-67 { width: 67%; } .g-w-68 { width: 68%; } .g-w-69 { width: 69%; } .g-w-70 { width: 70%; } .g-w-71 { width: 71%; } .g-w-72 { width: 72%; } .g-w-73 { width: 73%; } .g-w-74 { width: 74%; } .g-w-75 { width: 75%; } .g-w-76 { width: 76%; } .g-w-77 { width: 77%; } .g-w-78 { width: 78%; } .g-w-79 { width: 79%; } .g-w-80 { width: 80%; } .g-w-81 { width: 81%; } .g-w-82 { width: 82%; } .g-w-83 { width: 83%; } .g-w-84 { width: 84%; } .g-w-85 { width: 85%; } .g-w-86 { width: 86%; } .g-w-87 { width: 87%; } .g-w-88 { width: 88%; } .g-w-89 { width: 89%; } .g-w-90 { width: 90%; } .g-w-91 { width: 91%; } .g-w-92 { width: 92%; } .g-w-93 { width: 93%; } .g-w-94 { width: 94%; } .g-w-95 { width: 95%; } .g-w-96 { width: 96%; } .g-w-97 { width: 97%; } .g-w-98 { width: 98%; } .g-w-99 { width: 99%; } .g-w-100 { width: 100%; }

/* A field to type in: Girovo's outlined field. */
.g-field { display: block; margin-bottom: 16px; }
.g-input {
  display: block; width: 100%; height: 56px; padding: 0 16px; border: 1px solid var(--md-sys-color-outline, var(--field-line)); border-radius: 4px;
  background: transparent; font-size: 16px; line-height: 24px; color: var(--ink);
}
.g-input::placeholder { color: var(--ink-3); opacity: 1; }
.g-input:hover { border-color: var(--ink); }
.g-input:focus-visible { outline: 0; border-color: var(--md-sys-color-primary, var(--accent)); box-shadow: inset 0 0 0 1px var(--md-sys-color-primary, var(--accent)); }
.g-input[aria-invalid="true"] { border-color: var(--md-sys-color-error, var(--red)); box-shadow: inset 0 0 0 1px var(--md-sys-color-error, var(--red)); }
.g-input:disabled { opacity: 0.38; cursor: not-allowed; }
.g-input--amount { text-align: right; font-size: 20px; font-weight: 500; font-variant-numeric: tabular-nums lining-nums; }
.g-input[type="date"] { font-variant-numeric: tabular-nums lining-nums; }
.g-input[type="search"]::-webkit-search-cancel-button { cursor: pointer; }

.g-iconbutton {
  display: inline-grid; place-items: center; flex: none; width: 40px; height: 40px; border: 0; border-radius: 9999px; background: transparent;
  color: var(--md-sys-color-on-surface-variant, var(--ink-2)); cursor: pointer; transition: background-color 120ms;
}
.g-iconbutton:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
.g-iconbutton > .g-symbol { font-size: 20px; }

/* A menu the page opens itself, under the button that opens it. The module draws it while it is open and takes it away again;
   a "g-scrim" button under it takes the press that lands beside it. */
.g-menu-anchor { position: relative; }
.g-menu {
  position: absolute; z-index: 20; top: 100%; right: 0; min-width: 224px; max-width: 320px; padding: 8px 0; border-radius: 12px;
  background: var(--md-sys-color-surface-container, var(--raised)); box-shadow: 0 2px 6px 2px rgb(0 0 0 / 0.15), 0 1px 2px rgb(0 0 0 / 0.3);
}
.g-menu-item {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: 48px; padding: 8px 16px; border: 0; background: transparent;
  font-size: 14px; line-height: 20px; font-weight: 500; color: var(--ink); text-align: left; cursor: pointer;
}
.g-menu-item:hover, .g-menu-item:focus-visible { outline: 0; background: color-mix(in srgb, var(--ink) 8%, transparent); }
.g-menu-item > .g-symbol { font-size: 20px; color: var(--md-sys-color-on-surface-variant, var(--ink-2)); }
.g-menu-item small { display: block; font-size: 12px; line-height: 16px; font-weight: 400; color: var(--ink-3); white-space: normal; }
.g-scrim { position: fixed; z-index: 10; inset: 0; width: 100%; height: 100%; border: 0; background: transparent; cursor: default; }

/* One of a few: buttons side by side, the chosen one filled (aria-pressed="true"). */
.g-segmented { display: flex; width: 100%; border: 1px solid var(--md-sys-color-outline, var(--field-line)); border-radius: 9999px; overflow: hidden; }
.g-segmented > button {
  flex: 1 1 0; min-width: 0; height: 40px; padding: 0 8px; border: 0; border-left: 1px solid var(--md-sys-color-outline, var(--field-line)); background: transparent;
  font-size: 14px; line-height: 20px; font-weight: 500; color: var(--ink); cursor: pointer;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.g-segmented > button:first-child { border-left: 0; }
.g-segmented > button[aria-pressed="true"] { background: var(--md-sys-color-secondary-container, var(--accent-soft)); color: var(--md-sys-color-on-secondary-container, var(--ink)); }
.g-segmented > button:focus-visible { outline: 0; box-shadow: inset 0 0 0 2px var(--focus, var(--accent)); }
`;
