// Copies what the F-Droid build needs to read an invoice's text offline into
// public/ocr: Tesseract's worker, its WebAssembly core and the German and
// English language data (components/transfer/page-ocr.ts). That build has no
// ML Kit, and nothing is fetched from the network at run time.
//
// Run after every install (package.json postinstall). public/ocr is not in
// git. Only the F-Droid APK carries it (scripts/build-android.mjs): Play and
// GitHub builds read with ML Kit, and the desktop reads with the Documents
// module, which brings its own copies (docs/modules.md).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = path.join(ROOT, 'node_modules');

const FILES = [
  ['tesseract.js/dist/worker.min.js', 'ocr/worker.min.js'],
  // One core, named in page-ocr.ts: SIMD is in every WebView the app runs
  // in, and a folder would let Tesseract ask for a variant (relaxed SIMD)
  // that is not copied.
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'ocr/tesseract-core-simd-lstm.wasm.js'],
  // The LSTM models (OEM 1), as Tesseract's own CDN serves them by default.
  ['@tesseract.js-data/deu/4.0.0_best_int/deu.traineddata.gz', 'ocr/deu.traineddata.gz'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'ocr/eng.traineddata.gz'],
];

let copied = 0;
for (const [from, to] of FILES) {
  const source = path.join(MODULES, from);
  if (!fs.existsSync(source)) {
    // An install without these packages (a partial or production-only one)
    // simply has no text reading in an F-Droid build; it is not an error here.
    console.warn(`ocr-assets: ${from} is missing, skipped`);
    continue;
  }
  const target = path.join(ROOT, 'public', to);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(source, target);
  copied++;
}
// What an install before Girovo 8 left: pdf.js's worker, which the page no longer loads.
fs.rmSync(path.join(ROOT, 'public', 'pdf'), { recursive: true, force: true });
console.log(`ocr-assets: ${copied} of ${FILES.length} files in public/ocr`);
