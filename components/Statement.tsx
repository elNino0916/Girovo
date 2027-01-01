'use client';

// The printable Kontoauszug / Buchungsbeleg / bank message (Mitteilung).
//
// No PDF library: this renders a print-only sheet (Tailwind's `print:` variant,
// hidden on screen) from data already sitting in memory, then calls
// window.print() — the browser's own "Save as PDF" target is the actual PDF
// generator. That keeps a local-only banking app from adding a renderer
// dependency (or a headless-Chromium one) just to lay out a table of numbers.
//
// The sheets are one document family, built on the `.doc` system in
// globals.css: five type sizes in points, a spacing scale in points, one label
// rail every block aligns to, three rules and one tinted panel. Structure comes
// from alignment and space — a printed financial document earns its authority
// from order, and a page of competing enclosures reads as busy instead.
//
// The paper is a record for people who are not the user, so it prints what
// the bank sent: names, purposes and references word for word (only encoding
// damage repaired), balances only as the bank reported them or plainly marked
// as worked out, and a booking's state exactly as the screen states it —
// vorgemerkt, noch nicht gebucht, gebucht. A bank message prints its subject
// and text as the bank sent them, line breaks and all. What a sheet says, and
// the arithmetic behind it, lives in lib/print-doc.ts; this file only lays it
// out.
//
// The footer says plainly that the document was generated here, seals it with
// a SHA-256 over the exact data on the page, and names the generator.
//
// The sheet's own words follow the interface language (lib/i18n), and so do
// its figures and dates (lib/format.ts); the bank's words never do. The seal
// covers the data only, so the same bookings give the same reference in
// either language.

import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { bankNumberOf } from '@/lib/account-key';
import type { LetterLine } from '@/lib/cancel-letter';
import { isCardAccount } from '@/lib/balances';
import { categoryLabel, txBic } from '@/lib/categories';
import { dayKey, fmtDate, fmtDecimal, fmtIban, ibanCountry, translateType } from '@/lib/format';
import { APP_NAME, OFFICIAL } from '@/lib/edition';
import { intlLocale, msgs } from '@/lib/i18n';
import { IS_IOS } from '@/lib/platform';
import { rich, useT } from '@/lib/i18n/react';
import {
  bankLine, bookingReferences, bookingState, creditLine, cssString, fmtBalance, fmtBlz, fmtMovement, messageLines,
  paperText, statementLedger, statementNumberRange, statementPeriod,
  type BookingState, type DocRef, type LedgerFigure, type StatementLedger,
} from '@/lib/print-doc';
import type { SerializedAccount, SerializedBalance, SerializedTransaction } from '@/lib/fints-types';
import { taxLineText, type YearCoverage } from '@/lib/tax-year';
import type { ChosenBank, PrintJob } from './FintsProvider';
import { useFints, useLogoFile } from './FintsProvider';
import { trackUsage } from './telemetry/usage';

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || '';

type StatementJob = Extract<PrintJob, { kind: 'statement' }>;
type TransactionJob = Extract<PrintJob, { kind: 'transaction' }>;
type MessageJob = Extract<PrintJob, { kind: 'message' }>;
type TaxYearJob = Extract<PrintJob, { kind: 'taxYear' }>;
type LetterJob = Extract<PrintJob, { kind: 'letter' }>;
type SheetJob = Extract<PrintJob, { kind: 'sheet' }>;

export function Statement() {
  const { printJob, closePrintJob, toast } = useFints();
  const stamp = useSeal(printJob);
  const sheet = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!printJob || !stamp) return;
    let cancelled = false;
    // The desktop shell exports straight out of Chromium instead of going
    // through window.print(): on Windows that route hands the PDF to the OS
    // print dialog's "Microsoft Print to PDF" virtual printer, whose driver is
    // a separate OS component that can fail with "Configuration error.
    // 0x80070002" on machines where it's missing or corrupt — see main.cjs.
    const electronPDF = typeof window !== 'undefined' ? window.electronPDF : undefined;

    const onAfterPrint = () => closePrintJob();
    if (!electronPDF) window.addEventListener('afterprint', onAfterPrint);

    // Marks first, then one frame to paint them, then the export.
    void marksSettled(sheet.current).then(() => {
      if (cancelled) return;
      requestAnimationFrame(() => {
        if (cancelled) return;
        if (electronPDF) {
          electronPDF.exportPDF(suggestedFileName(printJob, stamp))
            .then((result) => {
              if (result.ok) trackUsage('export_created', { format: 'pdf', kind: printJob.kind });
              if (!result.ok && 'error' in result) {
                toast(msgs().transactions.doc.pdfFailed(result.error), 'error');
              }
            })
            .finally(() => {
              if (!cancelled) closePrintJob();
            });
        } else {
          window.print();
        }
      });
    });

    return () => {
      cancelled = true;
      if (!electronPDF) window.removeEventListener('afterprint', onAfterPrint);
    };
  }, [printJob, stamp, closePrintJob, toast]);

  if (!printJob || !stamp) return null;
  return <DocumentSheet ref={sheet} job={printJob} stamp={stamp} className="hidden print:block" />;
}

/**
 * A sheet on screen, at A4 width with its page margins — for the design
 * preview, which renders documents to look at and never prints them. The same
 * component the print path uses, so what the preview shows is what the paper
 * says (printing the preview page gives the real pages, too).
 */
export function DocumentPreview({ job }: { job: PrintJob }) {
  const stamp = useSeal(job);
  if (!stamp) return null;
  return <DocumentSheet job={job} stamp={stamp} className="doc-paper" />;
}

function DocumentSheet({
  job, stamp, className, ref,
}: { job: PrintJob; stamp: DocStamp; className: string; ref?: Ref<HTMLDivElement> }) {
  return (
    <div ref={ref} className={`sheet doc ${className}`}>
      {job.kind === 'statement'
        ? <StatementSheet job={job} stamp={stamp} />
        : job.kind === 'transaction'
          ? <TransactionSheet job={job} stamp={stamp} />
          : job.kind === 'taxYear'
            ? <TaxYearSheet job={job} stamp={stamp} />
            : job.kind === 'sheet'
              ? <ModuleSheet job={job} stamp={stamp} />
            : job.kind === 'letter'
              ? <LetterSheet job={job} />
              : <MessageSheet job={job} stamp={stamp} />}
    </div>
  );
}

/**
 * The seal for a job, once its digest has resolved — null until then.
 *
 * The footer states a checksum over the exact data on the page, so a sheet
 * must not reach the print dialog before the digest exists — otherwise the
 * document would go out without its own seal. The stamp is kept with the job
 * it sealed, so a new job never prints under the previous one's seal.
 */
function useSeal(job: PrintJob | null): DocStamp | null {
  const [sealed, setSealed] = useState<{ job: PrintJob; stamp: DocStamp } | null>(null);
  useEffect(() => {
    if (!job) return;
    let alive = true;
    void sealDocument(job).then((stamp) => {
      if (alive) setSealed({ job, stamp });
    });
    return () => {
      alive = false;
    };
  }, [job]);
  return sealed && sealed.job === job ? sealed.stamp : null;
}

