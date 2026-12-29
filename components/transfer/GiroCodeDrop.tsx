'use client';

// "GiroCode einlesen": the QR code from an invoice, read off an image the
// user drops, pastes (Strg+V) or picks — never off the camera, which the
// desktop shell does not grant, and never through a web service: the pixels
// are decoded right here (lib/qr-read.ts, jsQR).
//
// The Android app has the camera: "GiroCode scannen" is Google's code scanner
// (android/…/ScannerPlugin.java), which hands back the code's text and no
// picture. It also reads a PDF — the phone draws its first pages as images.
//
// On the desktop a PDF's pages and a picture's text come from the Documents
// module (documents.ts). It is installed on request: where it is missing the
// drop says so and offers it (../modules/ModuleNeeded.tsx), and reads the file once it
// is there. A GiroCode on a picture needs no module.
//
// What a code may fill in is decided by parseEpcPayload: only a SEPA credit
// transfer, only in euros, only to an IBAN whose checksum holds. Anything it
// fills goes through the same review step as typed values.

import { readInvoiceText, readSomething, type InvoiceRead } from '@/lib/invoice-text';
import { useCallback, useRef, useState } from 'react';
import type { DragEvent } from 'react';
import { parseEpcPayload, type EpcPayment } from '@/lib/girocode';
import { useT } from '@/lib/i18n/react';
import { IS_ANDROID } from '@/lib/platform';
import { readQrFromBlob } from '@/lib/qr-read';
import { AlertTriangleIcon, QrIcon, ScanIcon } from '../icons';
import { Button, Spinner, cx } from '../ui';
import { DOCUMENTS_READ, DOCUMENTS_READ_MAJOR } from '@/lib/contracts/documents-read';
import { ModuleNeeded } from '../modules/ModuleNeeded';

/**
 * Why a scan came to nothing: not an image (on Android: nor a PDF), no code
 * found on it, a code that is not a SEPA transfer in euros, or no scanner on
 * the phone. Worded where it is shown.
 */
export type ScanProblem = 'notAnImage' | 'notAnImageOrPdf' | 'noCode' | 'nothingRead' | 'notEpc' | 'noScanner' | 'scanFailed';

/** What the reading took from an invoice: payee, IBAN, amount, purpose (lib/invoice-text.ts). */
export type InvoiceField = keyof InvoiceRead['at'];

type Box = [number, number, number, number];

/**
 * An invoice's page read for its text ("Rechnung ohne GiroCode"): the
 * picture (an object URL the transfer revokes), its size, the boxes of the
 * lines the reading took, in the picture's pixels, each by what it gave the
 * transfer — the desktop lights the one of the field in use — and the file's
 * name, when it came as one.
 */
export type InvoicePage = {
  url: string;
  width: number;
  height: number;
  boxes: Box[];
  marks: Partial<Record<InvoiceField, Box>>;
  name?: string;
};

/** A page's text: lines, each with its box when the reader gives one. */
type PageLines = { text: string; lines: { text: string; box?: Box }[]; width: number; height: number };

/**
 * A picture's text: the phone's text recognition, the Documents module on
 * the desktop (documents.ts), and Tesseract in the page on a phone without
 * the former, which is how the F-Droid build reads: it carries Tesseract's
 * files instead of ML Kit (page-ocr.ts). Where neither is there, nothing.
 */
async function pictureText(image: Blob): Promise<PageLines | null> {
  if (IS_ANDROID) {
    const result = await window.girovoMobile?.readText(image);
    if (!result) return null;
    if (!('unavailable' in result)) return result;
    try {
      return await (await import('./page-ocr')).imageText(image);
    } catch {
      return null; // a Play or GitHub build on a phone without Play services: no Tesseract files either
    }
  }
  const { imageText } = await import('./documents');
  return imageText(image);
}

/** Whether a reading failed because no module in use reads documents (documents.ts DocumentsMissing). */
const documentsMissing = (err: unknown): boolean => (err as { name?: string } | null)?.name === 'DocumentsMissing';

