// Writes board.html: three ways to show "Neu in Girovo 7" once after the
// update, on the phone (the desktop takes the same content in a dialog).
// Colour: Tanne as a stand-in; the build takes the colour the owner picks.
// Render: msedge --headless=new --screenshot=board.png --window-size=W,H board.html
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const MARK = (c, s = 22) => `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="${c}" stroke-linecap="round"><path d="M12 1.8v6.6M12 15.6v6.6M3.4 12h5.4M15.2 12h5.4" stroke-width="2.9"/><path d="M16.6 5.4l-1.5 1.5M7.4 18.6l1.5-1.5" stroke-width="2.4"/></svg>`;
const ms = (n, cls = '') => `<span class="ms ${cls}">${n}</span>`;

const F = {
  ai: { icon: MARK('var(--ai)'), title: 'Girovo AI', text: 'Frag in deinen Worten, Girovo antwortet in ganzen Sätzen.' },
  notes: { icon: ms('lightbulb'), title: 'Was auffällt', text: 'Girovo AI sagt dir, was diesen Monat anders ist.' },
  profile: { icon: ms('account_circle'), title: 'Ein Profil für alle Banken', text: 'Dein Finger oder ein Passwort meldet dich überall an.' },
  groups: { icon: ms('folder'), title: 'Eigene Kontogruppen', text: 'Deine Konten in deinen Gruppen, jede mit ihrer Summe.' },
  letter: { icon: ms('contract_delete'), title: 'Kündigungsschreiben', text: 'Unter Verträge & Abos steht die Kündigung fertig zum Senden.' },
  split: { icon: ms('call_split'), title: 'Aufteilen merkt sich', text: 'Girovo hakt ab, sobald das Geld zurück ist.' },
};
const ORDER = ['notes', 'profile', 'groups', 'letter', 'split'];

const row = (f) => `<div class="row"><span class="g">${f.icon}</span><div class="rt"><div class="t">${f.title}</div><div class="s">${f.text}</div></div></div>`;
const status = `<div class="status"><span>9:41</span>${ms('signal_cellular_4_bar', 's')}</div>`;

// A: as 6 did it, a sheet of Einstellungen rows over the Übersicht.
const a = `<div class="phone"><div class="under">${status}<div class="ghost"></div></div><div class="scrim"></div>
<div class="sheet"><div class="grip"></div>
  <div class="dh">${ms('star', 'acc')}<h3>Neu in Girovo 7</h3><p>Das hat sich mit Version 7 geändert.</p></div>
  <div class="gt">Girovo AI</div>
  <div class="grp">${row(F.ai)}${row(F.notes)}</div>
  <div class="gt">Außerdem neu</div>
  <div class="grp">${['profile', 'groups', 'letter', 'split'].map((k) => row(F[k])).join('')}</div>
  <div class="foot"><span class="btn primary">Fertig</span></div>
</div></div>`;

// B: a stage. Girovo 7 large in the new colour, Girovo AI as the lead with one real exchange, the rest as rows.
const b = `<div class="phone">${status}
<div class="stage">
  <div class="wm">Girovo <b>7</b></div>
  <p class="lead">Das ist neu.</p>
  <div class="hero" style="background-image:var(--wash)">
    <div class="ht">${MARK('var(--ai)', 20)}<span>Girovo AI</span></div>
    <div class="q">Kann ich mir 800 € leisten?</div>
    <div class="a">Ja. Bis Monatsende bleiben dir danach noch etwa 640 €.</div>
    <div class="hs">Tipp auf ${MARK('var(--ai)', 14)} in der Suche und frag los.</div>
  </div>
  <div class="list">${ORDER.map((k) => row(F[k])).join('')}</div>
</div>
<div class="bar"><span class="btn primary wide">Los geht’s</span></div>
</div>`;

