// Writes board.html: three candidate colours for Girovo 7, each on the
// phone's Übersicht in light and dark, beside 6.x's blue for reference, with
// the colours that must not clash (G€ plate, Plus gold, the AI violet, the
// value colours). Schemes: schemes.json, Girovo's recipe measured from 6.x's
// blue (primary at the seed's hue, secondary +16°, tertiary +30°, tones as M3).
// Render: msedge --headless=new --screenshot=board.png --window-size=W,H board.html
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const S = JSON.parse(readFileSync(join(HERE, 'schemes.json'), 'utf8'));
// Graphit's interactive colour one step darker than the recipe gives, so a filled button still reads as one.
S.graphit.light.primary = '#3f434a'; S.graphit.light['on-primary-container'] = '#2c3036';
S.graphit.dark.primary = '#e0e2e8'; S.graphit.dark['on-primary'] = '#2c3036';

const OPTS = [
  { key: 'blau', name: '6.x Blau', why: 'Zum Vergleich: so sieht Girovo 6 aus.', ref: true },
  { key: 'tanne', name: 'A · Tanne', why: 'Ein tiefes Blaugrün. Ruhig und klar anders als Blau, liegt zwischen dem Grün der Gutschriften und dem Cyan der Hinweise.' },
  { key: 'beere', name: 'B · Beere', why: 'Ein dunkles Beerenrot mit Violettstich. Am weitesten weg vom Blau, bleibt deutlich vom Fehlerrot und vom KI-Violett getrennt.' },
  { key: 'graphit', name: 'C · Graphit', why: 'Fast ohne Farbe. Knöpfe in tiefem Grau, die Seiten neutral. Dann tragen nur noch Werte, Plus-Gold und das KI-Violett Farbe.' },
];

