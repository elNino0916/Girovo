// Saving and printing, as the desktop shell offers them to the page
// (window.electronFiles, window.electronPDF — types/electron-window.d.ts), so
// lib/download.ts and components/Statement.tsx work unchanged:
//
//  - a file (the CSV export) is saved through Android's own "save to" picker;
//  - a document (Kontoauszug, Buchungsbeleg, Mitteilung) goes to Android's
//    print dialog, where "Save as PDF" is one of the printers. The WebView
//    prints what @media print shows, as Chromium's printToPDF does on the
//    desktop. On the iPhone the app makes the PDF and hands it to the share
//    sheet ("In Dateien sichern", "Drucken"); WebKit leaves out the text in
//    the bottom margin (@page margin boxes), so the app is told it.

import { Buffer } from 'buffer';
import { IS_IOS } from '../../lib/platform.ts';
import { GirovoDevice, type PageMarks } from '../native';

const MIME: Record<string, string> = {
  csv: 'text/csv',
  pdf: 'application/pdf',
  png: 'image/png',
  txt: 'text/plain',
  zip: 'application/zip',
};

const mimeOf = (name: string) => MIME[name.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

/** The iPhone only: what the sheet says in its bottom margin (components/Statement.tsx PageMarks). */
function pageMarks(): PageMarks | undefined {
  const text = document.querySelector<HTMLElement>('[data-page-marks]')?.dataset.pageMarks;
  return text ? (JSON.parse(text) as PageMarks) : undefined;
}

/**
 * The iPhone's paper has the margins already (ios/App/Girovo/DevicePlugin.swift
 * Paper): WebKit would take part of the page's own off once more, at the sides.
 */
function marginsFromPaper(): void {
  const style = document.createElement('style');
  style.textContent = '@page { margin: 0 !important; }';
  document.head.append(style);
}

export function installFiles(): void {
  if (IS_IOS) marginsFromPaper();
  window.electronFiles = {
    async save(suggestedName, bytes) {
      try {
        const { result } = await GirovoDevice.saveFile({
          name: suggestedName,
          mime: mimeOf(suggestedName),
          data: Buffer.from(bytes).toString('base64'),
        });
        return result === 'saved' ? { ok: true } : { ok: false, canceled: true };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };

  window.electronPDF = {
    async exportPDF(suggestedName) {
      try {
        // Android names the PDF after the job: the suggested file name, without .pdf.
        const { result } = await GirovoDevice.print({ name: suggestedName.replace(/\.pdf$/i, ''), marks: pageMarks() });
        if (result === 'canceled') return { ok: false, canceled: true };
        if (result === 'failed') return { ok: false, error: 'print failed' };
        return { ok: true, filePath: '' };
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

/** Hands a file to another app (the share sheet): a GiroCode, an export. */
export async function shareFile(name: string, blob: Blob, title?: string): Promise<void> {
  const data = Buffer.from(new Uint8Array(await blob.arrayBuffer())).toString('base64');
  await GirovoDevice.shareFile({ name, mime: blob.type || mimeOf(name), data, title });
}