/** How long a slow mark may hold up the print dialog before it goes without. */
const MARK_GRACE_MS = 3000;

/**
 * Resolves once every mark on the sheet has settled — loaded or failed.
 *
 * window.print() snapshots the page synchronously, so an image still in flight
 * is simply not in the PDF. The sheet mounts at most a frame before printing,
 * which means the bank's logo starts downloading at almost exactly the wrong
 * moment: it only made it into the export when the URL happened to be warm in
 * the HTTP cache, and was missing from the rest.
 *
 * The grace period matters as much as the wait. A logo that 404s or hangs must
 * never be able to stop somebody printing their own statement, so this resolves
 * either way and the letterhead falls back to a monogram.
 */
function marksSettled(root: HTMLElement | null): Promise<void> {
  const marks = root ? [...root.querySelectorAll('img')] : [];
  if (!marks.length) return Promise.resolve();

  // decode() rather than a bare load event: the sheet is display:none until the
  // print stylesheet reveals it, so a downloaded mark may still be un-decoded
  // at the moment the snapshot is taken. Both outcomes resolve — a mark that
  // cannot be decoded is one the letterhead renders a monogram for.
  const each = marks.map(
    (img) =>
      new Promise<void>((resolve) => {
        const done = () => resolve();
        if (img.complete) {
          void img.decode().then(done, done);
          return;
        }
        img.addEventListener('load', () => void img.decode().then(done, done), { once: true });
        img.addEventListener('error', done, { once: true });
      }),
  );

  return Promise.race([
    Promise.all(each).then(() => undefined),
    new Promise<void>((resolve) => setTimeout(resolve, MARK_GRACE_MS)),
  ]);
}

/** The desktop save dialog's default filename — kept short and filesystem-safe. */
function suggestedFileName(job: PrintJob, stamp: DocStamp): string {
  const { doc } = msgs().transactions;
  if (job.kind === 'taxYear') return `${msgs().tax.doc.file}_${job.summary.year}_${stamp.docId}.pdf`;
  if (job.kind === 'sheet') return `${job.sheet.file}_${stamp.docId}.pdf`;
  // The user's own letter carries no reference of Girovo's.
  if (job.kind === 'letter') return job.file;
  const base = { statement: doc.statementFile, transaction: doc.receiptFile, message: doc.messageFile }[job.kind];
  return `${base}_${stamp.docId}.pdf`;
}

// ---------------------------------------------------------------------------
// Document identity
// ---------------------------------------------------------------------------

type DocStamp = {
  /** Human-citable reference, printed in the letterhead and on every page. */
  docId: string;
  /** SHA-256 over the document's data, or null where WebCrypto is unavailable. */
  sha: string | null;
  /** Fixed at seal time, so the printed timestamp, the digest and every "noch nicht gebucht" agree. */
  created: Date;
};

const s = (v: unknown) => String(v ?? '');

/**
 * Every value the sheet will print, in a fixed order.
 *
 * This — not the PDF bytes, which the browser produces and this code never
 * sees — is what the footer's checksum covers, so the footer names it as a
 * digest of the document's *data*. The day of creation is part of it: whether
 * a booking prints as "noch nicht gebucht" depends on it.
 */
function canonical(job: PrintJob, created: Date): string {
  const acct = (a: SerializedAccount) =>
    [a.accountNumber, a.iban, a.bic, a.currency, a.accountType, a.product, a.holder].map(s).join('|');
  const bank = (b: ChosenBank | null) => [b?.name, b?.bic, b?.blz].map(s).join('|');
  const bal = (b: SerializedBalance | null) =>
    b ? [b.balance, b.currency, dayKey(b.date), b.availableAmount, b.creditLimit].map(s).join('|') : '';
  const entry = (t: SerializedTransaction) =>
    [
      t.entryDate, t.valueDate, t.amount, t.currency, t.remoteName, t.ultimateName, t.remoteIban, t.remoteBic,
      t.creditorId, t.purpose, t.bookingText, t.e2eReference, t.mandateReference, t.customerReference,
      t.bankReference, t.transactionCode, t.primeNotesNr, t.statementNumber, t.additionalInformation,
    ].map(s).join('|');

  if (job.kind === 'taxYear') {
    // The groups by their ids, never their labels: the same year gives the
    // same seal in either language.
    const t = job.summary;
    return [
      'jahresuebersicht', dayKey(created), String(t.year), t.from, t.to, s(job.holder),
      ...job.accounts.map((a) => [a.accountNumber, a.iban, a.bank].map(s).join('|')),
      ...t.accounts.map((a) => [a.accountNumber, a.coverage, a.from, a.to].map(s).join('|')),
      ...t.groups.flatMap((g) => [
        `#${g.id}|${g.total}`,
        ...g.lines.map((l) => `${l.accountNumber}|${l.amount}|${l.share}|${entry(l.tx)}`),
      ]),
    ].join('\n');
  }

  if (job.kind === 'sheet') {
    const t = job.sheet;
    return [
      // Every text the sheet prints, and whose sheet it is. The texts are a module's, so they are written out
      // with their places kept (JSON): no two sheets that read differently come to the same line and so to one seal.
      'blatt', dayKey(created),
      JSON.stringify([job.module.name, job.module.version, job.holder, job.accounts.map((a) => [a.accountNumber, a.iban, a.bank, a.note]), t]),
    ].join('\n');
  }

  if (job.kind === 'letter') return ['kuendigung', dayKey(created), job.letter.text].join('\n');

  if (job.kind === 'message') {
    // When it arrived as the session stored it (ISO), so the seal is the same
    // whichever language the sheet speaks.
    const m = job.message;
    return ['mitteilung', dayKey(created), bank(job.bank), s(m.receivedAt), s(m.subject), s(m.text)].join('\n');
  }

  const head = [job.kind === 'statement' ? 'kontoauszug' : 'buchungsbeleg', dayKey(created), acct(job.account), bank(job.bank)];

  if (job.kind === 'statement') {
    return [
      ...head, bal(job.balance), s(job.from), s(job.to),
      ...(job.blocks ?? []).map((b) =>
        [b.openingBalance, dayKey(b.openingDate), b.closingBalance, dayKey(b.closingDate), b.currency].map(s).join('|')),
      ...job.transactions.map(entry),
    ].join('\n');
  }
  return [...head, String(job.pending), entry(job.tx)].join('\n');
}

async function sha256Hex(text: string): Promise<string | null> {
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    // No WebCrypto — an insecure origin, or an old engine. The sheet still
    // prints; it simply carries no checksum.
    return null;
  }
}

/** FNV-1a, the fallback tag when the digest is unavailable. */
function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36).toUpperCase().padStart(7, '0').slice(0, 7);
}