/**
 * A page's text and what a transfer can take from it; null when nothing.
 * `known` is the text a PDF carries itself (the desktop's Documents module): read as it
 * is, without character recognition — unless the page is a scan without any.
 */
async function readInvoicePage(
  image: Blob, own: readonly string[], known?: PageLines | null, name?: string,
): Promise<{ read: InvoiceRead; page: InvoicePage | null } | null> {
  const result = known?.lines.length ? known : await pictureText(image);
  if (!result) return null;
  const text = result.lines.length ? result.lines.map((l) => l.text).join('\n') : result.text;
  const read = readInvoiceText(text, own);
  if (!readSomething(read)) return null;
  const marks: InvoicePage['marks'] = {};
  for (const [field, i] of Object.entries(read.at) as [InvoiceField, number][]) {
    const box = result.lines[i]?.box;
    if (box) marks[field] = box;
  }
  const page = result.width > 0 && result.height > 0
    ? { url: URL.createObjectURL(image), width: result.width, height: result.height, boxes: Object.values(marks), marks, name }
    : null;
  return { read, page };
}

export type ScanState =
  | { status: 'idle' }
  | { status: 'reading' }
  | { status: 'error'; problem: ScanProblem }
  /** The desktop: this file needs the Documents module, which is not in use. */
  | { status: 'module'; file: File };

/** The first image among pasted or dropped files/items, if any. */
export function imageFromTransfer(data: DataTransfer | null): File | null {
  if (!data) return null;
  for (const f of Array.from(data.files ?? [])) if (f.type.startsWith('image/')) return f;
  for (const item of Array.from(data.items ?? [])) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) return f;
    }
  }
  return null;
}

const carriesFiles = (data: DataTransfer | null) => !!data && Array.from(data.types ?? []).includes('Files');

/**
 * Reads a GiroCode from a file or from text and hands the payment over.
 * One scan at a time; a newer one wins over an older one still running.
 */