const MARK = (c) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="${c}" stroke-linecap="round"><path d="M12 1.8v6.6M12 15.6v6.6M3.4 12h5.4M15.2 12h5.4" stroke-width="2.9"/><path d="M16.6 5.4l-1.5 1.5M7.4 18.6l1.5-1.5" stroke-width="2.4"/></svg>`;
const PLATE = (bg, ink, size = 40) => `<svg viewBox="0 0 40 40" width="${size}" height="${size}"><rect width="40" height="40" rx="11" fill="${bg}"/><text x="20" y="26.5" text-anchor="middle" font-family="Google Sans Flex" font-weight="700" font-size="16" fill="${ink}">G€</text></svg>`;

const vars = (r, dark) => `--primary:${r.primary};--on-primary:${r['on-primary']};--pc:${r['primary-container']};--on-pc:${r['on-primary-container']};--sc:${r['secondary-container']};--on-sc:${r['on-secondary-container']};--tc:${r['tertiary-container']};--surface:${r.surface};--scl:${r['surface-container-low']};--sc1:${r['surface-container']};--sch:${r['surface-container-high']};--schh:${r['surface-container-highest']};--ink:${r['on-surface']};--ink-2:${r['on-surface-variant']};--outline:${r.outline};--ov:${r['outline-variant']};`
  + (dark ? '--green:#6fd897;--red:#ffb3b5;--amber:#f0c35c;--ai:#b085ff;' : '--green:#0c7336;--red:#c8102e;--amber:#8a6410;--ai:#7b4fe0;');

function phone(r, dark) {
  const wash = dark
    ? `linear-gradient(115deg,color-mix(in srgb,#b085ff 20%,transparent) 0%,color-mix(in srgb,#9b5cf0 12%,transparent) 55%,color-mix(in srgb,${r.primary} 8%,transparent) 100%)`
    : `linear-gradient(115deg,color-mix(in srgb,#7b4fe0 22%,transparent) 0%,color-mix(in srgb,#9b5cf0 12%,transparent) 55%,color-mix(in srgb,${r.primary} 10%,transparent) 100%)`;
  return `<div class="phone" style="${vars(r, dark)}--wash:${wash}">
  <div class="status"><span>9:41</span><span class="ms s">signal_cellular_4_bar</span></div>
  <div class="search"><span class="ms">search</span><span class="ph">Suchen oder fragen</span><span class="aim">${MARK('var(--ai)')}</span><span class="av">NB</span></div>
  <div class="head"><div class="meta">Gesamtsaldo</div><div class="bal num">4.218<span class="c">,40 €</span></div></div>
  <div class="chips"><span class="chip on"><span class="ms s">check</span>Alle</span><span class="chip">Girokonten</span><span class="chip">Karten</span><span class="chip">Depot</span></div>
  <div class="note" style="background-image:var(--wash)">${MARK('var(--ai)')}<span>Lebensmittel liegen 38 € über deinem Schnitt.</span></div>
  <div class="sub">Alltag <span class="num">2.329,24 €</span></div>
  <div class="rows">
    <div class="row"><span class="disc">S</span><div class="rt"><div class="name">Girokonto</div><div class="meta">Rewe · <span class="num">−42,18 €</span></div></div><div class="amt num">2.130,12 €</div></div>
    <div class="row"><span class="disc">S</span><div class="rt"><div class="name">Kreditkarte</div><div class="meta">Vorgemerkt <span class="dot"></span></div></div><div class="amt num">−211,90 €</div></div>
    <div class="row"><span class="disc">D</span><div class="rt"><div class="name">Tagesgeld</div><div class="meta">Zinsen · <span class="num pos">+12,40 €</span></div></div><div class="amt num">411,02 €</div></div>
  </div>
  <div class="acts"><span class="btn primary"><span class="ms s">send</span>Überweisen</span><span class="btn tonal">Geld anfordern</span></div>
  <div class="setrow"><span class="ms">notifications</span><div class="rt"><div class="name">Neue Umsätze melden</div><a class="link">Was Girovo meldet</a></div><span class="sw on"></span></div>
  <nav class="nav"><span class="it on"><span class="pill"><span class="ms fill">home</span></span>Übersicht</span><span class="it"><span class="pill"><span class="ms">swap_horiz</span></span>Zahlungen</span><span class="it"><span class="pill"><span class="ms">bar_chart</span></span>Analyse</span></nav>
</div>`;
}

function marks(r) {
  return `<div class="marks">
    <span class="mk">${PLATE('#0a2c5e', '#ffffff', 36)}<i>G€</i></span>
    <span class="mk">${PLATE(r.primary, r['on-primary'], 36)}<i>G€ in 7.0-Farbe</i></span>
    <span class="mk">${PLATE('#0a2c5e', '#f2c14e', 36)}<i>Plus</i></span>
    <span class="mk">${PLATE('#f5a623', '#0a2c5e', 36)}<i>Nightly</i></span>
    <span class="mk"><span class="sq" style="background:#7b4fe0"></span><i>KI</i></span>
    <span class="mk"><span class="sq" style="background:${r.primary}"></span><i>Knopf</i></span>
    <span class="mk"><span class="sq" style="background:#0c7336"></span><i>Gutschrift</i></span>
    <span class="mk"><span class="sq" style="background:#c8102e"></span><i>Fehler</i></span>
    <span class="mk"><span class="sq" style="background:#0074a3"></span><i>Hinweis</i></span>
  </div>`;
}

const cols = OPTS.map((o) => `<section class="opt${o.ref ? ' ref' : ''}">
  <h2>${o.name}</h2><p class="why">${o.why}</p>
  <div class="pair">${phone(S[o.key].light, false)}${phone(S[o.key].dark, true)}</div>
  ${marks(S[o.key].light)}
  <p class="hex">Hell ${S[o.key].light.primary} · Dunkel ${S[o.key].dark.primary}</p>
</section>`).join('\n');

const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Girovo 7: Farbe</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Google+Sans+Flex:opsz,wdth,wght,ROND@6..144,25..151,1..1000,0..100&display=block');
@import url('https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=block');
*{box-sizing:border-box}
body{margin:0;background:#ecedf0;font-family:'Google Sans Flex',sans-serif;color:#1a1c20;-webkit-font-smoothing:antialiased;width:3060px}
.wrap{padding:40px 40px 48px}
h1{margin:0;font-size:30px;line-height:38px;font-weight:500}
.lede{margin:6px 0 0;font-size:17px;line-height:26px;color:#44474e;max-width:1400px}
.grid{display:grid;grid-template-columns:repeat(4,auto);gap:36px;margin-top:32px;align-items:start}
.opt h2{margin:0;font-size:24px;line-height:32px;font-weight:500}
.opt .why{margin:4px 0 14px;font-size:15px;line-height:22px;color:#44474e;max-width:700px;min-height:44px}
.opt.ref{opacity:.92}
.pair{display:flex;gap:16px}
.hex{margin:10px 0 0;font-size:14px;color:#5b5e65;font-variant-numeric:tabular-nums}
.ms{font-family:'Material Symbols Rounded';font-weight:400;font-size:24px;line-height:1;font-variation-settings:'FILL' 0,'wght' 400,'opsz' 24;display:inline-block;flex:none}
.ms.fill{font-variation-settings:'FILL' 1,'wght' 400,'opsz' 24}
.ms.s{font-size:18px}
.num{font-variant-numeric:tabular-nums lining-nums;white-space:nowrap}
.phone{width:340px;height:760px;border-radius:28px;background:var(--surface);color:var(--ink);overflow:hidden;position:relative;display:flex;flex-direction:column;box-shadow:0 2px 10px rgb(0 0 0 / .12)}
.status{display:flex;justify-content:space-between;padding:10px 22px 4px;font-size:14px;color:var(--ink)}
.search{margin:6px 12px 0;height:56px;border-radius:28px;background:var(--sch);display:flex;align-items:center;gap:12px;padding:0 8px 0 16px;color:var(--ink-2)}
.search .ph{flex:1;font-size:16px}
.aim{display:grid;place-items:center;width:40px;height:40px}
.av{width:32px;height:32px;border-radius:50%;background:var(--pc);color:var(--on-pc);display:grid;place-items:center;font-size:13px;font-weight:500}
.head{padding:18px 20px 6px}
.meta{font-size:14px;line-height:20px;color:var(--ink-2)}
.bal{font-size:44px;line-height:52px;font-weight:500;letter-spacing:-0.025em}
.bal .c{font-size:.58em;letter-spacing:-0.01em}
.chips{display:flex;gap:8px;padding:6px 16px 10px}
.chip{height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--ov);display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:500;color:var(--ink-2)}
.chip.on{background:var(--sc);color:var(--on-sc);border-color:transparent;padding-left:8px}
.note{margin:2px 12px 8px;padding:10px 14px;border-radius:16px;display:flex;gap:10px;align-items:center;font-size:14px;line-height:20px;background-color:var(--sc1)}
.note svg{width:18px;height:18px;flex:none}
.sub{padding:8px 20px 6px;font-size:14px;font-weight:500;color:var(--primary);display:flex;justify-content:space-between}
.sub .num{color:var(--ink-2)}
.rows{display:flex;flex-direction:column}
.row{display:flex;align-items:center;gap:14px;padding:10px 20px}
.disc{width:40px;height:40px;border-radius:50%;background:var(--sch);display:grid;place-items:center;font-weight:500;color:var(--ink-2);flex:none}
.rt{flex:1;min-width:0}
.name{font-size:16px;line-height:22px;font-weight:500}
.amt{font-size:16px;font-weight:500}
.pos{color:var(--green)}
.dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--amber);vertical-align:1px;margin-left:2px}
.acts{display:flex;gap:8px;padding:12px 16px 8px}
.btn{height:40px;padding:0 18px;border-radius:999px;display:inline-flex;align-items:center;gap:8px;font-size:14px;font-weight:500;white-space:nowrap}
.btn.primary{background:var(--primary);color:var(--on-primary);padding-left:14px}
.btn.tonal{background:var(--sc);color:var(--on-sc)}
.setrow{margin:6px 12px 0;padding:10px 14px;border-radius:20px;background:var(--sc1);display:flex;align-items:center;gap:14px;color:var(--ink-2)}
.setrow .name{color:var(--ink)}
.link{font-size:14px;color:var(--primary);text-decoration:underline;text-underline-offset:3px}
.sw{width:52px;height:32px;border-radius:999px;flex:none;position:relative;border:2px solid var(--outline);background:var(--schh)}
.sw.on{border-color:var(--primary);background:var(--primary)}
.sw.on::after{content:'';position:absolute;top:2px;left:22px;width:24px;height:24px;border-radius:50%;background:var(--on-primary)}
.nav{margin-top:auto;height:76px;background:var(--sc1);display:flex;justify-content:space-around;align-items:center;font-size:12px;font-weight:500;color:var(--ink-2)}
.nav .it{display:flex;flex-direction:column;align-items:center;gap:4px}
.nav .pill{width:56px;height:32px;border-radius:16px;display:grid;place-items:center}
.nav .it.on{color:var(--ink)}
.nav .it.on .pill{background:var(--sc);color:var(--on-sc)}
.marks{display:flex;gap:14px;margin-top:14px;flex-wrap:wrap;max-width:700px}
.mk{display:flex;flex-direction:column;align-items:center;gap:4px;font-size:12px;color:#44474e}
.mk i{font-style:normal}
.sq{width:36px;height:36px;border-radius:11px;display:block}
</style></head><body><div class="wrap">
<h1>Girovo 7: eine eigene Farbe</h1>
<p class="lede">Drei Farben für alles, was man drücken kann: Knöpfe, Schalter, Links, gewählte Chips, die Leiste unten. Gutschrift, Fehler, Vorgemerkt, Plus und Girovo AI behalten ihre Farben. Auf Telefonen mit Material You (Android 12+) färbt weiter das Hintergrundbild die App, die 7.0-Farbe gilt dort nur auf Android 11 und überall auf dem Desktop.</p>
<div class="grid">${cols}</div>
</div></body></html>`;
writeFileSync(join(HERE, 'board.html'), html);
console.log('board.html written');
