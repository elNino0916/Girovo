// Zeichnet die Bilder für App Store Connect neu: node ios/store/quelle/bilder.mjs [--schutz <ordner>]
// Braucht Chrome (CHROME=<pfad>, wenn es woanders liegt). --schutz legt Prüfbilder mit Apples Schutzbereich ab.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const HERE = import.meta.dirname;
const CHROME = process.env.CHROME ?? {
  win32: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
}[process.platform] ?? 'google-chrome';
const at = process.argv.indexOf('--schutz');
const check = at > 0 ? path.resolve(process.argv[at + 1]) : null;
const out = check ?? path.join(HERE, '..');

const FOTOS = ['1-uebersicht', '2-konto', '3-analyse', '4-ki', '5-anfordern', '6-dunkel'];
/** Bild → Datei und Größe, wie App Store Connect sie annimmt. */
const BILDER = {
  kopfzeile: ['kopfzeile-3840x1646', 3840, 1646],
  universal: ['universal-5244x2950', 5244, 2950],
  suche: ['suchergebnisse-3840x2560', 3840, 2560],
  ...Object.fromEntries(FOTOS.map((n) => [n, [`bildschirmfoto-${n}`, 1320, 2868]])),
};
/** Dieselben Bildschirmfotos für "iPhone mit Dynamic Island (mittleres Display)", 6,3 Zoll. */
const MITTEL = FOTOS.map((n) => [n, [`mittel-${n}`, 1206, 2622, '&breite=1206&hoehe=2622']]);

fs.mkdirSync(out, { recursive: true });
const draw = async ([bild, [file, w, h, mehr = '']]) => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-store-'));
  await promisify(execFile)(CHROME, [
    '--headless=new', '--hide-scrollbars', '--force-device-scale-factor=1', '--allow-file-access-from-files', '--virtual-time-budget=4000',
    `--user-data-dir=${profile}`, `--window-size=${w},${h}`, `--screenshot=${path.join(out, `${file}.png`)}`,
    `${pathToFileURL(path.join(HERE, 'bilder.html'))}?bild=${bild}${mehr}${check ? '&schutz=1' : ''}`,
  ]);
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(`› ${file}.png`);
};
const list = [...Object.entries(BILDER), ...MITTEL];
while (list.length) await Promise.all(list.splice(0, 3).map(draw));
