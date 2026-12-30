// What Girovo itself offers a module, and how a module draws a page of its
// own (docs/modules.md, "Pages").
//
// A page module is a code module like any other: its script runs in its
// worker behind the wall and never in a document. A script inside a frame
// could send the frame itself to an address and carry data out that way,
// and nothing in the engine stops a frame from doing that. So the module
// only describes its page (elements, classes, texts) and Girovo's own
// script draws that description into a sealed frame, from a fixed list of
// elements and attributes with no link, no address and no script in it.
// What the user does there comes back to the module as events.
//
//   page.analysis    the module offers it: Girovo opens the page, hands on
//                    events and says when the look or the data changed.
//                    tile.analysis, tile.payments and page.payments are the
//                    same contract for other places (see "Places" below)
//   girovo.page      the module asks through it: draw this, show a toast,
//                    close the page, open a layer of Girovo's over it
//   girovo.*         the rest of what a module asks Girovo for. It names
//                    each in its manifest (requires.contracts) and is
//                    answered only where its manifest also names the data
//                    the contract carries (HOST_DATA)
//
// Everything here is plain data that survives a structured clone. Nothing
// of the bank's own reaches a module: no login, no PIN, no TAN, no session.
// Where a page wants something from the bank it asks Girovo, and Girovo
// asks the user in a dialog of its own before it does it.

import type { DataKind } from './index.ts';

/** A place in Girovo a page module fills: a tile in Analyse that opens the module's page. */
export const PAGE_ANALYSIS = 'page.analysis';
export const PAGE_ANALYSIS_MAJOR = 1;

export const HOST_PAGE = 'girovo.page';
export const HOST_BOOKINGS = 'girovo.bookings';
export const HOST_RECEIPTS = 'girovo.receipts';
export const HOST_BANK = 'girovo.bank';
export const HOST_FILES = 'girovo.files';
export const HOST_PRINT = 'girovo.print';
export const HOST_FORECAST = 'girovo.forecast';
export const HOST_BUDGETS = 'girovo.budgets';
export const HOST_CONTRACTS = 'girovo.contracts';
export const HOST_STORAGE = 'girovo.storage';

/** The kinds of the user's data each of Girovo's own contracts carries to a module. */
export const HOST_DATA: Readonly<Record<string, readonly DataKind[]>> = {
  // What a module shows is its own to say.
  [HOST_PAGE]: [],
  [HOST_BOOKINGS]: ['bookings', 'accounts'],
  [HOST_RECEIPTS]: ['receipts'],
  // A load is asked for by an account's id: a module names accounts only when it is handed them.
  [HOST_BANK]: ['accounts'],
  // Saving the module's own text and printing its own sheet hand the module nothing.
  [HOST_FILES]: [],
  [HOST_PRINT]: [],
  // Where the balance is heading: the balance itself, and the regular payments that are due.
  [HOST_FORECAST]: ['balances', 'contracts'],
  // The budgets, and what each category has spent against its own.
  [HOST_BUDGETS]: ['budgets'],
  // The regular payments with their newest bookings, and the accounts they are found in.
  [HOST_CONTRACTS]: ['contracts', 'bookings', 'accounts'],
  // A module's own notes are its own.
  [HOST_STORAGE]: [],
};

/** The version of each this Girovo offers. */
export const HOST_VERSIONS: Readonly<Record<string, string>> = {
  // 1.1: a drawing names its surface, and a module can open a layer.
  [HOST_PAGE]: '1.1.0',
  [HOST_BOOKINGS]: '1.0.0',
  [HOST_RECEIPTS]: '1.0.0',
  [HOST_BANK]: '1.0.0',
  [HOST_FILES]: '1.0.0',
  [HOST_PRINT]: '1.0.0',
  [HOST_FORECAST]: '1.0.0',
  [HOST_BUDGETS]: '1.0.0',
  [HOST_CONTRACTS]: '1.0.0',
  [HOST_STORAGE]: '1.0.0',
};

// ---------------------------------------------------------------------------
// page.analysis and girovo.page
// ---------------------------------------------------------------------------

/** How Girovo looks right now, so the page looks the same. The kit's style sheet is already in the frame. */
export type Look = {
  theme: 'light' | 'dark';
  /** The interface language, "de" or "en". */
  lang: string;
  /** The locale for dates and amounts, "de-DE". */
  locale: string;
  /** Amounts are hidden right now (Beträge ausblenden). */
  veiled: boolean;
};

