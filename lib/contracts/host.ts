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
//                    events and says when the look or the data changed
//   girovo.page      the module asks through it: draw this, show a toast,
//                    close the page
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
};

/** The version of each this Girovo offers. */
export const HOST_VERSIONS: Readonly<Record<string, string>> = {
  [HOST_PAGE]: '1.0.0',
  [HOST_BOOKINGS]: '1.0.0',
  [HOST_RECEIPTS]: '1.0.0',
  [HOST_BANK]: '1.0.0',
  [HOST_FILES]: '1.0.0',
  [HOST_PRINT]: '1.0.0',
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
  /** The page's body. */
  body: PageNode[];
  /** Buttons for the foot of Girovo's layer. */
  foot?: PageNode[];
  /** The module's own style sheet, beside the kit's. Loads nothing: the frame's policy names no address. */
  styles?: string;
};

/** What the user did: the element's key, and what it holds now. */
export type PageEvent = { key: string; type: 'click' | 'change' | 'input'; value?: string; checked?: boolean };

/** What a module that fills a place in Girovo with its page offers. */
export type PageContract = {
  /** Girovo opened the page. The module answers by drawing (girovo.page draw). */
  open(input: { look: Look }): Promise<void>;
  /**
   * What the user did. A module that changes what a typed field holds (it
   * corrects it, or empties it) asks for that drawing before it answers:
   * the field takes the drawing's word once the event is answered, and
   * stays as it was typed when no drawing named it by then.
   */
  event(input: PageEvent): Promise<void>;
  /** The look changed, or the data Girovo holds did (a bank load ended). */
  changed(input: { what: 'look'; look: Look } | { what: 'data' }): Promise<void>;
  /** The page is gone. */
  close(): Promise<void>;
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

export type HostContracts = {
  [HOST_PAGE]: {
    draw(drawing: PageDrawing): Promise<void>;
    toast(input: { text: string; tone?: 'info' | 'success' | 'error' }): Promise<void>;
    close(): Promise<void>;
  };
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