// C: pages. One thing per page, swiped, with a small picture of it.
const c = `<div class="phone">${status}
<div class="pages">
  <div class="skip">Überspringen</div>
  <div class="pic">
    <div class="mini" style="background-image:var(--wash)"><div class="q">Wofür gebe ich am meisten aus?</div><div class="a">Für Wohnen, 940 € im Monat. Danach kommt Essen & Trinken mit 410 €.</div></div>
    <div class="chipline"><span class="c">Ausgaben</span><span class="c">Kategorien</span><span class="c">Dieses Jahr</span></div>
  </div>
  <div class="pt">${MARK('var(--ai)', 28)}</div>
  <h2>Frag Girovo</h2>
  <p class="pp">Frag in deinen Worten. Girovo antwortet in ganzen Sätzen, und jede Zahl öffnet ihre Umsätze.</p>
  <div class="dots"><i class="on"></i><i></i><i></i><i></i><i></i></div>
</div>
<div class="bar two"><span class="btn text">Zurück</span><span class="btn primary">Weiter</span></div>
</div>`;

const OPTS = [
  ['A · Wie in Girovo 6', 'Ein Blatt über der Übersicht, die Neuerungen als Zeilen wie in den Einstellungen. Bekannt und schnell gelesen.', a],
  ['B · Bühne', '„Girovo 7“ groß in der neuen Farbe, Girovo AI vorn mit einer echten Frage und Antwort, der Rest als Zeilen darunter. Eine Seite, ein Knopf.', b],
  ['C · Seiten', 'Eine Neuerung pro Seite mit kleinem Bild, zum Wischen. Am deutlichsten, braucht aber mehrere Tipps.', c],
];