/**
 * One element of a module's page. `tag` and every attribute are held to
 * Girovo's list (lib/kernel/page-clean.ts): what is not on it is left out.
 * `key` tells an element from its siblings across two drawings, so focus
 * and what was typed stay where they are. `on` names the events the module
 * wants back.
 */
export type PageNode =
  | string
  | {
      tag: string;
      key?: string;
      attrs?: Record<string, string | number | boolean>;
      on?: ('click' | 'change' | 'input')[];
      children?: PageNode[];
    };

export type PageDrawing = {
  /**
   * Where it is drawn: the place by its name ("tile.analysis"), or "layer"
   * for the layer the module opened. Left out, it is the module's one open
   * place.
   */
  surface?: string;
  /** In a layer: something is typed in it, so a press beside the dialog does not close it. Its X and Escape still do. */
  keep?: boolean;
  /** The page's body. */
  body: PageNode[];
  /** Buttons for the foot: of Girovo's layer, or under what a place shows. */
  foot?: PageNode[];
  /** The module's own style sheet, beside the kit's. Loads nothing: the frame's policy names no address. */
  styles?: string;
};

/**
 * What the user did: the element's key, and what it holds now. `surface` is
 * "layer" for something done in the module's layer. A place that is drawn
 * in line is also told of Escape (`type: 'escape'`, no key), so it can
 * close what it has open; page.analysis never is, there Escape closes the
 * page.
 */
export type PageEvent = { key: string; type: 'click' | 'change' | 'input' | 'escape'; value?: string; checked?: boolean; surface?: 'layer' };

/** What a module that fills a place in Girovo with its page offers. */
export type PageContract = {
  /** Girovo opened the page. The module answers by drawing (girovo.page draw). `view` only in tile.analysis. */
  open(input: { look: Look; view?: AnalysisView }): Promise<void>;
  /**
   * What the user did. A module that changes what a typed field holds (it
   * corrects it, or empties it) asks for that drawing before it answers:
   * the field takes the drawing's word once the event is answered, and
   * stays as it was typed when no drawing named it by then.
   */
  event(input: PageEvent): Promise<void>;
  /**
   * The look changed, or the data Girovo holds did (a bank load ended, a
   * budget was set), or what the Analyse shows (tile.analysis), or the user
   * closed the module's layer.
   */
  changed(input: { what: 'look'; look: Look } | { what: 'data' } | { what: 'view'; view: AnalysisView } | { what: 'layer'; open: false }): Promise<void>;
  /** The page is gone. */
  close(): Promise<void>;
  /**
   * page.payments only, and not required: one line for the row that leads
   * to the module's view ("12 Verträge, ca. 3.400 € im Jahr"), '' for
   * nothing to say, and the glyph on the row's plate, by its name
   * ("receipt_long"). Asked for while no page is open.
   */
  line?(input: { look: Look }): Promise<{ text: string; icon?: string }>;
};

// ---------------------------------------------------------------------------
// Places beside page.analysis, and the layer (girovo.page 1.1)
// ---------------------------------------------------------------------------
//
// A place is where Girovo shows a module's drawing. page.analysis is a tile
// of Girovo's that opens the module's page in a layer. The three below are
// drawn in line: the frame is as tall as what is drawn, on Girovo's own
// page, with no title row of Girovo's around it. A module offers a place by
// naming it in `provides`; it is the same contract everywhere (PageContract).
//
//   tile.analysis   a tile among the Analyse's own. `view` says which month
//                   and which accounts the Analyse shows right now
//   tile.payments   a tile in Zahlungen
//   page.payments   a row in Zahlungen that opens the module's view under
//                   Girovo's title row with the way back
//
// From such a place a module can open one layer of Girovo's over the page
// (girovo.page `layer`): Girovo's dialog with Girovo's title row, and the
// module's drawing under it. What the user does there comes to the place's
// `event` with `surface: 'layer'`.

export const TILE_ANALYSIS = 'tile.analysis';
export const TILE_PAYMENTS = 'tile.payments';
export const PAGE_PAYMENTS = 'page.payments';
/** Every place, with the major version Girovo speaks. */
export const PLACES: Readonly<Record<string, number>> = {
  [PAGE_ANALYSIS]: 1,
  [TILE_ANALYSIS]: 1,
  [TILE_PAYMENTS]: 1,
  [PAGE_PAYMENTS]: 1,
};

