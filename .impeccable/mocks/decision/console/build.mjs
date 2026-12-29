// Builds console.html (the app's font inlined) and renders one PNG per direction, headless.
// node build.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(dir, '..', '..', '..', '..');
const font = fs.readFileSync(path.join(root, 'src-tauri', 'shell', 'fonts', 'google-sans-flex-latin.woff2')).toString('base64');
const out = path.join(dir, 'console.html');
fs.writeFileSync(out, fs.readFileSync(path.join(dir, 'src.html'), 'utf8').replace('@@FONT@@', `data:font/woff2;base64,${font}`));
const chrome = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find((p) => fs.existsSync(p));
const profile = fs.mkdtempSync(path.join(process.env.TEMP, 'girovo-mock-'));
for (const [id, name] of [['a', 'a-pruefbericht'], ['b', 'b-startweg'], ['c', 'c-staende']]) {
  const png = path.join(dir, `${name}.png`);
  spawnSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', `--user-data-dir=${profile}`, '--force-device-scale-factor=1.5', '--window-size=1600,900', '--virtual-time-budget=2000', `--screenshot=${png}`, `${pathToFileURL(out).href}?only=${id}`], { stdio: 'ignore' });
  console.log(name, fs.existsSync(png) ? fs.statSync(png).size : 'missing');
}
fs.rmSync(profile, { recursive: true, force: true });