/** `onPayment` gets the code's payment, and the file it was read from (an invoice) — null for a scan or pasted text. */
export function useGiroCodeReader(
  onPayment: (p: EpcPayment, file: File | null) => void,
  /** A page without a GiroCode, read for its text (lib/invoice-text.ts). */
  onInvoice?: (read: InvoiceRead, page: InvoicePage | null, file: File | null) => void,
  /** The user's own IBANs, never a payee's. */
  own: readonly string[] = [],
) {
  const [scan, setScan] = useState<ScanState>({ status: 'idle' });
  const gen = useRef(0);
  const deliver = useRef(onPayment);
  deliver.current = onPayment;
  const deliverInvoice = useRef(onInvoice);
  deliverInvoice.current = onInvoice;
  const ownRef = useRef(own);
  ownRef.current = own;

  const readFile = useCallback(async (file: File | null | undefined) => {
    const mine = ++gen.current;
    const pdf = file?.type === 'application/pdf';
    // A PDF's pages: the phone's PdfRenderer, or the Documents module on the desktop.
    const phonePdf = IS_ANDROID && pdf ? window.girovoMobile?.pdfPages : undefined;
    if (!file || (!file.type.startsWith('image/') && !phonePdf && !(pdf && !IS_ANDROID))) {
      setScan({ status: 'error', problem: 'notAnImageOrPdf' });
      return;
    }
    setScan({ status: 'reading' });
    let text: string | null = null;
    let pages: Blob[] = [];
    // The desktop's PDFs carry their own text, page by page.
    let texts: (PageLines | null)[] = [];
    try {
      if (pdf && !IS_ANDROID) {
        const read = await (await import('./documents')).pdfPages(file);
        pages = read.map((p) => p.image);
        texts = read.map((p) => p.text);
      } else {
        pages = phonePdf ? await phonePdf(file) : [file];
      }
      // A PDF's first pages, one after the other, until one has the code.
      for (const image of pages) {
        text = await readQrFromBlob(image);
        if (text || mine !== gen.current) break;
      }
    } catch (err) {
      if (documentsMissing(err)) {
        if (mine === gen.current) setScan({ status: 'module', file });
        return;
      }
      text = null;
    }
    if (mine !== gen.current) return;
    if (!text && deliverInvoice.current && pages[0]) {
      // No GiroCode: the first page's text, read on this device.
      let invoice: Awaited<ReturnType<typeof readInvoicePage>> = null;
      try {
        invoice = await readInvoicePage(pages[0], ownRef.current, texts[0], file.name || undefined);
      } catch (err) {
        if (documentsMissing(err)) {
          if (mine === gen.current) setScan({ status: 'module', file });
          return;
        }
      }
      if (mine !== gen.current) return;
      if (!invoice) { setScan({ status: 'error', problem: 'nothingRead' }); return; }
      setScan({ status: 'idle' });
      deliverInvoice.current(invoice.read, invoice.page, file);
      return;
    }
    if (!text) { setScan({ status: 'error', problem: 'noCode' }); return; }
    const payment = parseEpcPayload(text);
    if (!payment) { setScan({ status: 'error', problem: 'notEpc' }); return; }
    setScan({ status: 'idle' });
    deliver.current(payment, file);
  }, []);

  /** A GiroCode's text pasted as text ("BCD\n002\n…"); false when it is not one. */
  const readText = useCallback((text: string): boolean => {
    if (!/^\s*BCD\s*[\r\n]/.test(text)) return false;
    gen.current++;
    const payment = parseEpcPayload(text);
    if (!payment) { setScan({ status: 'error', problem: 'notEpc' }); return true; }
    setScan({ status: 'idle' });
    deliver.current(payment, null);
    return true;
  }, []);

  /** Android: Google's code scanner, its text read as a GiroCode. */
  const scanCamera = useCallback(async () => {
    const scanner = window.girovoMobile?.scanner;
    if (!scanner) return;
    const mine = ++gen.current;
    setScan({ status: 'idle' });
    const result = await scanner.scan();
    if (mine !== gen.current || 'canceled' in result) return;
    if ('unavailable' in result) { setScan({ status: 'error', problem: 'noScanner' }); return; }
    if ('failed' in result) { setScan({ status: 'error', problem: 'scanFailed' }); return; }
    const payment = parseEpcPayload(result.value);
    if (!payment) { setScan({ status: 'error', problem: 'notEpc' }); return; }
    deliver.current(payment, null);
  }, []);

  /** Android: Google's document scanner — the invoice photographed, then read like a picked image. */
  const scanDocument = useCallback(async () => {
    const scanner = window.girovoMobile?.docScanner;
    if (!scanner) return;
    const mine = ++gen.current;
    setScan({ status: 'idle' });
    const result = await scanner.scan({ pages: 1 });
    if (mine !== gen.current || 'canceled' in result) return;
    if ('unavailable' in result) { setScan({ status: 'error', problem: 'noScanner' }); return; }
    if ('failed' in result) { setScan({ status: 'error', problem: 'scanFailed' }); return; }
    await readFile(result.pages[0]);
  }, [readFile]);

  const reset = useCallback(() => { gen.current++; setScan({ status: 'idle' }); }, []);

  return { scan, readFile, readText, scanCamera, scanDocument, reset };
}

/**
 * Drag-and-drop for a whole region (the sheet's body): `dragging` is true
 * while files hover over it, so the drop zone can light up wherever the
 * pointer is. Prevents the browser — and the desktop shell — from opening a
 * dropped file in place of the app.
 */
export function useFileDrop(enabled: boolean, onFile: (f: File | null) => void) {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);

  const handlers = {
    onDragEnter: (e: DragEvent) => {
      if (!enabled || !carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      depth.current++;
      setDragging(true);
    },
    onDragOver: (e: DragEvent) => {
      if (!enabled || !carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
    },
    onDragLeave: (e: DragEvent) => {
      if (!enabled || !carriesFiles(e.dataTransfer)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer)) return;
      e.preventDefault();
      depth.current = 0;
      setDragging(false);
      if (!enabled) return;
      onFile(imageFromTransfer(e.dataTransfer) ?? e.dataTransfer.files?.[0] ?? null);
    },
  };
  return { dragging, handlers };
}