/** What the Analyse shows right now (tile.analysis). */
export type AnalysisView = {
  /** The month on view as "2025-10", or null while the whole loaded range is. */
  month: string | null;
  /** The newest month with bookings, offered while the whole range is on view. */
  newest: string | null;
  /** The accounts on view, in words ("Alle Konten", "Girokonto"); '' when there is one. */
  scope: string;
};

/** The layer a module opens over its place: Girovo's dialog with this title, and the module's drawing under it. */
export type LayerAsk = {
  title: string;
  /** A line under the title. */
  description?: string;
  size?: 'sm' | 'md';
};

// ---------------------------------------------------------------------------
// girovo.bookings
// ---------------------------------------------------------------------------

export type HostAccount = {
  /** The key bookings name their account by. Not shown. */
  id: string;
  /** The name as Girovo shows it. */
  label: string;
  /** Its IBAN, or its number where it has none. */
  iban: string;
  /** It has Umsätze at all: a Depot has none. */
  bookings: boolean;
  /** The days Girovo has this account's Umsätze for, yyyy-mm-dd; null when none are loaded. */
  loaded: { from: string; to: string } | null;
};

export type HostCategory = {
  id: string;
  label: string;
  /** Which side it belongs to; null for one that fits both. */
  direction: 'in' | 'out' | null;
  /** One the user made. */
  custom: boolean;
  /** Not counted as spending or income (transfers between own accounts). */
  neutral: boolean;
  /** Its icon: the name of a glyph, drawn by putting it into an element of the class "g-symbol". */
  icon: string;
};

export type HostBooking = {
  /** Girovo's name for it in this session. It says nothing about the booking and means nothing after a restart. */
  key: string;
  account: string;
  /** The bank's day, yyyy-mm-dd. */
  day: string;
  /** The day it counts from (Wertstellung), yyyy-mm-dd, or empty. */
  valueDay: string;
  amount: number;
  currency: string;
  /** Who it went to or came from, as Girovo shows it. */
  name: string;
  /** The other side's IBAN, or empty. */
  iban: string;
  purpose: string;
  /** The category it counts under. A split booking names its parts instead. */
  category: string;
  /** A split booking's parts: each counts under its own category. */
  parts?: { category: string; amount: number }[];
  /** The user's own note. */
  note: string;
};

export type BookingsAsk = {
  /** yyyy-mm-dd, both days included. */
  from: string;
  to: string;
  /** Only these accounts; every account when left out. */
  accounts?: string[];
};

// ---------------------------------------------------------------------------
// girovo.receipts
// ---------------------------------------------------------------------------

/** A receipt kept with a booking: its name, never its contents. */
export type HostReceipt = { id: string; booking: string; name: string };

export type ZipAsk = {
  /** The file's name as offered in the save dialog. It ends in .zip, whatever is given. */
  name: string;
  /** Texts the module wrote itself, each with a name that ends in .csv or .txt. */
  texts: { name: string; text: string }[];
  /** Receipts Girovo puts in from its own store, under the names given here and with the ending of the file it keeps. */
  receipts: { id: string; name: string }[];
};

// ---------------------------------------------------------------------------
// girovo.bank, girovo.files, girovo.print
// ---------------------------------------------------------------------------
//
// These, and girovo.receipts zip, put something of Girovo's in front of the
// user: a question, a save dialog, a print. Each is answered only while the
// module's page is open and the user has pressed or picked something on it
// just before, one for each press and one at a time. Otherwise the answer
// is a refusal a module says nothing about: "girovo.no-press" (nothing was
// pressed), "girovo.busy" (another one is showing).

/** Asks Girovo to read an account's Umsätze of these days at the bank. Girovo asks the user first. */
export type LoadAsk = { account: string; from: string; to: string };

/** A table as text. Girovo saves it as a .csv file where the user says. */
export type SaveAsk = { name: string; type: 'text/csv'; text: string };
export type Saved = { saved: boolean };

/**
 * A sheet Girovo prints in its own form, with its own head, seal and foot.
 * The module says what is on it; whose accounts they are and at which bank
 * Girovo prints from what it knows itself. The foot names the module: the
 * rows are the module's, and Girovo has not held them against the banks.
 */