async function sealDocument(job: PrintJob): Promise<DocStamp> {
  const created = new Date();
  const payload = canonical(job, created);
  const sha = await sha256Hex(payload);
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${created.getFullYear()}${pad(created.getMonth() + 1)}${pad(created.getDate())}`;
  // Derived from the contents, so the same data on the same day always yields
  // the same reference and two different exports never collide.
  // A module's sheet has a mark of its own: by its reference alone it is no document of Girovo's making.
  const mark = job.kind === 'sheet' ? 'MB' : 'SK';
  return { docId: `${mark}-${day}-${sha ? sha.slice(0, 8).toUpperCase() : fnv1a(payload)}`, sha, created };
}

/** "04.10.2026, 14:32 Uhr (MESZ)" ("04/10/2026, 14:32 (CEST)") — a timestamp that says which clock it is on. */
function fmtTimestamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const zone = new Intl.DateTimeFormat(intlLocale(), { timeZoneName: 'short' })
    .formatToParts(d)
    .find((part) => part.type === 'timeZoneName')?.value;
  return msgs().transactions.doc.created(fmtDate(d), `${pad(d.getHours())}:${pad(d.getMinutes())}`, zone);
}

// ---------------------------------------------------------------------------
// The document system
// ---------------------------------------------------------------------------

/**
 * The text in the bottom page margin, on every printed page: what the page
 * belongs to on the left, the reference and "Seite 2 von 3" on the right — so
 * a page that comes loose can still be put back, and a reader can see that
 * none is missing.
 *
 * Page-margin boxes inherit from the page, not from the sheet, and next/font
 * sets the face's variable on <body> — so the face is read off the sheet once
 * it is mounted and written into the rule. Until then (and in an engine
 * without margin boxes) the page simply carries no marks.
 */
function PageMarks({ left, right }: { left: string; right: string }) {
  const tr = useT();
  const ref = useRef<HTMLStyleElement>(null);
  const [family, setFamily] = useState('');
  useLayoutEffect(() => {
    const host = ref.current?.parentElement;
    if (host) setFamily(getComputedStyle(host).fontFamily);
  }, []);
  const box = `${family ? `font-family: ${family};` : ''} font-size: 8pt; color: #5f6b78;`;
  // "Seite 2 von 3": the words as CSS strings, the numbers as the printer's own counters.
  const pageOf = tr.transactions.doc
    .pageOf({ counter: 'page' }, { counter: 'pages' })
    .map((part) => (typeof part === 'string' ? cssString(part) : `counter(${part.counter})`))
    .join(' ');
  const css =
    `@page { @bottom-left { content: ${cssString(left)}; ${box} }` +
    ` @bottom-right { content: ${cssString(`${right} · `)} ${pageOf}; ${box} } }`;
  // WebKit has no margin boxes: the iPhone app draws the marks itself (mobile/bridges/files.ts).
  const marks = IS_IOS ? JSON.stringify({ left, right: `${right} · ${tr.transactions.doc.pageOf('{page}', '{pages}').join('')}` }) : undefined;
  return <style ref={ref} data-page-marks={marks}>{css}</style>;
}

type Cast = 'text' | 'fig' | 'mono' | 'iban' | 'ref';

const CAST_CLASS: Record<Cast, string> = {
  text: '',
  fig: 'doc-fig',
  mono: 'doc-mono',
  iban: 'doc-mono doc-iban',
  ref: 'doc-mono doc-ref',
};

/** One label/value pair on the rail. Rendered as two grid cells, not a row. */
type Pair = { label: string; value: ReactNode; cast?: Cast };

/**
 * A block of label/value pairs on the shared rail, under a heading.
 *
 * Returns nothing at all when no row has a value, so a document can never
 * print a heading over an empty space — the sparse cases (a Vormerkposten with
 * no references yet) are the common ones, not the exception.
 */
function PairBlock({ title, rows }: { title: string; rows: Pair[] }) {
  const filled = rows.filter((r) => r.value !== '' && r.value != null);
  if (!filled.length) return null;
  return (
    <Block title={title}>
      <Pairs rows={filled} />
    </Block>
  );
}

function Pairs({ rows, rail = 'full' }: { rows: Pair[]; rail?: 'full' | 'auto' }) {
  return (
    <div className={rail === 'auto' ? 'doc-pairs doc-pairs-auto' : 'doc-pairs'}>
      {rows.map(({ label, value, cast = 'text' }, i) => (
        <Fragment key={`${label}-${i}`}>
          <span className="doc-label">{label}</span>
          <span className={CAST_CLASS[cast]}>{value}</span>
        </Fragment>
      ))}
    </div>
  );
}

/** A titled block. The heading stays with what it introduces. */
function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="doc-block keep">
      <h2 className="doc-section keep-next">{title}</h2>
      {children}
    </section>
  );
}

/**
 * The institution's mark, with a monogram behind it.
 *
 * A logo that fails to load leaves an image element with no intrinsic size, which
 * collapses to zero width and takes the letterhead's mark away silently. The
 * monogram is what the document falls back to — a brand with no file of its
 * own, and a file that could not be fetched, look the same and both keep the
 * letterhead's proportions.
 */
function BankMark({ bank, logoFile }: { bank: ChosenBank | null; logoFile?: string }) {
  const [broken, setBroken] = useState(false);

  if (logoFile && !broken) {
    return (
      // A mark beside the bank's own name: decorative, so no alt text.
      // eslint-disable-next-line @next/next/no-img-element
      <img src={`/logos/${logoFile}`} alt="" onError={() => setBroken(true)} className="doc-mark" />
    );
  }

  return (
    <span className="doc-monogram" aria-hidden>
      {(bank?.name || '?').trim().slice(0, 1).toUpperCase()}
    </span>
  );
}

/**
 * The letterhead: the institution the account is held at on the left, the
 * document's name and its reference block on the right, closed by the navy
 * rule. The bank is named as the account's institution — not as the
 * document's author: it did not issue this sheet, and the letterhead is not
 * allowed to imply that it did. The generator names itself in the footer.
 */
function Letterhead({
  bank, title, info,
}: { bank: ChosenBank | null; title: string; info: [string, ReactNode, Cast?][] }) {
  const { doc } = useT().transactions;
  const logoFile = useLogoFile(bank?.brand);
  const codes = [
    bank?.bic ? ['BIC', bank.bic] : null,
    bank?.blz ? [doc.blz, fmtBlz(bank.blz)] : null,
  ].filter((c): c is [string, string] => !!c);
  return (
    <header className="doc-head keep">
      <div className="flex min-w-0 items-start gap-[var(--s-5)]">
        <BankMark bank={bank} logoFile={logoFile} />
        <div className="min-w-0">
          <p className="doc-lead">{bank?.name || doc.bank}</p>
          <p className="doc-small doc-soft mt-[var(--s-1)]">{doc.institution}</p>
          {codes.length > 0 && (
            <Facts
              className="doc-small doc-soft"
              items={codes.map(([label, value]) => <>{label}{NBSP}<span className="doc-mono">{value}</span></>)}
            />
          )}
        </div>
      </div>

      <div className="shrink-0">
        <h1 className="doc-title">{title}</h1>
        <div className="doc-info doc-small">
          {info.map(([label, value, cast = 'text']) => (
            <Fragment key={label}>
              <span className="doc-soft">{label}</span>
              <span className={CAST_CLASS[cast]}>{value}</span>
            </Fragment>
          ))}
        </div>
      </div>
    </header>
  );
}

const NBSP = '\u00a0';

/**
 * A run of short facts separated by dots. The dot is glued to the fact before
 * it, so a wrapped line never starts with one; a label is glued to its value
 * the same way where the caller joins them with NBSP.
 */
