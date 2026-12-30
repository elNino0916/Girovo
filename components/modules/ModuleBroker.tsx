'use client';

// What Girovo answers a module that asks (lib/contracts/host.ts).
//
// Mounted once beside the app (app/page.tsx). It holds the session's data
// and is the one place a module's ask is answered: its bookings and
// accounts, the names of its receipts, a file or a sheet of the module's own
// to save or print, and a load at the bank, which Girovo asks the user about
// in a dialog of its own before it does anything.
//
// The kernel has already checked that the module's manifest names the
// contract and the data it carries (lib/kernel/host.ts). Here every ask is
// read as someone else's words (lib/module-data.ts) and answered only while
// the user is signed in. When the profile is signed out every module's
// worker ends, and with it what the module had read.
//
// What puts something of Girovo's in front of the user (a save dialog, a
// print, the question before a bank load) takes a press of the user's on the
// module's page: one press, one such thing, and one at a time. A module
// cannot open them by itself, in a loop, or after its page has closed.

import { useEffect, useRef, useState } from 'react';
import { saveFile, textBlob } from '@/lib/download';
import { HOST_BANK, HOST_BOOKINGS, HOST_FILES, HOST_PAGE, HOST_PRINT, HOST_RECEIPTS } from '@/lib/contracts/host';
import { fmtDate } from '@/lib/format';
import { useLocale, useT } from '@/lib/i18n/react';
import { setHostAnswers, stopModules, type HostAnswers } from '@/lib/kernel/modules';
import { pageOf, takePress, whenPageCloses } from '@/lib/kernel/pages';
import {
  AskRefused, BookingNames, hostAccounts, hostBookings, hostCategories, hostReceipts, line, readBookingsAsk, readLoadAsk, readNamesAsk,
  readSaveAsk, readSheetAsk, readZipAsk, receiptEntryName,
} from '@/lib/module-data';
import { uniqueNames, zipStore } from '@/lib/zip';
import { useFints } from '../FintsProvider';
import { categoryGlyph } from '../icons';
import { useModules } from '../settings/modules-store';
import { Button, Dialog } from '../ui';

type Question = { module: string; account: string; from: string; to: string; at: number; answer: (go: boolean) => void };

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What one ZIP holds, every entry counted as often as it stands in it: under what the shell writes as one file (src-tauri/src/save.rs). */
const MAX_ZIP_BYTES = 100 * 1024 * 1024;
/** A module's toasts: this many in this time, the rest are left out. */
const TOASTS = 3;
const TOASTS_MS = 10_000;
/** How long the question before a bank load takes no "Laden": a press meant for the page under it is none for the dialog. */
const SETTLE_MS = 500;