export type SheetAsk = {
  /** The offered file's name without its ending, plain letters: "Steuerjahr_2025". */
  file: string;
  title: string;
  /** Beside the title, as label and value: "Jahr", "2025". */
  facts: { label: string; value: string }[];
  /** The days it covers, yyyy-mm-dd. */
  from: string;
  to: string;
  /** One line above the tables. */
  lead: string;
  /** The accounts it is made of, each with a line of the module's own (which days are in). */
  accounts: { id: string; note: string }[];
  /** The sums first; left out, the groups stand alone. */
  overview?: { heading: string; label: string; count: string; rows: { label: string; count: number; amount: number }[] };
  groups: {
    heading: string;
    totalLabel: string;
    /** The group's sum, in euros. */
    total: number;
    rows: { day: string; name: string; purpose: string; iban?: string; amount: number; note?: string }[];
  }[];
  /** Lines at the foot. */
  notes: string[];
  /** The line that ends the sheet. */
  end: string;
};

// ---------------------------------------------------------------------------
// girovo.forecast
// ---------------------------------------------------------------------------

export type HostForecastEvent = {
  day: string;
  /** Signed. */
  amount: number;
  kind: 'contract' | 'order' | 'pending';
  /** The payee as Girovo shows it; '' for a reserved amount. */
  name: string;
  /** The amount varies: the figure is a typical one. */
  approximate: boolean;
};

/**
 * Where the account on view is heading by the month's end, as Girovo works
 * it out (lib/forecast.ts). `state`: 'none' while there is nothing to
 * project (no account, a card, a Depot, nothing loaded), 'stale' when the
 * balance was not read today.
 */
export type HostForecast =
  | { state: 'none' | 'stale'; account: string }
  | {
      state: 'ready';
      /** The account's name, '' when the profile has one account. */
      account: string;
      currency: string;
      today: string;
      until: string;
      /** The balance the projection starts from, and the one expected at `until`. */
      start: number;
      end: number;
      low: { day: string; balance: number };
      /** The first day the balance is expected below zero, or below the Dispo. */
      breach: { day: string; balance: number; line: 'zero' | 'limit' } | null;
      /** The expected balance at the end of each day from today to `until`. */
      days: { day: string; balance: number }[];
      /** What is due from today on, the next six. */
      due: HostForecastEvent[];
      /** What the figure rests on. */
      basis: { pending: number; contracts: number; orders: number; usualMonths: number | null };
    };

export type ForecastContract = {
  monthEnd(input?: Record<string, never>): Promise<HostForecast>;
};

// ---------------------------------------------------------------------------
// girovo.budgets
// ---------------------------------------------------------------------------

export type HostBudgetLine = {
  /** The category. */
  id: string;
  label: string;
  icon: string;
  /** Whole cents. */
  budget: number;
  spent: number;
  /** What is left ('left') or how far over ('over'), whole cents. */
  rest: number;
  state: 'left' | 'exact' | 'over' | 'unknown';
  /** spent ÷ budget, at most 1. */
  share: number;
};

export type HostBudgets = {
  currency: string;
  /** The month the lines are measured against, null while the whole range is on view. */
  month: { month: string; from: string; to: string } | null;
  /**
   * How much of that month is loaded: 'full', 'running' (the month is not
   * over), 'partial' (bookings are missing, so `spent` is a floor), 'none'.
   */
  coverage: 'full' | 'running' | 'partial' | 'none' | null;
  lines: HostBudgetLine[];
  /** Budgets cannot be kept right now: they last until Girovo closes. */
  sessionOnly: boolean;
};

/** One row of the form: every category that can have a budget. */
export type HostBudgetField = {
  id: string;
  label: string;
  icon: string;
  /** The budget as it stands, whole cents, 0 for none. */
  budget: number;
  /** What a month spent there on average over the whole months on view, whole cents, 0 when unknown. */
  average: number;
};

export type BudgetsContract = {
  /** The budgets against the month the Analyse shows. */
  status(input?: Record<string, never>): Promise<HostBudgets>;
  /** What the form shows. `max`: the largest budget, whole cents. */
  form(input?: Record<string, never>): Promise<{ currency: string; max: number; fields: HostBudgetField[]; sessionOnly: boolean }>;
  /** Replaces every budget: category → whole cents. Takes a press on the module's page. */
  set(input: { budgets: Record<string, number> }): Promise<{ saved: boolean }>;
  /** Shows a category's bookings in the Analyse. Takes a press. */
  show(input: { category: string }): Promise<{ shown: boolean }>;
  /** Turns the Analyse to a month. Takes a press. */
  showMonth(input: { month: string }): Promise<{ shown: boolean }>;
};