function Facts({ items, className }: { items: ReactNode[]; className: string }) {
  if (!items.length) return null;
  return (
    <p className={className}>
      {items.map((item, i) => (
        <Fragment key={i}>
          {i > 0 && `${NBSP}· `}
          {item}
        </Fragment>
      ))}
    </p>
  );
}

/** The end-of-document line: a printed document says where it stops. */
function EndMarker({ label }: { label: string }) {
  return <p className="doc-end doc-small doc-quiet keep">{label}</p>;
}

/**
 * Who made this, from what, and its seal. Plainly not the bank: the sentence
 * every sheet ends on says the bank did not issue it. `made` words that
 * sentence for a sheet that is not made from bookings.
 */
function SheetFooter({
  stamp, notes, made,
}: { stamp: DocStamp; notes: string[]; made?: (generator: string) => string }) {
  const { transactions: { doc }, source } = useT();
  const generator = [APP_NAME, APP_VERSION].filter(Boolean).join(' ');
  return (
    <footer className="doc-foot doc-small doc-quiet keep">
      <div className="max-w-[150mm] space-y-[var(--s-1)]">
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
        <p>{(made ?? doc.generatedBy)(generator)}</p>
        {!OFFICIAL && <p>{source.label}</p>}
      </div>

      {stamp.sha && (
        <p className="mt-[var(--s-3)] flex gap-[var(--s-4)]">
          {/* Over the data the sheet prints (see canonical), not over the PDF's bytes. */}
          <span className="shrink-0">{doc.checksum}</span>
          {/* Grouped in eights so a reader can compare it against another copy
              without losing their place, and free to wrap at those seams. */}
          <span className="doc-mono">{(stamp.sha.toUpperCase().match(/.{1,8}/g) || []).join(' ')}</span>
        </p>
      )}
    </footer>
  );
}

/** "1.777,78 EUR" — a balance with its currency, as the paper states money outside the table. */
const balanceText = (v: number, currency: string) => `${fmtBalance(v)} ${currency}`;

// ---------------------------------------------------------------------------
// Kontoauszug (date-range statement)
// ---------------------------------------------------------------------------

/** Oldest first by local Buchungstag; within a day, in the bank's own order. */
function oldestFirst(txs: readonly SerializedTransaction[]): SerializedTransaction[] {
  return txs
    .map((tx, i) => ({ tx, i, day: dayKey(tx.entryDate || tx.valueDate) }))
    .sort((a, b) => (a.day === b.day ? a.i - b.i : a.day < b.day ? -1 : 1))
    .map((x) => x.tx);
}

function StatementSheet({ job, stamp }: { job: StatementJob; stamp: DocStamp }) {
  const tr = useT();
  const doc = tr.transactions.doc;
  const { account, bank, balance, transactions } = job;
  const currency = balance?.currency || account.currency || 'EUR';
  const rows = oldestFirst(transactions);
  const states = rows.map((t) => bookingState(t, false, stamp.created));
  const ledger = statementLedger({
    txs: transactions,
    closing: balance ? { balance: balance.balance, date: balance.date } : null,
    blocks: job.blocks,
    currency,
  });
  const period = statementPeriod(job.from, job.to, transactions);
  const periodText = `${period.from ? fmtDate(period.from) : '—'} – ${period.to ? fmtDate(period.to) : '—'}`;
  const stmtNo = statementNumberRange(rows);
  const iban = fmtIban(account.iban);
  // A card by its Kontoart is a card on paper, as on screen (its line below is a Kreditrahmen).
  const kind = isCardAccount(account) ? tr.transactions.card.creditCard : translateType(account.accountType);

  const notes = [
    states.includes('ahead') ? doc.aheadNote : '',
    ledger.opening?.source === 'derived' ? doc.openingDerived : '',
    ledger.closing?.source === 'derived' ? doc.closingDerived : '',
    doc.noPending,
  ].filter(Boolean);

  return (
    <article>
      <PageMarks
        left={[doc.statement, iban || bankNumberOf(account.accountNumber), periodText].filter(Boolean).join(' · ')}
        right={stamp.docId}
      />
      <Letterhead
        bank={bank}
        title={doc.statement}
        info={[
          [doc.period, periodText, 'fig'],
          ...(stmtNo ? [[tr.transactions.refs.statementNo, stmtNo, 'fig'] as [string, string, Cast]] : []),
          [doc.createdLabel, fmtTimestamp(stamp.created), 'fig'],
          [doc.document, stamp.docId, 'mono'],
        ]}
      />

      {/* Whose account, and which one. */}
      <section className="doc-columns keep mt-[var(--s-5)]">
        <Pairs
          rows={[
            { label: doc.holder, value: <span className="doc-strong">{bankLine(account.holder) || '—'}</span> },
            { label: tr.common.account.account, value: [kind, account.product].filter((v, i, all) => v && all.indexOf(v) === i).join(' · ') },
          ]}
        />
        <Pairs
          rail="auto"
          rows={[
            ...(iban ? [{ label: 'IBAN', value: iban, cast: 'iban' } satisfies Pair] : []),
            { label: doc.accountNumber, value: bankNumberOf(account.accountNumber), cast: 'mono' },
          ]}
        />
      </section>

      <section className="doc-block doc-block-table">
        <h2 className="doc-section keep-next">{tr.common.booking.transactions}</h2>
        <table className="doc-table">
          <thead>
            {/* Repeats on every printed page; the page margin names the account. */}
            <tr>
              <th scope="col" className="doc-col-date">{tr.transactions.entryDate}</th>
              <th scope="col" className="doc-col-date">{tr.transactions.valueDate}</th>
              <th scope="col" className="doc-col-text">{doc.details}</th>
              <th scope="col" className="doc-col-amount">{ledger.mixed ? tr.common.booking.amount : doc.amountIn(currency)}</th>
            </tr>
          </thead>
          <tbody>
            {ledger.opening && <BalanceRow label={doc.opening} figure={ledger.opening} />}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="doc-quiet py-[var(--s-7)] text-center">{doc.empty}</td>
              </tr>
            )}
            {rows.map((t, i) => (
              <BookingRow key={i} tx={t} state={states[i]} mixed={ledger.mixed} />
            ))}
          </tbody>
        </table>
      </section>

      <Totals ledger={ledger} currency={currency} balance={balance} account={account} />

      <EndMarker label={doc.statementEnd(endCount(rows.length, ledger.outstanding?.count ?? 0))} />
      <SheetFooter stamp={stamp} notes={notes} />
    </article>
  );
}

/**
 * The end line's count, matching the sums above it: the bookings the balance
 * contains, plus those set apart as "Noch nicht enthalten" — so a reader who
 * adds Gutschriften and Belastungen finds the same number.
 */
function endCount(rows: number, outstanding: number): string {
  return msgs().transactions.doc.endCount(rows - outstanding, outstanding);
}