export function ModuleBroker() {
  const fints = useFints();
  const t = useT();
  const { locale } = useLocale();
  const { status } = useModules();
  const now = useRef({ fints, status, locale, t });
  now.current = { fints, status, locale, t };
  const names = useRef<BookingNames | null>(null);
  const [asked, setAsked] = useState<{ question: Question; open: boolean } | null>(null);
  const standing = useRef<Question | null>(null);
  /** Something of Girovo's is in front of the user for a module: the next one waits its turn by being refused. */
  const showing = useRef(false);
  const toasts = useRef(new Map<string, number[]>());

  const close = (go: boolean) => {
    const question = standing.current;
    if (!question) return;
    // A "Laden" in the dialog's first moment was a press on what stood there before.
    if (go && Date.now() - question.at < SETTLE_MS) return;
    standing.current = null;
    question.answer(go);
    // The dialog keeps what it says while it leaves.
    setAsked((was) => (was ? { ...was, open: false } : was));
  };
  const closeNow = useRef(close);
  closeNow.current = close;

  const signedIn = fints.view === 'dashboard';
  useEffect(() => {
    // A new session gives out new names; what a module kept from the one before means nothing.
    names.current = new BookingNames();
    if (signedIn) return;
    // Nothing a module read for one profile is there for the next.
    stopModules();
    closeNow.current(false);
  }, [signedIn]);

  useEffect(() => {
    const answers: HostAnswers = async (module, contract, method, input) => {
      const { fints: f, status: modules } = now.current;
      const unknown = () => new AskRefused(`${contract}.unknown-method`, `${contract} has no ${method}`);
      const known = modules?.modules.find((m) => m.id === module.id);
      const title = line(known?.name[now.current.locale] || known?.name.de || module.id, 60);
      const later = (code: string, message: string) => Object.assign(new AskRefused(code, message), { retry: 'later' as const });
      /** Runs what shows something of Girovo's for the module: on a press of the user's on its page, one at a time. */
      const shown = async <T,>(run: () => Promise<T>): Promise<T> => {
        if (!pageOf(module.id)) throw new AskRefused('girovo.page.not-open', 'the page is not open');
        // The press is spent either way: one that met something else showing does not open a thing later.
        const pressed = takePress(module.id);
        if (showing.current || now.current.fints.printJob) throw later('girovo.busy', 'something else is in front of the user');
        if (!pressed) throw later('girovo.no-press', 'this takes a press of the user on the page, and each press stands for one such thing');
        showing.current = true;
        try {
          return await run();
        } finally {
          showing.current = false;
        }
      };

      // Its page: a module with none open has nothing to draw on.
      if (contract === HOST_PAGE) {
        const page = pageOf(module.id);
        if (!page) throw new AskRefused('girovo.page.not-open', 'the page is not open');
        if (method === 'draw') {
          if (!(await page.draw(input))) throw new AskRefused('girovo.page.too-large', 'the drawing is larger than a page may be');
        } else if (method === 'close') page.close();
        else if (method === 'toast') {
          const text = plain(input) ? line(input.text, 160).replace(/\s+/g, ' ') : '';
          const tone = plain(input) && (input.tone === 'success' || input.tone === 'error') ? input.tone : 'info';
          const recent = (toasts.current.get(module.id) ?? []).filter((at) => Date.now() - at < TOASTS_MS);
          // Said under the module's name: it is the module's word, among Girovo's own.
          if (text && recent.length < TOASTS) {
            recent.push(Date.now());
            f.toast(`${title}: ${text}`, tone);
          }
          toasts.current.set(module.id, recent);
        } else throw unknown();
        return null;
      }

      if (f.view !== 'dashboard') throw new AskRefused('girovo.signed-out', 'nobody is signed in');
      const booked = names.current ?? (names.current = new BookingNames());
      const spans = f.statementInfo as Record<string, { from?: string | null; to?: string | null } | undefined>;

      if (contract === HOST_BOOKINGS) {
        if (method === 'accounts') return { accounts: hostAccounts(f.accounts, spans, f.accountLabel) };
        if (method === 'categories') return { categories: hostCategories(categoryGlyph) };
        if (method === 'bookings') {
          return { bookings: hostBookings(readBookingsAsk(input), { accounts: f.accounts, txByAccount: f.txByAccount, categoryOf: f.categoryOf, noteOf: f.noteOf, names: booked }) };
        }
        throw unknown();
      }

      if (contract === HOST_RECEIPTS) {
        if (method === 'names') {
          return { receipts: hostReceipts(readNamesAsk(input), { txByAccount: f.txByAccount, receiptsOf: f.receiptsOf, names: booked }) };
        }
        if (method === 'zip') {
          const ask = readZipAsk(input);
          const kept = new Map(f.docs.filter((d) => d.kind === 'receipt').map((d) => [d.id, d]));
          const docs = ask.receipts.map((r) => kept.get(r.id));
          if (docs.some((d) => !d)) throw new AskRefused('girovo.receipts.unknown', 'a receipt named is not kept');
          const session = names.current;
          const page = pageOf(module.id);
          // The texts as the bytes they are in the ZIP: counted as such, and written as such below.
          const texts = ask.texts.map((text) => ({ name: text.name, data: new TextEncoder().encode(text.text) }));
          return shown(async () => {
            // One after the other and each file once, however often it is named. What the ZIP will hold is counted
            // entry by entry: a file named many times is that many times in it.
            const read = new Map<string, Uint8Array>();
            let bytes = texts.reduce((sum, text) => sum + text.data.length, 0);
            if (bytes > MAX_ZIP_BYTES) throw new AskRefused('girovo.receipts.too-large', 'the texts are too large for one zip');
            try {
              for (const doc of docs) {
                let data = read.get(doc!.id);
                if (!data) {
                  data = new Uint8Array(await (await f.readDoc(doc!)).arrayBuffer());
                  read.set(doc!.id, data);
                }
                bytes += data.length;
                if (bytes > MAX_ZIP_BYTES) throw new AskRefused('girovo.receipts.too-large', 'the receipts are too large for one zip');
              }
            } catch (err) {
              if (err instanceof AskRefused) throw err;
              throw later('girovo.receipts.unreadable', 'a receipt could not be read');
            }
            // The reading took a while: it is saved for the session that asked, with its page still open, or not at all.
            if (now.current.fints.view !== 'dashboard' || names.current !== session) throw new AskRefused('girovo.signed-out', 'nobody is signed in');
            // And for the page that asked: one that was closed and opened again did not ask for this.
            if (pageOf(module.id) !== page) throw new AskRefused('girovo.page.not-open', 'the page is not open');
            const all = [
              ...texts,
              // Named by the module, of the kind Girovo keeps.
              ...docs.map((doc, i) => ({ name: receiptEntryName(ask.receipts[i].name, doc!.name), data: read.get(doc!.id)! })),
            ];
            const unique = uniqueNames(all.map((file) => file.name));
            const zip = zipStore(all.map((file, i) => ({ name: unique[i], data: file.data })));
            const outcome = await saveFile(ask.name, new Blob([zip as BlobPart], { type: 'application/zip' }));
            return { saved: outcome !== 'canceled' };
          });
        }
        throw unknown();
      }

      if (contract === HOST_FILES) {
        if (method !== 'save') throw unknown();
        const ask = readSaveAsk(input);
        return shown(async () => {
          const outcome = await saveFile(ask.name, textBlob(ask.text, `${ask.type};charset=utf-8`));
          return { saved: outcome !== 'canceled' };
        });
      }

      if (contract === HOST_PRINT) {
        if (method !== 'sheet') throw unknown();
        const sheet = readSheetAsk(input);
        return shown(async () => {
          now.current.fints.printSheet(sheet, { name: title, version: module.version });
          return { started: true };
        });
      }

      if (contract === HOST_BANK) {
        if (method !== 'load') throw unknown();
        const ask = readLoadAsk(input);
        const account = f.accounts.find((a) => a.accountNumber === ask.account);
        // An account with Umsätze, as the module is told of them (lib/module-data.ts hostAccounts).
        if (!account || account.canStatements === false || account.accountType === 'SecuritiesAccount') throw new AskRefused('girovo.bank.unknown-account', 'no such account');
        // One question at a time, from a module whose page is open in front of the user, on the user's press there.
        if (standing.current || f.busy) {
          // The press that met this is spent, as with everything else that takes one.
          takePress(module.id);
          if (f.busy && pageOf(module.id)) f.toast(now.current.t.provider.busy, 'info');
          return { started: false };
        }
        return shown(async () => {
          let quit = () => {};
          const go = await new Promise<boolean>((answer) => {
            const question: Question = { module: title, account: f.accountLabel(account), from: ask.from, to: ask.to, at: Date.now(), answer };
            standing.current = question;
            setAsked({ question, open: true });
            // The question belongs to the page: it goes when the page does.
            quit = whenPageCloses(module.id, () => standing.current === question && closeNow.current(false));
          });
          quit();
          if (!go) return { started: false };
          // As it is now: the answer may have taken a while.
          const live = now.current.fints;
          const still = live.accounts.find((a) => a.accountNumber === ask.account);
          if (live.view !== 'dashboard' || !still || live.busy) {
            if (live.view === 'dashboard' && live.busy) live.toast(now.current.t.provider.busy, 'info');
            return { started: false };
          }
          live.loadRange(still, { from: ask.from, to: ask.to });
          return { started: true };
        });
      }

      throw unknown();
    };
    setHostAnswers(answers);
    return () => setHostAnswers(null);
    // Reads the newest of everything through `now`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const words = t.settings.modulesPage.load;
  const question = asked?.question;
  return (
    <Dialog
      open={!!asked?.open}
      onClose={() => close(false)}
      title={question ? words.title(question.module) : ''}
      description={question ? words.text(question.account, fmtDate(question.from), fmtDate(question.to)) : undefined}
      actions={(
        <>
          <Button variant="tertiary" onClick={() => close(false)}>{t.common.cancel}</Button>
          <Button variant="primary" onClick={() => close(true)}>{words.go}</Button>
        </>
      )}
    />
  );
}