// ---------------------------------------------------------------------------
// girovo.contracts
// ---------------------------------------------------------------------------

export type HostContractBooking = { day: string; amount: number; currency: string; /** Its category where that is another than the contract's. */ category: string | null; icon: string | null };

/** A regular payment as Girovo found it in the bookings, or as the user added it (lib/recurring.ts). */
export type HostContractRow = {
  /** A name for this session. Not shown. */
  id: string;
  kind: 'income' | 'expense';
  /** The name as Girovo shows it: the user's own where there is one. */
  name: string;
  /** The name the bank gives, where the user's own differs from it. */
  bankName: string;
  /** The user's own name, '' for none. */
  ownName: string;
  /** One or two letters for a plate. */
  initials: string;
  category: string;
  icon: string;
  /** "monatlich", in Girovo's words. */
  rhythm: string;
  /** The account it is paid from, '' when one account is in. */
  account: string;
  currency: string;
  /** The typical amount, signed. */
  amount: number;
  /** The amount varies. */
  variable: boolean;
  perYear: number;
  first: string;
  last: string;
  next: string;
  /** How many bookings it rests on. */
  count: number;
  /** 'ended': two expected bookings missed. 'overdue': one is late. 'missing': its day has passed. */
  due: 'expected' | 'missing' | 'overdue' | 'ended';
  directDebit: boolean;
  creditorId: string;
  mandate: string;
  /** The user added it. */
  manual: boolean;
  /** The last amount is another than the one before: by how much, signed, and what it was. */
  rose: { by: number; before: number | null } | null;
  /** The price changed within the last year. */
  price: { since: string; before: number; by: number; perYear: number } | null;
  /** The user's reminder to cancel. `near`: it is within its lead. */
  reminder: { by: string; lead: number; near: boolean } | null;
  /** Its newest bookings, six at most. */
  bookings: HostContractBooking[];
};

/** The regular payments out, grouped as a household reads them. `id`: "housing" for Wohnen & Energie, which the summary names apart. */
export type HostContractGroup = { id: string; label: string; currency: string; perMonth: number; perYear: number; rows: HostContractRow[] };

/** An account and how much of it is in the detection. */
export type HostContractAccount = {
  /** The id girovo.bank `load` takes. */
  id: string;
  label: string;
  /** The account on view in Girovo. */
  active: boolean;
  /** 'included': its bookings are in. 'missing': none are loaded. 'unsupported': the bank gives none for it. */
  status: 'included' | 'loading' | 'failed' | 'missing' | 'unsupported';
  /** What is loaded of an included one, yyyy-mm-dd; '' otherwise. */
  from: string;
  to: string;
  /** How many days its bookings really reach back, and whether that is less than what was loaded. */
  days: number;
  thin: boolean;
  /** Less than a year is in: the slower rhythms may not show. */
  short: boolean;
  /** Why it failed, in the bank's words. */
  error: string;
  /** What girovo.bank `load` can be asked for: the span Girovo loads by itself, and a whole year. Null where there is nothing to load. */
  load: { from: string; to: string } | null;
  loadYear: { from: string; to: string } | null;
};

export type HostContractList = {
  /** Something is still on its way: nothing to show yet. */
  loading: boolean;
  /** What the detection could see; null while no account's bookings are in. */
  basis: { from: string; to: string; accounts: number; bookings: number; longestDays: number; shortestDays: number; /** The shortest history is under a year. */ short: boolean } | null;
  /** Today, yyyy-mm-dd, as Girovo counts it. */
  today: string;
  /** An account failed to load: no sum is complete. */
  incomplete: boolean;
  currency: string;
  totals: { perMonthIncome: number; perMonthExpense: number; perYearExpense: number };
  /** Live payments in another currency than the totals. */
  otherCurrency: number;
  /** The slower rhythms the history is too short to show, in Girovo's words ("Vierteljährliche und jährliche"); '' for none. */
  unseen: string;
  income: HostContractRow[];
  groups: HostContractGroup[];
  ended: HostContractRow[];
  hidden: HostContractRow[];
  accounts: HostContractAccount[];
  /** What the user notes cannot be kept right now. */
  sessionOnly: boolean;
};

/** A booking a contract can be made from. */
export type HostContractCandidate = { id: string; day: string; name: string; amount: number; currency: string };

export type HostLetter = {
  /** The whole letter as text. What is still to be filled in stands in square brackets. */
  text: string;
};