/** "Alter Kontostand am 05.07.2026" — the ledger's first line, in the amount column. */
function BalanceRow({ label, figure }: { label: string; figure: LedgerFigure }) {
  const { doc } = useT().transactions;
  return (
    <tr className="doc-row-balance keep-next">
      <td colSpan={3} className="doc-col-text">
        {figure.date ? rich(doc.balanceOn(label, <span className="doc-fig">{fmtDate(figure.date)}</span>)) : label}
        {figure.source === 'derived' && <span className="doc-soft font-normal"> {doc.derived}</span>}
      </td>
      <td className="doc-col-amount doc-fig">{fmtBalance(figure.amount)}</td>
    </tr>
  );
}

/**
 * The references a statement row carries, under short labels — the creditor
 * first, because with the mandate it is what identifies a direct debit. A
 * reference the purpose already prints (an order number) is not repeated.
 */
const ROW_REFS = ['cred', 'mref', 'eref'] as const satisfies readonly DocRef['key'][];

function BookingRow({ tx, state, mixed }: { tx: SerializedTransaction; state: BookingState; mixed: boolean }) {
  const tr = useT();
  const doc = tr.transactions.doc;
  const text = paperText(tx);
  const refs = bookingReferences(tx, text.parsed);
  const prose = text.purposeLines.join(' ');
  const credit = Math.round(tx.amount * 100) > 0;
  const iban = fmtIban(tx.remoteIban);
  const refLabel: Record<(typeof ROW_REFS)[number], string> = {
    cred: tr.common.booking.creditorId,
    mref: doc.mandateShort,
    eref: doc.e2eShort,
  };

  const meta: ReactNode[] = [];
  if (text.via) meta.push(tr.transactions.via(text.via));
  if (iban) meta.push(<span className="doc-mono doc-iban">{iban}</span>);
  for (const key of ROW_REFS) {
    const ref = refs.find((r) => r.key === key);
    if (ref && !prose.includes(ref.value)) {
      meta.push(<><span className="whitespace-nowrap">{refLabel[key]}</span>{NBSP}<span className="doc-mono doc-ref">{ref.value}</span></>);
    }
  }

  return (
    <tr>
      <td className="doc-col-date">
        <span className="doc-fig">{fmtDate(tx.entryDate || tx.valueDate)}</span>
        {state === 'ahead' && <span className="doc-small doc-soft block">{tr.transactions.state.ahead}</span>}
      </td>
      <td className="doc-col-date doc-fig">{fmtDate(tx.valueDate)}</td>
      <td className="doc-col-text">
        {/* Who, then what kind of booking — on one line. */}
        <p>
          <span className="doc-strong">{text.name || text.bookingText || tr.transactions.fallbackName}</span>
          {text.name && text.bookingText && <span className="doc-kind">{text.bookingText}</span>}
        </p>
        {text.bankName && <p className="doc-small doc-soft">{doc.bankNameLine(text.bankName)}</p>}
        {text.purposeLines.map((line, n) => (
          <p key={n} className="doc-soft">{line}</p>
        ))}
        {meta.length > 0 && (
          <Facts className="doc-small doc-quiet mt-[var(--s-1)]" items={meta} />
        )}
      </td>
      <td className={`doc-col-amount doc-fig doc-strong ${credit ? 'doc-credit' : ''}`}>
        {fmtMovement(tx.amount)}
        {mixed && <span className="doc-small doc-quiet"> {tx.currency}</span>}
      </td>
    </tr>
  );
}

/**
 * The arithmetic a reader checks, under the amount column: the two sums, then
 * the new balance. Alter Kontostand opened the table; together they add up —
 * and where the bank's own figures do not, the sheet says by how much rather
 * than making them fit.
 */
