// The contract documents.read, version 1 (docs/modules.md, "Contracts").
//
// What Girovo asks of whichever module reads documents: a PDF's pages as
// pictures with the text the PDF carries, and the text of a picture. The
// caller hands over the file's bytes and gets plain data back. The module
// opens no file and reaches no network.
//
// A module that offers this is built against a copy of this file, never
// against the app. A change that an older caller or an older module could
// not live with is version 2 under a new file; a method added is 1.1.

export const DOCUMENTS_READ = 'documents.read';
/** The major version this app speaks. */
export const DOCUMENTS_READ_MAJOR = 1;

/** Left, top, right, bottom, in the picture's pixels. */
export type Box = [number, number, number, number];

/** A page's text: its lines from top to bottom, each with its place. */
export type PageText = {
  text: string;
  lines: { text: string; box: Box }[];
  /** The picture's size the boxes are measured in. */
  width: number;
  height: number;
};

export type PdfPagesInput = {
  /** The PDF file. */
  bytes: ArrayBuffer;
  /** How many of its first pages are wanted, at most. */
  pages: number;
  /** The longer side each page is drawn at, in pixels. */
  side: number;
};

export type PdfPagesOutput = {
  pages: {
    /** The page as a PNG, on white. */
    image: ArrayBuffer;
    /** The text the PDF carries on this page; no lines for a scanned page. */
    text: PageText;
  }[];
};

export type ImageTextInput = {
  /** A picture: PNG, JPEG, WebP or BMP. */
  bytes: ArrayBuffer;
};

export type ImageTextOutput = {
  /** Null when no text was found on it. */
  text: PageText | null;
};

/**
 * The contract's methods. Failures come as { code, message, retry }:
 *
 *   documents.unreadable   the bytes are no PDF or picture this module reads,
 *                          or the PDF needs a password
 *   documents.read.failed  anything else
 */
export type DocumentsRead = {
  pdfPages(input: PdfPagesInput): Promise<PdfPagesOutput>;
  imageText(input: ImageTextInput): Promise<ImageTextOutput>;
};
