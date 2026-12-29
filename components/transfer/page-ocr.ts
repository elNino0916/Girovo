// A picture's text by Tesseract, run in the page from the app's own files:
// how the F-Droid build reads an invoice, which has no ML Kit. Its APK alone
// carries Tesseract's worker, core and language data
// (scripts/ocr-assets.mjs, scripts/build-android.mjs). Nothing leaves the
// phone.
//
// The desktop no longer reads this way. There the Documents module does it,
// in a worker of its own (documents.ts), and the desktop build gets an empty
// module in Tesseract's place (next.config.ts).
//
// Loaded on demand (GiroCodeDrop).

/** A page's text as the phone's text recognition gives it: lines with their boxes, in the picture's pixels. */
export type PageText = {
  text: string;
  lines: { text: string; box: [number, number, number, number] }[];
  width: number;
  height: number;
};

type TesseractWorker = Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>>;
let worker: Promise<TesseractWorker> | null = null;
function loadWorker(): Promise<TesseractWorker> {
  worker ??= import('tesseract.js').then(({ createWorker, OEM }) => createWorker(['deu', 'eng'], OEM.LSTM_ONLY, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr/tesseract-core-simd-lstm.wasm.js',
    langPath: '/ocr',
    // An APK holds them unpacked: Android's packaging inflates a .gz asset and drops the suffix.
    gzip: false,
    // The language data is the app's own file: nothing to keep in IndexedDB.
    cacheMethod: 'none',
    workerBlobURL: false,
  })).catch((e) => {
    worker = null;
    throw e;
  });
  return worker;
}

/** The text of a picture (a photo, a scan, a screenshot) by Tesseract; null when it reads nothing. */
export async function imageText(image: Blob): Promise<PageText | null> {
  const bitmap = await createImageBitmap(image);
  const { width, height } = bitmap;
  bitmap.close();
  const ocr = await loadWorker();
  const { data } = await ocr.recognize(image, {}, { blocks: true, text: true });
  const lines: PageText['lines'] = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        const text = line.text.replace(/\s+/g, ' ').trim();
        if (text) lines.push({ text, box: [line.bbox.x0, line.bbox.y0, line.bbox.x1, line.bbox.y1] });
      }
    }
  }
  if (!lines.length) return null;
  return { text: lines.map((l) => l.text).join('\n'), lines, width, height };
}