function Totals({
  ledger, currency, balance, account,
}: { ledger: StatementLedger; currency: string; balance: SerializedBalance | null; account: SerializedAccount }) {
  const { doc } = useT().transactions;
  const limit = creditLine(balance?.creditLimit, account.accountType);
  const qualifiers = [
    balance?.availableAmount != null ? doc.available(balanceText(balance.availableAmount, balance.currency)) : '',
    limit && balance ? `${limit.label} ${balanceText(limit.amount, balance.currency)}` : '',
  ].filter(Boolean);

  return (
    <section className="doc-totals keep" aria-label={doc.totals}>
      {ledger.mixed ? (
        <p className="doc-small doc-soft">{doc.mixed}</p>
      ) : (
        <>
          <div className="doc-totals-row">
            <span className="doc-soft"><span className="doc-fig">{doc.credits(ledger.credits.count)}</span></span>
            <span className={`doc-fig doc-strong ${ledger.credits.count ? 'doc-credit' : ''}`}>{fmtMovement(ledger.credits.sum)}</span>
          </div>
          <div className="doc-totals-row">
            <span className="doc-soft"><span className="doc-fig">{doc.debits(ledger.debits.count)}</span></span>
            <span className="doc-fig doc-strong">{fmtMovement(ledger.debits.sum)}</span>
          </div>
        </>
      )}

      {/* The final figure between a rule and a double rule — the
          Summenstrich a reader of any German statement knows. */}
      <div className="doc-totals-row doc-total-final">
        <span className="doc-strong">
          {ledger.closing?.date
            ? rich(doc.balanceOn(doc.closing, <span className="doc-fig">{fmtDate(ledger.closing.date)}</span>))
            : doc.closing}
          {ledger.closing?.source === 'derived' && <span className="doc-soft font-normal"> {doc.derived}</span>}
        </span>
        <span className="doc-lead doc-fig font-bold">
          {ledger.closing ? balanceText(ledger.closing.amount, currency) : doc.notReported}
        </span>
      </div>

      {ledger.outstanding && (
        <div className="doc-totals-row doc-small doc-soft">
          <span>
            {rich(doc.notIncluded(
              ledger.outstanding.count,
              <span className="doc-fig">{fmtDate(ledger.outstanding.firstDay)}</span>,
            ))}
          </span>
          <span className="doc-fig">{fmtMovement(ledger.outstanding.sum)}</span>
        </div>
      )}
      {ledger.difference != null && (
        <p className="doc-small doc-soft mt-[var(--s-1)]">
          {rich(doc.unexplained(<span className="doc-fig">{fmtDecimal(Math.abs(ledger.difference))} {currency}</span>))}
        </p>
      )}
      {qualifiers.length > 0 && (
        <Facts className="doc-small doc-soft mt-[var(--s-1)] text-right" items={qualifiers} />
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Buchungsbeleg (single-transaction receipt)
// ---------------------------------------------------------------------------

function TransactionSheet({ job, stamp }: { job: TransactionJob; stamp: DocStamp }) {
  const tr = useT();
  const doc = tr.transactions.doc;
  const { account, bank, tx } = job;
  const state = bookingState(tx, job.pending, stamp.created);
  const text = paperText(tx);
  const credit = Math.round(tx.amount * 100) > 0;
  const currency = tx.currency || account.currency || 'EUR';
  const own = ibanCountry(account.iban);
  const remote = ibanCountry(tx.remoteIban);
  // A country line only where it says something: when either side is abroad.
  const showCountry = (own && own.code !== 'DE') || (remote && remote.code !== 'DE');
  const entryDay = dayKey(tx.entryDate);
  const valueDay = dayKey(tx.valueDate);
  const extra = String(tx.additionalInformation ?? '').trim();
  const showExtra = !!extra && extra.toLowerCase() !== text.bookingText.toLowerCase();

  const subline = [
    text.bookingText,
    text.via ? tr.transactions.via(text.via) : '',
  ].filter(Boolean);

  return (
    <article>
      <PageMarks left={doc.receipt} right={stamp.docId} />
      <Letterhead
        bank={bank}
        title={doc.receipt}
        info={[
          [doc.createdLabel, fmtTimestamp(stamp.created), 'fig'],
          [doc.document, stamp.docId, 'mono'],
        ]}
      />

      {/* What this document is about: who, how much, which way, and whether
          it is booked. The figure is the largest thing on the page. */}
      <section className="keep mt-[var(--s-6)] flex items-start justify-between gap-[var(--s-7)]">
        <div className="min-w-0">
          <p className="doc-label">{credit ? tr.transactions.detail.payer : doc.payee}</p>
          <p className="doc-name mt-[var(--s-1)]">{text.name || text.bookingText || '—'}</p>
          {subline.length > 0 && (
            <Facts className="doc-soft mt-[var(--s-1)]" items={subline} />
          )}
          {text.bankName && <p className="doc-small doc-soft mt-[var(--s-1)]">{doc.bankNameLine(text.bankName)}</p>}
        </div>

        <div className="doc-panel shrink-0 text-right">
          <p className={`doc-display doc-fig ${credit ? 'doc-credit' : ''}`}>{fmtMovement(tx.amount)} {currency}</p>
          <p className="doc-soft doc-strong mt-[var(--s-2)]">
            {credit ? tr.common.booking.credit : tr.common.booking.debit} · {tr.transactions.state[state]}
          </p>
        </div>
      </section>

      {/* Whether the money has moved is the first thing a reader of a receipt
          needs to know, so an unbooked state is said in a sentence, not only
          in a word. */}
      {state === 'pending' && (
        <p className="keep mt-[var(--s-5)]">
          <span className="doc-strong">{doc.pendingLead} </span>
          <span className="doc-soft">{doc.pendingBody}</span>
        </p>
      )}
      {state === 'ahead' && (
        <p className="keep mt-[var(--s-5)]">
          <span className="doc-strong">{doc.aheadLead} </span>
          <span className="doc-soft">
            {rich(doc.aheadBody(<span className="doc-fig">{fmtDate(tx.entryDate)}</span>))}
          </span>
        </p>
      )}

      {/* Both sides of the payment against one rail: the labels are written
          once and the two accounts line up column against column. */}
      <Block title={tr.common.account.accounts}>
        <div className="doc-parties">
          <span />
          <span className="doc-label doc-strong">{credit ? doc.recipientAccount : doc.debitedAccount}</span>
          <span className="doc-label doc-strong">{credit ? doc.payerAccount : doc.recipientAccount}</span>

          <span className="doc-label">{doc.owner}</span>
          <span>{bankLine(account.holder) || '—'}</span>
          <span>{bankLine(tx.remoteName) || '—'}</span>

          <span className="doc-label">IBAN</span>
          <span className="doc-mono doc-iban">{fmtIban(account.iban) || bankNumberOf(account.accountNumber)}</span>
          <span className="doc-mono doc-iban">{fmtIban(tx.remoteIban) || '—'}</span>

          <span className="doc-label">BIC</span>
          <span className="doc-mono">{account.bic || bank?.bic || '—'}</span>
          <span className="doc-mono">{txBic(tx) || '—'}</span>

          {showCountry && (
            <>
              <span className="doc-label">{tr.transactions.detail.country}</span>
              <span>{own?.name || '—'}</span>
              <span>{remote?.name || '—'}</span>
            </>
          )}
        </div>
      </Block>

      {(text.purposeLines.length > 0 || showExtra) && (
        <Block title={tr.common.booking.purpose}>
          {/* One line per line the bank sent, rather than a single wrapped
              paragraph — the seams carry meaning (an order number, a contract,
              a period) and are what a reader is looking for. */}
          {text.purposeLines.map((line, i) => (
            <p key={i}>{line}</p>
          ))}
          {showExtra && <p className="doc-small doc-soft mt-[var(--s-2)]">{extra}</p>}
        </Block>
      )}

      <PairBlock
        title={doc.booking}
        rows={[
          {
            label: tr.transactions.entryDate,
            value: state === 'pending'
              ? tr.transactions.state.ahead
              : entryDay
                ? <><span className="doc-fig">{fmtDate(tx.entryDate)}</span>{state === 'ahead' && <span className="doc-soft"> · {tr.transactions.state.ahead}</span>}</>
                : '',
          },
          {
            label: tr.transactions.valueDate,
            value: valueDay
              ? <><span className="doc-fig">{fmtDate(tx.valueDate)}</span>{state === 'pending' && <span className="doc-soft"> · {doc.provisional}</span>}</>
              : '',
          },
          { label: doc.bookingType, value: text.bookingText },
          { label: tr.transactions.refs.code, value: String(tx.transactionCode ?? '').trim(), cast: 'mono' },
          // A Vormerkposten is on no Kontoauszug yet: a statement number or
          // Primanota beside "Vorgemerkt, noch nicht gebucht" would contradict
          // the sheet's own state line, so a pending booking prints neither.
          { label: tr.transactions.refs.primanota, value: state === 'pending' ? '' : String(tx.primeNotesNr ?? '').trim(), cast: 'mono' },
          { label: tr.transactions.refs.statementNo, value: state === 'pending' ? '' : String(tx.statementNumber ?? '').trim(), cast: 'mono' },
        ]}
      />

      <PairBlock
        title={tr.transactions.refs.title}
        rows={bookingReferences(tx, text.parsed).map((r: DocRef) => ({
          label: r.label,
          value: r.value,
          cast: r.iban ? 'iban' : r.key === 'field' && !/\d/.test(r.value) ? 'text' : 'ref',
        }))}
      />

      <EndMarker label={doc.receiptEnd} />
      <SheetFooter
        stamp={stamp}
        notes={state === 'booked' && entryDay && valueDay && entryDay !== valueDay ? [doc.valueNote] : []}
      />
    </article>
  );
}

// ---------------------------------------------------------------------------
// Mitteilung (a message the bank sent at login)
// ---------------------------------------------------------------------------

/**
 * A notice the user may have to keep or show — new Sonderbedingungen, a
 * changed fee — after the logout that takes it off the screen. The bank is
 * still the letterhead's institution and the footer still says it did not
 * issue the sheet; between them its subject and its text, word for word and
 * line for line. Only the sheet's own words follow the interface language.
 */
function MessageSheet({ job, stamp }: { job: MessageJob; stamp: DocStamp }) {
  const tr = useT();
  const doc = tr.transactions.doc;
  const { bank, message } = job;
  const received = new Date(message.receivedAt);
  const known = !Number.isNaN(received.getTime());
  const lines = messageLines(message.subject, message.text);

  return (
    <article>
      <PageMarks left={[doc.message, known ? fmtDate(received) : ''].filter(Boolean).join(' · ')} right={stamp.docId} />
      <Letterhead
        bank={bank}
        title={doc.message}
        info={[
          ...(known ? [[doc.received, fmtTimestamp(received), 'fig'] as [string, string, Cast]] : []),
          [doc.createdLabel, fmtTimestamp(stamp.created), 'fig'],
          [doc.document, stamp.docId, 'mono'],
        ]}
      />

      {/* What the message is about, in the bank's words — the sheet's largest line. */}
      <section className="keep mt-[var(--s-6)]">
        <p className="doc-label">{doc.subject}</p>
        <p className="doc-name mt-[var(--s-1)] [overflow-wrap:anywhere]">{message.subject}</p>
      </section>

      {/* Not a `keep` block: a notice longer than the rest of the page runs on
          over the fold instead of leaving it blank. The heading stays with its
          first lines, and each line the bank wrote is a block of its own, so a
          fold never leaves one of its wrapped lines alone (widows, orphans). */}
      {lines.length > 0 && (
        <section className="doc-block">
          <h2 className="doc-section keep-next">{doc.messageText}</h2>
          <div className="doc-message">
            {lines.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
          </div>
        </section>
      )}

      <EndMarker label={doc.messageEnd} />
      <SheetFooter stamp={stamp} notes={[]} made={doc.generatedFromMessage} />
    </article>
  );
}

// ---------------------------------------------------------------------------
// Kündigungsschreiben
// ---------------------------------------------------------------------------

/** A line of the letter: a gap to fill in as a dotted line with what goes there. */
function LetterText({ line }: { line: LetterLine }) {
  return (
    <>
      {line.map((piece, i) => (typeof piece === 'string'
        ? <Fragment key={i}>{piece}</Fragment>
        : <span key={i} className="doc-fill">{piece.fill}</span>))}
    </>
  );
}

/**
 * The user's own letter to a provider (lib/cancel-letter.ts), laid out as a
 * German business letter: the sender, the recipient where a window envelope
 * shows it, the date on the right, the subject, the text, room to sign. It is
 * the user's, not Girovo's: no letterhead, no reference, no seal, no page marks.
 */
function LetterSheet({ job }: { job: LetterJob }) {
  const { letter } = job;
  return (
    <article className="doc-letter">
      <section className="keep">
        {letter.sender.map((line, i) => <p key={i}><LetterText line={line} /></p>)}
      </section>
      <section className="doc-letter-to keep">
        {letter.recipient.map((line, i) => <p key={i}><LetterText line={line} /></p>)}
      </section>
      <p className="doc-letter-date"><LetterText line={letter.date} /></p>
      <section className="doc-letter-subject keep">
        <p className="doc-strong">{letter.subject}</p>
        <p><LetterText line={letter.reference} /></p>
      </section>
      <p className="doc-letter-p">{letter.salutation}</p>
      {letter.paragraphs.map((p, i) => <p key={i} className="doc-letter-p">{p}</p>)}
      <section className="doc-letter-sign keep">
        <p>{letter.closing}</p>
        <p className="doc-letter-line"><LetterText line={letter.signer} /></p>
      </section>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Jahresübersicht (Steuer)
// ---------------------------------------------------------------------------

/**
 * One year's bookings in the categories the user picked, for whoever does the
 * tax return. It may span several banks, so the head names the account
 * holder rather than one institution; each account says which days of the
 * year it contributes, and a sum over fewer than all of them says it is a
 * minimum. The user's own notes stay off the paper, as on the Beleg.
 */
/**
 * A module's sheet (girovo.print): the module's rows and words in Girovo's
 * form. Head, seal and foot are Girovo's, and so is what it says of the
 * accounts; every text of the module's is printed as text.
 */
function ModuleSheet({ job, stamp }: { job: SheetJob; stamp: DocStamp }) {
  const tr = useT();
  const doc = tr.transactions.doc;
  const words = tr.tax.doc;
  const made = tr.settings.modulesPage.sheet.madeBy;
  const { sheet } = job;
  const span = `${fmtDate(sheet.from)} – ${fmtDate(sheet.to)}`;

  return (
    <article>
      <PageMarks left={[sheet.title, ...sheet.facts.map((f) => f.value), job.holder].filter(Boolean).join(' · ')} right={stamp.docId} />
      <header className="doc-head keep">
        <div className="min-w-0">
          <p className="doc-lead">{bankLine(job.holder) || '—'}</p>
          <p className="doc-small doc-soft mt-[var(--s-1)]">{words.holder}</p>
        </div>
        <div className="shrink-0">
          <h1 className="doc-title">{sheet.title}</h1>
          <div className="doc-info doc-small">
            {sheet.facts.map((f, i) => (
              <Fragment key={i}>
                <span className="doc-soft">{f.label}</span>
                <span className="doc-fig">{f.value}</span>
              </Fragment>
            ))}
            <span className="doc-soft">{doc.period}</span>
            <span className="doc-fig">{span}</span>
            <span className="doc-soft">{doc.createdLabel}</span>
            <span className="doc-fig">{fmtTimestamp(stamp.created)}</span>
            <span className="doc-soft">{doc.document}</span>
            <span className="doc-mono">{stamp.docId}</span>
          </div>
        </div>
      </header>

      {sheet.lead && <p className="doc-lead mt-[var(--s-5)]">{sheet.lead}</p>}

      <PairBlock
        title={words.accounts}
        rows={job.accounts.map((a) => ({
          label: a.label,
          value: (
            <>
              {a.iban ? <span className="doc-mono doc-iban">{fmtIban(a.iban)}</span> : <span className="doc-mono">{bankNumberOf(a.accountNumber)}</span>}
              {a.bank && <span className="doc-soft">{` · ${a.bank}`}</span>}
              {a.note && <span className="doc-small doc-soft block">{a.note}</span>}
            </>
          ),
        }))}
      />

      {sheet.overview && (
        <section className="doc-block doc-block-table">
          <h2 className="doc-section keep-next">{sheet.overview.heading}</h2>
          <table className="doc-table">
            <thead>
              <tr>
                <th scope="col" className="doc-col-text">{sheet.overview.label}</th>
                <th scope="col" className="doc-col-date">{sheet.overview.count}</th>
                <th scope="col" className="doc-col-amount">{doc.amountIn('EUR')}</th>
              </tr>
            </thead>
            <tbody>
              {sheet.overview.rows.length === 0 && (
                <tr>
                  <td colSpan={3} className="doc-quiet py-[var(--s-7)] text-center">{doc.empty}</td>
                </tr>
              )}
              {sheet.overview.rows.map((r, i) => (
                <tr key={i}>
                  <td className="doc-col-text doc-strong">{r.label}</td>
                  <td className="doc-col-date doc-fig">{r.count}</td>
                  <td className={`doc-col-amount doc-fig doc-strong ${r.amount > 0 ? 'doc-credit' : ''}`}>{fmtMovement(r.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {sheet.groups.map((g, n) => (
        <section key={n} className="doc-block doc-block-table">
          <h2 className="doc-section keep-next">{g.heading}</h2>
          <table className="doc-table">
            <thead>
              <tr>
                <th scope="col" className="doc-col-date">{tr.transactions.entryDate}</th>
                <th scope="col" className="doc-col-text">{doc.details}</th>
                <th scope="col" className="doc-col-amount">{doc.amountIn('EUR')}</th>
              </tr>
            </thead>
            <tbody>
              {g.rows.map((r, i) => {
                const iban = fmtIban(r.iban);
                return (
                  <tr key={i}>
                    <td className="doc-col-date doc-fig">{r.day ? fmtDate(r.day) : ''}</td>
                    <td className="doc-col-text">
                      <p><span className="doc-strong">{r.name || tr.transactions.fallbackName}</span></p>
                      {r.purpose && <p className="doc-soft">{r.purpose}</p>}
                      {iban && <p className="doc-small doc-quiet"><span className="doc-mono doc-iban">{iban}</span></p>}
                    </td>
                    <td className={`doc-col-amount doc-fig doc-strong ${r.amount > 0 ? 'doc-credit' : ''}`}>
                      {fmtMovement(r.amount)}
                      {r.note && <span className="doc-small doc-soft block font-normal">{r.note}</span>}
                    </td>
                  </tr>
                );
              })}
              <tr className="doc-row-balance">
                <td colSpan={2} className="doc-col-text">{g.totalLabel}</td>
                <td className="doc-col-amount doc-fig">{fmtMovement(g.total)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      ))}

      {sheet.end && <EndMarker label={sheet.end} />}
      {/* Whose rows these are: Girovo printed them and did not check them against the banks. */}
      <SheetFooter stamp={stamp} notes={sheet.notes} made={(generator) => made([job.module.name, job.module.version].filter(Boolean).join(' '), generator)} />
    </article>
  );
}

function TaxYearSheet({ job, stamp }: { job: TaxYearJob; stamp: DocStamp }) {
  const tr = useT();
  const doc = tr.transactions.doc;
  const words = tr.tax.doc;
  const { summary } = job;
  const span = `${fmtDate(summary.from)} – ${fmtDate(summary.to)}`;
  const lines = summary.groups.reduce((n, g) => n + g.lines.length, 0);
  const shares = summary.groups.some((g) => g.lines.some((l) => l.share));
  const coverageOf = new Map(summary.accounts.map((a) => [a.accountNumber, a]));
  const coverText = (c: { coverage: YearCoverage; from?: string; to?: string } | undefined) =>
    !c ? '' : c.coverage === 'partial' ? words.coverage.partial(fmtDate(c.from!), fmtDate(c.to!)) : words.coverage[c.coverage];
  const notes = [!summary.complete ? words.incomplete : '', shares ? words.splitNote : '', words.basis].filter(Boolean);

  return (
    <article>
      <PageMarks left={[words.title, String(summary.year), job.holder].filter(Boolean).join(' · ')} right={stamp.docId} />
      <header className="doc-head keep">
        <div className="min-w-0">
          <p className="doc-lead">{bankLine(job.holder) || '—'}</p>
          <p className="doc-small doc-soft mt-[var(--s-1)]">{words.holder}</p>
        </div>
        <div className="shrink-0">
          <h1 className="doc-title">{words.title}</h1>
          <div className="doc-info doc-small">
            <span className="doc-soft">{words.year}</span>
            <span className="doc-fig">{summary.year}</span>
            <span className="doc-soft">{doc.period}</span>
            <span className="doc-fig">{span}</span>
            <span className="doc-soft">{doc.createdLabel}</span>
            <span className="doc-fig">{fmtTimestamp(stamp.created)}</span>
            <span className="doc-soft">{doc.document}</span>
            <span className="doc-mono">{stamp.docId}</span>
          </div>
        </div>
      </header>

      <p className="doc-lead mt-[var(--s-5)]">{words.subtitle(summary.year)}</p>

      {/* Which accounts it is made of, and which of their days. */}
      <PairBlock
        title={words.accounts}
        rows={job.accounts.map((a) => ({
          label: a.label,
          value: (
            <>
              {a.iban ? <span className="doc-mono doc-iban">{fmtIban(a.iban)}</span> : <span className="doc-mono">{bankNumberOf(a.accountNumber)}</span>}
              {a.bank && <span className="doc-soft">{` · ${a.bank}`}</span>}
              <span className="doc-small doc-soft block">{`${words.loaded}: ${coverText(coverageOf.get(a.accountNumber))}`}</span>
            </>
          ),
        }))}
      />

      {/* The sums first: what a reader carries into the return. */}
      <section className="doc-block doc-block-table">
        <h2 className="doc-section keep-next">{words.overview}</h2>
        <table className="doc-table">
          <thead>
            <tr>
              <th scope="col" className="doc-col-text">{words.category}</th>
              <th scope="col" className="doc-col-date">{words.bookings}</th>
              <th scope="col" className="doc-col-amount">{doc.amountIn('EUR')}</th>
            </tr>
          </thead>
          <tbody>
            {summary.groups.length === 0 && (
              <tr>
                <td colSpan={3} className="doc-quiet py-[var(--s-7)] text-center">{doc.empty}</td>
              </tr>
            )}
            {summary.groups.map((g) => (
              <tr key={g.id}>
                <td className="doc-col-text doc-strong">{categoryLabel(g.id)}</td>
                <td className="doc-col-date doc-fig">{g.lines.length}</td>
                <td className={`doc-col-amount doc-fig doc-strong ${g.total > 0 ? 'doc-credit' : ''}`}>{fmtMovement(g.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {summary.groups.map((g) => (
        <section key={g.id} className="doc-block doc-block-table">
          <h2 className="doc-section keep-next">{categoryLabel(g.id)}</h2>
          <table className="doc-table">
            <thead>
              <tr>
                <th scope="col" className="doc-col-date">{tr.transactions.entryDate}</th>
                <th scope="col" className="doc-col-text">{doc.details}</th>
                <th scope="col" className="doc-col-amount">{doc.amountIn('EUR')}</th>
              </tr>
            </thead>
            <tbody>
              {g.lines.map((l, i) => {
                const text = taxLineText(l.tx);
                const iban = fmtIban(l.tx.remoteIban);
                return (
                  <tr key={i}>
                    <td className="doc-col-date doc-fig">{fmtDate(l.tx.entryDate || l.tx.valueDate)}</td>
                    <td className="doc-col-text">
                      <p><span className="doc-strong">{text.name || tr.transactions.fallbackName}</span></p>
                      {text.purpose && <p className="doc-soft">{text.purpose}</p>}
                      {iban && <p className="doc-small doc-quiet"><span className="doc-mono doc-iban">{iban}</span></p>}
                    </td>
                    <td className={`doc-col-amount doc-fig doc-strong ${l.amount > 0 ? 'doc-credit' : ''}`}>
                      {fmtMovement(l.amount)}
                      {l.share && <span className="doc-small doc-soft block font-normal">{words.share(fmtMovement(l.tx.amount))}</span>}
                    </td>
                  </tr>
                );
              })}
              <tr className="doc-row-balance">
                <td colSpan={2} className="doc-col-text">{words.total}</td>
                <td className="doc-col-amount doc-fig">{fmtMovement(g.total)}</td>
              </tr>
            </tbody>
          </table>
        </section>
      ))}

      <EndMarker label={words.end(lines)} />
      <SheetFooter stamp={stamp} notes={notes} made={words.generatedBy} />
    </article>
  );
}