const html = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Neu in Girovo 7</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Google+Sans+Flex:opsz,wdth,wght,ROND@6..144,25..151,1..1000,0..100&display=block');
@import url('https://fonts.googleapis.com/css2?family=Material+Symbols+Rounded:opsz,wght,FILL,GRAD@20..48,100..700,0..1,-50..200&display=block');
*{box-sizing:border-box}
:root{--primary:#006b59;--on-primary:#fff;--pc:#c6eade;--on-pc:#00473b;--sc:#bbece9;--on-sc:#1f4d4b;--surface:#f9f9f7;--scl:#f2f4f2;--sc1:#ebefec;--sch:#e5e9e6;--ink:#191c1b;--ink-2:#404946;--ov:#bfc9c5;--ai:#7b4fe0;
  --wash:linear-gradient(115deg,color-mix(in srgb,#7b4fe0 22%,transparent) 0%,color-mix(in srgb,#9b5cf0 12%,transparent) 55%,color-mix(in srgb,#006b59 10%,transparent) 100%)}
body{margin:0;background:#ecedf0;font-family:'Google Sans Flex',sans-serif;color:#1a1c20;-webkit-font-smoothing:antialiased;width:1500px}
.wrap{padding:40px}
h1{margin:0;font-size:30px;line-height:38px;font-weight:500}
.lede{margin:6px 0 0;font-size:17px;line-height:26px;color:#44474e;max-width:1300px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:40px;margin-top:30px}
.opt h2{margin:0;font-size:24px;line-height:32px;font-weight:500}
.opt .why{margin:4px 0 16px;font-size:15px;line-height:22px;color:#44474e;min-height:66px}
.ms{font-family:'Material Symbols Rounded';font-weight:400;font-size:24px;line-height:1;font-variation-settings:'FILL' 0,'wght' 400,'opsz' 24;display:inline-block;flex:none}
.ms.s{font-size:18px}
.phone{width:380px;height:820px;border-radius:28px;background:var(--surface);color:var(--ink);overflow:hidden;position:relative;display:flex;flex-direction:column;box-shadow:0 2px 10px rgb(0 0 0 / .12)}
.status{display:flex;justify-content:space-between;padding:10px 22px 4px;font-size:14px}
.btn{height:40px;padding:0 24px;border-radius:999px;display:inline-flex;align-items:center;justify-content:center;gap:8px;font-size:14px;font-weight:500}
.btn.primary{background:var(--primary);color:var(--on-primary)}
.btn.text{color:var(--primary);padding:0 12px}
.btn.wide{width:100%;height:48px;font-size:16px}
.row{display:flex;gap:16px;align-items:flex-start;padding:12px 16px;background:var(--sc1);border-radius:4px}
.row .g{width:24px;display:grid;place-items:center;color:var(--ink-2);padding-top:2px}
.rt .t{font-size:16px;line-height:22px;font-weight:500}
.rt .s{font-size:14px;line-height:20px;color:var(--ink-2)}
.grp,.list{display:flex;flex-direction:column;gap:2px}
.grp .row:first-child,.list .row:first-child{border-radius:20px 20px 4px 4px}
.grp .row:last-child,.list .row:last-child{border-radius:4px 4px 20px 20px}
/* A */
.under{position:absolute;inset:0}.ghost{margin:8px 12px;height:56px;border-radius:28px;background:var(--sch)}
.scrim{position:absolute;inset:0;background:rgb(25 28 27 / .32)}
.sheet{position:absolute;left:0;right:0;bottom:0;top:58px;background:var(--scl);border-radius:28px 28px 0 0;padding:0 12px;display:flex;flex-direction:column}
.grip{width:32px;height:4px;border-radius:2px;background:var(--ov);margin:14px auto 10px}
.dh{text-align:center;padding:4px 12px 14px}.dh .acc{color:var(--primary)}
.dh h3{margin:8px 0 4px;font-size:24px;line-height:32px;font-weight:400}
.dh p{margin:0;font-size:14px;line-height:20px;color:var(--ink-2)}
.gt{padding:12px 16px 8px;font-size:14px;font-weight:500;color:var(--primary)}
.foot{margin-top:auto;padding:12px 4px 18px;display:flex;justify-content:flex-end}
/* B */
.stage{flex:1;overflow:hidden;padding:20px 16px 0}
.wm{font-size:40px;line-height:48px;font-weight:500;letter-spacing:-0.02em;padding:0 4px}
.wm b{font-weight:700;color:var(--primary)}
.lead{margin:2px 4px 18px;font-size:16px;color:var(--ink-2)}
.hero{border-radius:24px;padding:16px 18px 16px;background-color:var(--sc1);margin-bottom:12px}
.ht{display:flex;gap:8px;align-items:center;font-size:14px;font-weight:500}
.q{margin:12px 0 8px;margin-left:auto;width:fit-content;max-width:85%;background:var(--surface);padding:8px 14px;border-radius:18px 18px 4px 18px;font-size:15px}
.a{font-size:17px;line-height:24px;font-weight:500}
.hs{margin-top:10px;font-size:13px;color:var(--ink-2);display:flex;align-items:center;gap:4px}
.bar{padding:14px 16px 22px;background:var(--surface)}
.bar.two{display:flex;justify-content:space-between}
.stage .row{padding:10px 16px}
/* C */
.pages{flex:1;padding:8px 24px 0;display:flex;flex-direction:column}
.skip{align-self:flex-end;font-size:14px;font-weight:500;color:var(--primary);padding:8px 0}
.pic{margin:14px 0 26px;border-radius:28px;background:var(--sc1);padding:22px 18px;height:300px;display:flex;flex-direction:column;justify-content:center}
.mini{border-radius:20px;padding:14px 16px;background-color:var(--surface)}
.mini .q{margin:0 0 10px auto}
.mini .a{font-size:16px}
.chipline{display:flex;gap:6px;margin-top:12px;flex-wrap:wrap}
.chipline .c{height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--ov);font-size:13px;display:inline-flex;align-items:center;color:var(--ink-2)}
.pt{display:flex;justify-content:center}
.pages h2{text-align:center;margin:10px 0 8px;font-size:28px;line-height:36px;font-weight:500}
.pp{text-align:center;margin:0;font-size:16px;line-height:24px;color:var(--ink-2)}
.dots{display:flex;justify-content:center;gap:8px;margin-top:auto;padding-bottom:12px}
.dots i{width:8px;height:8px;border-radius:4px;background:var(--ov)}.dots i.on{width:24px;background:var(--primary)}
</style></head><body><div class="wrap">
<h1>Neu in Girovo 7</h1>
<p class="lede">Kommt einmal nach dem Update, sobald die Übersicht steht. Auf dem Desktop dieselben Inhalte als Dialog. Farbe hier Tanne als Platzhalter. Zeilen nur, wo es sie gibt: Girovo API, Namen aufräumen und Kategorisieren nur auf dem Desktop.</p>
<div class="grid">${OPTS.map(([n, w, p]) => `<section class="opt"><h2>${n}</h2><p class="why">${w}</p>${p}</section>`).join('')}</div>
</div></body></html>`;
writeFileSync(join(HERE, 'board.html'), html);
console.log('board.html written');