/**
 * The visible way in: a dashed strip that is also the file picker's button.
 * The drag and paste hints only appear where a mouse and keyboard are likely.
 */
export function GiroCodeDrop({
  scan, dragging, onFile, onScan, className,
}: {
  scan: ScanState;
  dragging: boolean;
  onFile: (f: File | null) => void;
  /** Android: the camera. */
  onScan?: () => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const words = useT().transfer.giro;
  const reading = scan.status === 'reading';
  const errorId = 'girocode-error';

  // The phone: the camera first, an image or a PDF of the invoice beside it.
  if (IS_ANDROID && onScan) {
    return (
      <div className={className}>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            iconLeft={reading ? <Spinner size={16} /> : <ScanIcon size={18} />}
            disabled={reading}
            aria-describedby={scan.status === 'error' ? errorId : undefined}
            onClick={onScan}
          >
            {reading ? words.reading : words.scan}
          </Button>
          <Button variant="tertiary" disabled={reading} onClick={() => input.current?.click()}>
            {words.fromFile}
          </Button>
        </div>
        <input
          ref={input}
          type="file"
          accept="image/*,application/pdf"
          hidden
          tabIndex={-1}
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            e.target.value = '';
            if (f) onFile(f);
          }}
        />
        <span className="sr-only" role="status">{reading ? words.readingStatus : ''}</span>
        {scan.status === 'error' && (
          <p id={errorId} role="alert" className="mt-2 flex items-start gap-1.5 text-[14px] leading-snug font-semibold text-red">
            <AlertTriangleIcon size={16} className="mt-0.5 shrink-0" />
            <span>{words.errors[scan.problem]}</span>
          </p>
        )}
      </div>
    );
  }

  return (
    <div className={className}>
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={reading}
        aria-describedby={scan.status === 'error' ? errorId : undefined}
        className={cx(
          'group flex min-h-13 w-full items-center gap-3 rounded-[var(--radius-chip)] border-[1.5px] border-dashed px-3.5 py-2.5 text-left',
          'transition-[background-color,border-color] duration-150 disabled:cursor-progress',
          dragging
            ? 'border-accent bg-accent-soft'
            : 'border-line-strong hover:border-accent hover:bg-[color-mix(in_srgb,var(--accent-soft)_55%,transparent)]',
        )}
      >
        <span
          aria-hidden
          className={cx(
            'grid size-9 shrink-0 place-items-center rounded-full transition-colors duration-150',
            dragging ? 'bg-accent text-accent-ink' : 'bg-accent-soft text-accent',
          )}
        >
          {reading ? <Spinner size={16} /> : <QrIcon size={18} />}
        </span>
        <span className="min-w-0 flex-1 leading-snug">
          <span className="block text-[14.5px] font-semibold text-accent">
            {reading ? words.reading : dragging ? words.dropHere : words.read}
          </span>
          {/* While it reads, the spinner and "wird gelesen" say it all. */}
          {!reading && (
            <span className="block text-[13px] text-ink-3">
              <span className="pointer-fine:hidden">{words.pick}</span>
              <span className="hidden pointer-fine:inline">{words.pickOrDrop}</span>
            </span>
          )}
        </span>
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*,application/pdf"
        hidden
        tabIndex={-1}
        onChange={(e) => {
          const f = e.target.files?.[0] ?? null;
          e.target.value = ''; // the same file again must fire a change
          if (f) onFile(f);
        }}
      />
      <span className="sr-only" role="status">{reading ? words.readingStatus : ''}</span>
      {scan.status === 'module' && <ModuleNeeded contract={DOCUMENTS_READ} major={DOCUMENTS_READ_MAJOR} purpose={words.module} onInstalled={() => onFile(scan.file)} />}
      {scan.status === 'error' && (
        <p id={errorId} role="alert" className="mt-2 flex items-start gap-1.5 text-[13.5px] leading-snug font-semibold text-red">
          <AlertTriangleIcon size={16} className="mt-px" />
          <span>{words.errors[scan.problem]}</span>
        </p>
      )}
    </div>
  );
}
