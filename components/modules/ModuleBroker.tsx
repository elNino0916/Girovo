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
// cannot open them by itself, in a loop, or after its page has closed. The
// same press stands behind whatever changes the user's data or leaves the
// page: a budget saved, a contract hidden, a jump to the Umsätze.
//
// A module that draws a screen of Girovo's (the Prognose, the budgets, the
// contracts) is handed what Girovo's own engines worked out, as plain data
// (lib/module-screens.ts). The engines and what they keep stay here.

import { useEffect, useRef, useState } from 'react';
import { isCardAccount } from '@/lib/balances';
import { cancelLetter, letterFileName, letterMailto } from '@/lib/cancel-letter';
import { copyText } from '@/lib/clipboard';
import { saveFile, textBlob } from '@/lib/download';
import {
  HOST_BANK, HOST_BOOKINGS, HOST_BUDGETS, HOST_CONTRACTS, HOST_FILES, HOST_FORECAST, HOST_PAGE, HOST_PRINT, HOST_RECEIPTS, HOST_STORAGE,
} from '@/lib/contracts/host';
import { dayKey, displayName, fmtDate, fmtIban, presetRange } from '@/lib/format';
import { useLocale, useT } from '@/lib/i18n/react';
import { setHostAnswers, stopModules, type HostAnswers } from '@/lib/kernel/modules';
import { layerOf, pageOf, pressedPage, takePress, whenPageCloses } from '@/lib/kernel/pages';
import { MANUAL_CADENCES } from '@/lib/manual-contracts';
import {
  candidateNamed, contractNamed, hostCandidates, hostContractList, hostForecast, readAdd, readBudgetsSet, readCandidatesAsk, readCategoryAsk,
  readLayerAsk, readLetterAsk, readLetterWay, readMonthAsk, readRemind, readRename, readStorageKey, readStorageValue,
} from '@/lib/module-screens';
import { moduleEntries, withModuleValue, type ModuleData } from '@/lib/module-store';
import { forecastAllowed } from '@/lib/plus';
import { cadenceLabel, manualId, manualPreview, seriesTitle, type RecurringSeries } from '@/lib/recurring';
import {
  AskRefused, BookingNames, hostAccounts, hostBookings, hostCategories, hostReceipts, line, readBookingsAsk, readLoadAsk, readNamesAsk,
  readSaveAsk, readSheetAsk, readZipAsk, receiptEntryName,
} from '@/lib/module-data';
import { uniqueNames, zipStore } from '@/lib/zip';
import { useFints } from '../FintsProvider';
import { categoryGlyph } from '../icons';
import { useInContract } from '../insights/AddContract';
import { openMail } from '../insights/CancelLetter';
import { unseenPhrase, useDismiss } from '../insights/contract-actions';
import { useMonthEndForecast } from '../insights/Forecast';
import { useRecurringModel } from '../insights/recurring-model';
import { useShowInList } from '../insights/shared';
import { useModules } from '../settings/modules-store';
import { holderName, sessionHolder } from '../shell/session';
import { txText } from '../transactions/model';
import { Button, Dialog } from '../ui';
import { analysisLink } from './analysis-link';
import { ModuleLayer, type LayerState } from './ModuleLayer';

