// What the desktop build gets in place of a library only the phone uses
// (next.config.ts, turbopack.resolveAlias): Tesseract's loader, with which
// the F-Droid build reads an invoice's text in the page
// (components/transfer/page-ocr.ts). The desktop reads with the Documents
// module and never loads it, so its export does not carry it.

export {};