export type ContractsContract = {
  list(input?: Record<string, never>): Promise<HostContractList>;
  /** The user's own name for a contract; '' takes it back. Takes a press. */
  rename(input: { id: string; name: string }): Promise<{ saved: boolean }>;
  /** Hides a found contract, or takes out one the user added. Girovo shows its own note with the way back. Takes a press. */
  hide(input: { id: string }): Promise<{ saved: boolean }>;
  /** Brings a hidden one back. Takes a press. */
  restore(input: { id: string }): Promise<{ saved: boolean }>;
  /** The reminder to cancel: the day it has to be done by and how many days before (7, 14 or 30); null takes it away. Takes a press. */
  remind(input: { id: string; reminder: { by: string; lead: number } | null }): Promise<{ saved: boolean }>;
  /** Shows the contract's bookings in Umsätze. Takes a press. */
  show(input: { id: string }): Promise<{ shown: boolean }>;
  /** The bookings no contract has, newest first, 40 at most. */
  candidates(input: { query?: string }): Promise<HostContractCandidate[]>;
  /** What a contract from this booking would be. Null where the booking names nobody. */
  preview(input: { booking: string }): Promise<{ name: string; rhythm: string; rhythms: { id: string; label: string }[]; guessed: boolean; count: number; first: string } | null>;
  /** Adds the contract. Takes a press. */
  add(input: { booking: string; name: string; rhythm: string }): Promise<{ saved: boolean }>;
  /** The letter that cancels a contract, in Girovo's words. */
  letter(input: { id: string; customerNumber?: string; end?: string }): Promise<HostLetter>;
  /** Prints that letter, copies it, or opens it in the mail program. Takes a press. */
  letterOut(input: { id: string; customerNumber?: string; end?: string; way: 'print' | 'copy' | 'mail' }): Promise<{ done: boolean }>;
};

// ---------------------------------------------------------------------------
// girovo.storage
// ---------------------------------------------------------------------------

/**
 * A module's own notes: small texts by key, kept with the profile's data and
 * so with its backup and its sync. They stay when the module is removed and
 * are there again when it comes back; the user deletes them in the module's
 * information ("Daten löschen").
 */
export type StorageContract = {
  get(input: { key: string }): Promise<{ value: string | null }>;
  /** `value: null` deletes the key. A key is a plain name (letters, digits, "_", ".", "-", 64 at most). At most 64 keys, 16,000 bytes each and 64,000 in all, counted as the text stands in a JSON file in UTF-8; `saved: false` where it would be more, or where all modules together have used up their room. */
  set(input: { key: string; value: string | null }): Promise<{ saved: boolean }>;
};

export type HostContracts = {
  [HOST_PAGE]: {
    draw(drawing: PageDrawing): Promise<void>;
    toast(input: { text: string; tone?: 'info' | 'success' | 'error' }): Promise<void>;
    /** Closes the page (page.analysis), or with `surface: 'layer'` the module's layer. A place drawn in line is not closed by its module. */
    close(input?: { surface?: 'layer' }): Promise<void>;
    /** Opens the module's layer over its place, or changes its title. Takes a press on the module's page. One layer per module. */
    layer(ask: LayerAsk): Promise<{ open: boolean }>;
  };
  [HOST_FORECAST]: ForecastContract;
  [HOST_BUDGETS]: BudgetsContract;
  [HOST_CONTRACTS]: ContractsContract;
  [HOST_STORAGE]: StorageContract;
  [HOST_BOOKINGS]: {
    accounts(): Promise<{ accounts: HostAccount[] }>;
    categories(): Promise<{ categories: HostCategory[] }>;
    bookings(ask: BookingsAsk): Promise<{ bookings: HostBooking[] }>;
  };
  [HOST_RECEIPTS]: {
    /** The receipts kept with these bookings. */
    names(ask: { bookings: string[] }): Promise<{ receipts: HostReceipt[] }>;
    zip(ask: ZipAsk): Promise<Saved>;
  };
  [HOST_BANK]: {
    /** Resolves once the user answered: whether Girovo went to the bank. What it read comes as a change of the data. */
    load(ask: LoadAsk): Promise<{ started: boolean }>;
  };
  [HOST_FILES]: {
    save(ask: SaveAsk): Promise<Saved>;
  };
  [HOST_PRINT]: {
    /** Resolves once the sheet is on its way to the print dialog. */
    sheet(ask: SheetAsk): Promise<{ started: boolean }>;
  };
};