type Question = { module: string; account: string; from: string; to: string; at: number; answer: (go: boolean) => void };

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** What one ZIP holds, every entry counted as often as it stands in it: under what the shell writes as one file (src-tauri/src/save.rs). */
const MAX_ZIP_BYTES = 100 * 1024 * 1024;
/** A module's toasts: this many in this time, the rest are left out. */
const TOASTS = 3;
const TOASTS_MS = 10_000;
/** How long the question before a bank load takes no "Laden": a press meant for the page under it is none for the dialog. */
const SETTLE_MS = 500;
/** What a module writes to its own notes: this many times in this time. */
const STORES = 30;
const STORES_MS = 60_000;
/** How long a layer may take to come up before the ask for it is given up. */
const LAYER_MS = 4000;
/** How long a closed layer takes to leave the screen (components/ui/overlay.tsx), with room to spare. */
const LAYER_LEAVES_MS = 600;

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function ModuleBroker() {
  const fints = useFints();
  const t = useT();
  const { locale } = useLocale();
  const { status } = useModules();
  // Girovo's own engines, read here once for every module that draws their results.
  const model = useRecurringModel();
  const inContract = useInContract();
  // Worked out only while a module in use asks for it.
  const forecasts = (status?.modules ?? []).some((m) => m.state === 'ok' && !m.stopped && !!m.script && !!m.uses?.[HOST_FORECAST]);
  const forecast = useMonthEndForecast(forecasts ? fints.activeAccount : null);
  const showInList = useShowInList();
  const { dismiss, restore } = useDismiss();
  const now = useRef({ fints, status, locale, t, model, inContract, forecast, showInList, dismiss, restore });
  now.current = { fints, status, locale, t, model, inContract, forecast, showInList, dismiss, restore };
  const names = useRef<BookingNames | null>(null);
  const [asked, setAsked] = useState<{ question: Question; open: boolean } | null>(null);
  const standing = useRef<Question | null>(null);
  /** Something of Girovo's is in front of the user for a module: the next one waits its turn by being refused. */
  const showing = useRef(false);
  const toasts = useRef(new Map<string, number[]>());
  const stores = useRef(new Map<string, number[]>());
  /** What the modules keep as it will be once the writes on their way are in: `from` is the vault they were worked out from. */
  const kept = useRef<{ from: object; data: ModuleData | undefined } | null>(null);
  /** The layer a module has open, and what is drawn of it (it stays drawn while it leaves). */
  const [layer, setLayer] = useState<LayerState | null>(null);
  const layerNow = useRef<(LayerState & { quit(): void }) | null>(null);
  const layers = useRef(0);

  /** Closes the layer. `tell`: the user did it, so the module hears of it. */
  const closeLayer = (tell: boolean) => {
    const open = layerNow.current;
    if (!open) return;
    layerNow.current = null;
    open.quit();
    setLayer((was) => (was && was.n === open.n ? { ...was, open: false } : was));
    // Once it has left the screen its frame goes too.
    setTimeout(() => setLayer((was) => (was && was.n === open.n ? null : was)), LAYER_LEAVES_MS);
    if (tell) void open.page.call('changed', { what: 'layer', open: false }).catch(() => {});
  };
  const closeLayerNow = useRef(closeLayer);
  closeLayerNow.current = closeLayer;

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
    kept.current = null;
    if (signedIn) return;
    // Nothing a module read for one profile is there for the next.
    stopModules();
    closeNow.current(false);
    closeLayerNow.current(false);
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
      /** Runs what changes the user's data or leaves the page: on a press of the user's on the module's page. */
      const pressed = <T,>(run: () => T): T => {
        if (!pageOf(module.id)) throw new AskRefused('girovo.page.not-open', 'the page is not open');
        if (!takePress(module.id)) throw later('girovo.no-press', 'this takes a press of the user on the page, and each press stands for one such thing');
        return run();
      };

      // Its page: a module with none open has nothing to draw on.
      if (contract === HOST_PAGE) {
        if (!pageOf(module.id)) throw new AskRefused('girovo.page.not-open', 'the page is not open');
        const own = layerNow.current?.module === module.id ? layerNow.current : null;
        const surface = plain(input) ? input.surface : undefined;
        if (method === 'draw') {
          // Into its layer, or into its place: the one it names, else the one put up last.
          // A layer that is on its way up has no frame yet, and the frame of the one before is not it.
          const frame = own ? layerOf(module.id) : null;
          const target = surface === 'layer' ? (frame && frame.n === own?.n ? frame : null) : pageOf(module.id, typeof surface === 'string' ? surface : undefined);
          if (!target) throw new AskRefused('girovo.page.not-open', surface === 'layer' ? 'the layer is not open' : 'the page is not open');
          if (!(await target.draw(input))) throw new AskRefused('girovo.page.too-large', 'the drawing is larger than a page may be');
          if (surface === 'layer' && own) {
            // With something typed in it, a press beside the layer does not close it.
            const keep = plain(input) && input.keep === true;
            setLayer((was) => (was && was.n === own.n && was.keep !== keep ? { ...was, keep } : was));
          }
        } else if (method === 'close') {
          if (surface === 'layer') {
            if (own) closeLayerNow.current(false);
          } else pageOf(module.id)?.close();
        } else if (method === 'layer') {
          const ask = readLayerAsk(input);
          // Its layer is open: this changes what stands in its title row.
          if (own) {
            setLayer((was) => (was && was.n === own.n ? { ...was, ...ask } : was));
            return { open: true };
          }
          return shown(async () => {
            // One layer at a time, over the place the user pressed on.
            if (layerNow.current) throw later('girovo.busy', 'something else is in front of the user');
            const page = pressedPage(module.id) ?? pageOf(module.id)!;
            let up = () => {};
            const ready = new Promise<boolean>((done) => {
              up = () => done(true);
              setTimeout(() => done(false), LAYER_MS);
            });
            const state = { n: (layers.current += 1), module: module.id, name: title, page, ...ask, keep: false, open: true, ready: () => up(), quit: () => {} };
            layerNow.current = state;
            setLayer(state);
            // The layer belongs to the place: it goes when the place does.
            state.quit = whenPageCloses(module.id, () => layerNow.current === state && closeLayerNow.current(false), page);
            if (!(await ready)) {
              if (layerNow.current === state) closeLayerNow.current(false);
              throw later('girovo.busy', 'the layer did not open');
            }
            return { open: layerNow.current === state };
          });
        } else if (method === 'toast') {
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
      const words = now.current.t;
      const today = dayKey(new Date());

      if (contract === HOST_FORECAST) {
        if (method !== 'monthEnd') throw unknown();
        const account = f.activeAccount;
        // A Depot has no balance to project, a card's statement balance none worth it.
        const none = !account || isCardAccount(account) || account.accountType === 'SecuritiesAccount' || !forecastAllowed(f.plus.state);
        return hostForecast(now.current.forecast, { account: account && f.accounts.length > 1 ? line(f.accountLabel(account), 80) : '', none });
      }

      if (contract === HOST_BUDGETS) {
        // The budgets are measured against what the Analyse shows: while it is not on screen there is nothing to say.
        const analysis = analysisLink();
        if (!analysis) throw later('girovo.budgets.not-shown', 'the Analyse is not on screen');
        if (method === 'status') return analysis.budgets();
        if (method === 'form') return analysis.form();
        if (method === 'set') {
          const budgets = readBudgetsSet(input);
          return pressed(() => {
            f.setBudgets(budgets);
            return { saved: true };
          });
        }
        if (method === 'show') {
          const category = readCategoryAsk(input);
          return pressed(() => {
            analysis.show(category);
            return { shown: true };
          });
        }
        if (method === 'showMonth') {
          const month = readMonthAsk(input);
          return pressed(() => ({ shown: analysis.showMonth(month) }));
        }
        throw unknown();
      }

      if (contract === HOST_CONTRACTS) {
        const found = now.current.model;
        const noName = words.insights.noName;
        const paid = (s: RecurringSeries) => {
          // Income is not cancelled: no reminder and no letter for it.
          if (s.kind === 'income') throw new AskRefused('girovo.contracts.not-paid', 'only for what is paid');
          return s;
        };
        const letterOf = (s: RecurringSeries) => {
          // The letter carries the account holder's name: it is written while a dialog is open that the user opened on the module's page.
          if (layerNow.current?.module !== module.id) throw new AskRefused('girovo.page.not-open', 'the letter is written while the module has its layer open');
          const ask = readLetterAsk(input);
          const own = f.accounts.find((a) => a.accountNumber === found.accountOf(s))?.holder?.trim();
          const name = seriesTitle(s) || noName;
          return {
            name,
            letter: cancelLetter({
              holder: holderName(own || sessionHolder(f.accounts)),
              contract: name,
              today,
              endDay: ask.end || null,
              noticeBy: f.vault?.contractReminders?.[s.id]?.by ?? null,
              creditorId: s.creditorId,
              mandateReference: s.mandateReference,
              directDebit: s.directDebit,
              customerNumber: ask.customerNumber,
            }, now.current.locale),
          };
        };
        if (method === 'list') {
          const applied = f.range?.from && f.range?.to ? { from: f.range.from, to: f.range.to } : null;
          return hostContractList({
            model: found,
            reminders: f.vault?.contractReminders,
            today,
            names: booked,
            accountLabel: f.accountLabel,
            active: f.activeAccount?.accountNumber ?? null,
            categoryOf: f.categoryOf,
            icon: categoryGlyph,
            unseen: found.unseen.length ? unseenPhrase(found.unseen, words) : '',
            noName,
            sessionOnly: f.vaultStatus === 'error' || f.vaultStatus === 'unavailable',
            applied,
            year: presetRange('365d'),
          });
        }
        if (method === 'candidates') {
          return hostCandidates({
            txs: found.txs,
            inContract: now.current.inContract,
            query: readCandidatesAsk(input),
            names: booked,
            search: (tx) => txText(tx).name,
            nameOf: (tx) => displayName(txText(tx).plainName),
            noName,
          });
        }
        if (method === 'preview' || method === 'add') {
          const tx = candidateNamed(input, booked, found.txs);
          const preview = manualPreview(found.txs, tx);
          const bankName = displayName(txText(tx).plainName) || noName;
          if (method === 'preview') {
            if (!preview) return null;
            return {
              name: line(bankName, 70),
              rhythm: preview.cadence ?? 'monthly',
              rhythms: MANUAL_CADENCES.map((id) => ({ id, label: capital(cadenceLabel(id)) })),
              guessed: !!preview.cadence,
              count: preview.count,
              first: preview.firstDate,
            };
          }
          const ask = readAdd(input);
          return pressed(() => {
            if (!preview) return { saved: false };
            f.setManualContract(manualId(preview.key, preview.shop, preview.cents), {
              key: preview.key,
              ...(preview.shop ? { shop: preview.shop } : {}),
              cents: preview.cents,
              cadence: ask.rhythm,
              name: ask.name && ask.name !== bankName ? ask.name : '',
              at: today,
              day: preview.lastDate,
              ...(bankName !== noName ? { label: bankName } : {}),
            });
            f.toast(words.insights.contracts.manual.added(ask.name || bankName), 'info');
            return { saved: true };
          });
        }
        const s = contractNamed(input, booked, found);
        if (method === 'rename') {
          const name = readRename(input);
          return pressed(() => {
            const original = displayName(s.name) || noName;
            f.setContractName(s.id, name && name !== original ? name : null);
            return { saved: true };
          });
        }
        if (method === 'hide') {
          return pressed(() => {
            // With Girovo's own note and its way back (components/insights/contract-actions.ts).
            if (!found.dismissed.includes(s)) now.current.dismiss(s);
            return { saved: true };
          });
        }
        if (method === 'restore') {
          return pressed(() => {
            now.current.restore(s);
            return { saved: true };
          });
        }
        if (method === 'remind') {
          const reminder = readRemind(input, today);
          paid(s);
          return pressed(() => {
            f.setContractReminder(s.id, reminder ? { ...reminder, name: seriesTitle(s) || noName } : null);
            return { saved: true };
          });
        }
        if (method === 'show') {
          return pressed(() => {
            now.current.showInList(s.transactions[0] ?? null, { query: s.iban ? fmtIban(s.iban) : s.name, dir: s.kind === 'income' ? 'in' : 'out' });
            return { shown: true };
          });
        }
        if (method === 'letter') return { text: letterOf(paid(s)).letter.text };
        if (method === 'letterOut') {
          const way = readLetterWay(input);
          const { letter, name } = letterOf(paid(s));
          if (way === 'print') {
            return shown(async () => {
              now.current.fints.printLetter(letter, letterFileName(name, now.current.locale));
              return { done: true };
            });
          }
          if (way === 'copy') return pressed(() => copyText(letter.text).then((done) => ({ done })));
          return pressed(() => {
            // The user's own mail program, the address left to them.
            openMail(letterMailto(letter));
            return { done: true };
          });
        }
        throw unknown();
      }

      if (contract === HOST_STORAGE) {
        const key = readStorageKey(input);
        if (method === 'get') return { value: moduleEntries(f.vault?.moduleData, module.id)[key] ?? null };
        if (method === 'set') {
          const value = readStorageValue(input);
          // Kept with the profile: without one to keep it in, and past what a module may keep, it is not.
          if (!f.vault) return { saved: false };
          // Measured against what the writes before this one leave, also while they are still on their way into the vault.
          const base = kept.current && kept.current.from === f.vault ? kept.current.data : f.vault.moduleData;
          const after = withModuleValue(base, module.id, key, value);
          if (after === null) return { saved: false };
          const recent = (stores.current.get(module.id) ?? []).filter((at) => Date.now() - at < STORES_MS);
          if (recent.length >= STORES) throw later('girovo.storage.too-often', 'too many writes in a short time');
          recent.push(Date.now());
          stores.current.set(module.id, recent);
          kept.current = { from: f.vault, data: after };
          f.updateVault((v) => {
            const next = withModuleValue(v.moduleData, module.id, key, value);
            if (next === null || next === v.moduleData || (!v.moduleData && !Object.keys(next).length)) return v;
            const { moduleData: _was, ...rest } = v;
            return Object.keys(next).length ? { ...rest, moduleData: next } : rest;
          });
          return { saved: true };
        }
        throw unknown();
      }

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
    <>
    {layer && <ModuleLayer key={layer.n} layer={layer} onClose={() => closeLayer(true)} />}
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
    </>
  );
}
