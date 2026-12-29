// The desktop's way to read an invoice: a PDF's pages as pictures with the
// text inside them, and a picture's text. Until Girovo 8 the page did this
// itself with pdf.js and Tesseract. Now it asks for the contract
// documents.read (lib/contracts/documents-read.ts), which the Documents
// module offers: installed on request, running in a worker of its own, fed
// the file's bytes and nothing else (docs/modules.md, "Code modules").
//
// Where no module in use offers the contract, the calls throw
// DocumentsMissing and the transfer's drop offers to install one.

import { DOCUMENTS_READ, DOCUMENTS_READ_MAJOR, type ImageTextOutput, type PageText, type PdfPagesOutput } from '@/lib/contracts/documents-read';
import { NoProvider, openContract } from '@/lib/kernel/modules';
import { currentModules } from '../settings/modules-store';

export type { PageText };

/** The longer side a PDF page is drawn at: sharp enough for a GiroCode and for reading, small enough to keep. */
const PDF_SIDE = 2000;
/** How many pages a GiroCode is looked for on. An invoice's code is on its first or second. */
const PDF_PAGES = 3;
/** A scan's text takes its time on a slow computer, and the first one loads the language data. */
const READ_MS = 180_000;

/** No module in use reads documents. */
export class DocumentsMissing extends Error {
  constructor() {
    super('no module in use reads documents');
    this.name = 'DocumentsMissing';
  }
}

async function documents() {
  try {
    return await openContract(await currentModules(), DOCUMENTS_READ, DOCUMENTS_READ_MAJOR);
  } catch (err) {
    if (err instanceof NoProvider) throw new DocumentsMissing();
    throw err;
  }
}

/** A PDF's first pages, each as a PNG and with the text the PDF carries on it. */
export async function pdfPages(file: Blob): Promise<{ image: Blob; text: PageText }[]> {
  const remote = await documents();
  const { pages } = await remote.call<PdfPagesOutput>('pdfPages', { bytes: await file.arrayBuffer(), pages: PDF_PAGES, side: PDF_SIDE }, { timeoutMs: READ_MS });
  return pages.map((page) => ({ image: new Blob([page.image], { type: 'image/png' }), text: page.text }));
}

/** The text of a picture (a photo, a scan, a screenshot); null when it reads nothing. */
export async function imageText(image: Blob): Promise<PageText | null> {
  const remote = await documents();
  const { text } = await remote.call<ImageTextOutput>('imageText', { bytes: await image.arrayBuffer() }, { timeoutMs: READ_MS });
  return text;
}
