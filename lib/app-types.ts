// Client-side shapes shared between the provider and the views.
//
// The wire contract with the route handlers lives in fints-types.ts; this file
// is everything the browser invents on top of it — navigation, launchers,
// the encrypted personal-data vault, the inbox. One place, so a view and the
// provider can never disagree about a shape.

import type { OwnGroup } from './account-groups';
import type { AccountGrouping } from './account-overview';
import type { AskLength, AskTone } from './ask-style-fields';
import type { CategoryId, CustomCategory } from './categories';
import type { KeptBalance, NetWorthDay } from './kept-balances';
import type { SavingsGoal } from './savings-goal';
import type { SplitRequest } from './split-requests';
import type { SerializedTransaction, StatementBlock } from './fints-types';
import type { SavedPart } from './history';
import type { OrderSchedule } from './order-schedule';
import type { SentOrder } from './sent-orders';
import type { AvatarChoice } from './avatars';
import type { Budgets } from './budgets';
import type { LinkedBankRef } from './linked-banks';
import type { SplitPart } from './splits';
import type { ContractReminder } from './contract-watch';
import type { ManualContract, ManualDay } from './manual-contracts';
import type { AiNamesCache } from './ai-names-store';
import type { SavedConversation } from './ask-saved';
import type { ApiGrant, ApiLogEntry } from './api/types';

export type { CategoryId };

/** The second-level navigation under the institute bar. */
export type DashboardTab = 'overview' | 'analysis' | 'contracts' | 'settings';

/** A setting the search can bring the user to on the Einstellungen page (components/settings). */
export type SettingsTarget =
  | 'language' | 'theme' | 'color' | 'black' | 'idle' | 'categories' | 'logos' | 'usage' | 'device' | 'data' | 'keep' | 'backup' | 'updates'
  | 'channel' | 'early' | 'fromFile' | 'loginBalances' | 'loginBookings' | 'keepBalances' | 'alerts' | 'ask' | 'publisher'
  | 'askTone' | 'askLength' | 'askName' | 'lastBooking';

/** A date range as `<input type="date">` speaks it: local yyyy-mm-dd. */
export type DateRange = { from: string; to: string };

/**
 * What one account's list actually holds — never what a control shows: the
 * bank's answer, and, with "Umsätze auf diesem Rechner behalten", the kept
 * Umsätze before it (`saved`).
 */
export type StatementInfo = {
  from: string;
  to: string;
  /** The bank's statement blocks of the answer the list holds (none when the bank was not asked). */
  blocks: StatementBlock[];
  /** epoch ms — when the bank answered, or the kept Umsätze were read for the list. */
  loadedAt: number;
  /**
   * The start of the list, `from` to `saved.to`, came from this computer
   * (lib/history.ts historyView); absent when the list is the bank's answer
   * alone.
   */
  saved?: SavedPart;
};

/** The Umsätze list's narrowing. Lives in the provider so other views can deep-link into it. */
export type TxFilter = {
  dir: 'all' | 'in' | 'out';
  category: CategoryId | null;
  query: string;
  /**
   * The first and last Buchungstag shown (local yyyy-mm-dd, both included).
   * A view of what is already loaded, never a fetch: loading another period
   * is the Zeitraum control's job. Empty or absent means open.
   */
  from?: string;
  to?: string;
  /**
   * Set by a deep link from a figure over every account with Umsätze (the
   * Analyse's "Alle Konten"): the list holds one account, and says so. Any
   * edit in the filter bar drops it.
   */
  acrossAccounts?: boolean;
  /**
   * Set by a "show me" about one account's bookings (a palette hit, a look at
   * a transfer whose status is unclear — useShowOnAccount). The list says when
   * it shows another account, because switching would have asked the bank,
   * and, with `sentAt` (epoch ms, when the transfer went out), when it was
   * fetched before that transfer and so cannot hold it yet. Any edit in the
   * filter bar drops it.
   */
  lookup?: { accountNumber: string; sentAt?: number };
};

export const EMPTY_FILTER: TxFilter = { dir: 'all', category: null, query: '' };

/** Which accounts the Umsatzanalyse adds up: the active one, or every one with Umsätze in its currency. */
export type AnalysisScope = 'account' | 'all';

/**
 * The Umsatzanalyse's period: 'all' (the whole loaded range) or a yyyy-mm
 * month. Null until the user picks one — the analysis then opens on the last
 * complete month.
 */
export type AnalysisPeriod = string;

/** A message the bank sent with the login synchronisation (HIRMG/HIRMS texts). */
export type InboxMessage = {
  id: string;
  subject: string;
  /** Plain text, already passed through repairBankText. Never render as HTML. */
  text: string;
  /** ISO timestamp of when this session received it. */
  receivedAt: string;
  read: boolean;
  /** The bank that sent it, as named at its login — shown once more than one bank is in the view. */
  bank?: string;
};

/** Something this session did that the user may want to look back at. */
export type ActivityEntry = {
  id: string;
  /** ISO timestamp */
  at: string;
  kind: 'transfer';
  outcome: 'executed' | 'unknown' | 'failed';
  accountNumber: string;
  name: string;
  iban: string;
  amount: number;
  instant: boolean;
  /** A terminierte Überweisung or a Dauerauftrag: placed now, carried out later. */
  schedule?: OrderSchedule;
  /** The bank's own answer text, when it gave one. */
  message?: string;
  /** An Echtzeitüberweisung's id at the bank: its status can be asked for (HKIPS). */
  instantOrderId?: string;
  /** When it went out (ISO), as the vault's sent orders name it: a status that comes in later settles that one. */
  sentAt?: string;
};

/** Seeds the transfer form. Every field optional; the review step always follows. */
export type TransferPrefill = {
  accountNumber?: string;
  name?: string;
  iban?: string;
  /** As the user would type it: "12,50". */
  amount?: string;
  purpose?: string;
  instant?: boolean;
  /** Where the values came from — the form says so ("Aus GiroCode übernommen"). */
  source?: 'repeat' | 'refund' | 'template' | 'recent' | 'girocode' | 'invoice';
  /**
   * Android: a GiroCode still to read when the sheet opens — an invoice
   * shared with the app, or the camera from the "GiroCode scannen" shortcut
   * (components/android/useLaunches.ts).
   */
  girocode?: { file?: File; scan?: boolean; docScan?: boolean };
  /** yyyy-mm-dd: opens as a terminierte Überweisung on that day, where the account offers it. */
  executeOn?: string;
  /**
   * Girovo API (transfers.request): an app asked for this transfer. The sheet
   * says from whom (the shell's name and publisher, never the app's claim)
   * and reports how it ended (components/api/transfer-requests.ts).
   */
  request?: { id: string; app: string; publisher: string | null };
};

/** Seeds the "Geld anfordern" GiroCode sheet. */
export type SharePrefill = {
  accountNumber?: string;
  amount?: string;
  purpose?: string;
  /** Aufteilen: the person this request is for, and where it stands in the row of requests. */
  forName?: string;
  step?: { at: number; of: number; next?: string };
};

/** Aufteilen on the desktop: every person's request at once (components/transactions/SplitRequests.tsx). */
export type ShareAllRequest = {
  /** The booking's counterparty, as its row names it. */
  title: string;
  /** The booking's amount and the user's own share, in cents. */
  total: number;
  own: number;
  /** One request per person, as the phone's row of Geld anfordern takes them. */
  people: SharePrefill[];
};

export type TransferTemplate = {
  id: string;
  label: string;
  name: string;
  iban: string;
  amount?: string;
  purpose?: string;
  instant?: boolean;
  /** ISO */
  createdAt: string;
  /** ISO */
  lastUsedAt?: string;
};

/**
 * Personal data that must survive a restart but must not sit in plaintext:
 * IBANs of people you pay, what you call your accounts, how you file your
 * bookings, what you budget and note. Encrypted server-side with a key derived from the PIN (see
 * lib/vault.ts) — so it only exists while you are logged in.
 */
export type VaultData = {
  version: 1;
  templates: TransferTemplate[];
  /** accountNumber → the name the user gave it. */
  aliases: Record<string, string>;
  /** counterpartyKey() → category, applied to every booking with that counterparty. */
  categoryRules: Record<string, CategoryId>;
  /** txKey() → category, for a single booking. Beats a rule. */
  txCategories: Record<string, CategoryId>;
  /** The user's own categories (lib/splits.ts), in the order they were made. */
  customCategories: CustomCategory[];
  /**
   * txKey() → the shares of a booking the user split across categories
   * (lib/splits.ts), whole cents each. Beats a single category and a rule.
   */
  splits: Record<string, SplitPart[]>;
  /** recurring-series ids the user said are not a contract. */
  dismissedRecurring: string[];
  /** recurring-series id → its cancellation reminder (lib/contract-watch.ts). Older vaults have none. */
  contractReminders?: Record<string, ContractReminder>;
  /** recurring-series id → the name the user gave it, in place of the bank's. Older vaults have none. */
  contractNames?: Record<string, string>;
  /** Contracts the user added from a booking, by series id (lib/manual-contracts.ts). Older vaults have none. */
  manualContracts?: Record<string, ManualContract>;
  /** The newest booking a device saw of each added contract (lib/manual-contracts.ts withDays), apart from the contract. */
  manualDays?: Record<string, ManualDay>;
  /** What modules keep with the profile, by "<module id>/<key>" (lib/module-store.ts). Older vaults have none. */
  moduleData?: Record<string, string>;
  /** The contract notices Mitteilungen has shown (lib/contract-watch.ts): no dot for them again. This device's own. */
  noticedContracts?: string[];
  /** Spending category → the monthly budget in whole cents (lib/budgets.ts). */
  budgets: Budgets;
  /** txKey() → the user's own note on that booking, one line (lib/notes.ts). */
  notes: Record<string, string>;
  /** Executed and unclear transfers of the last 14 days, for the duplicate check (lib/sent-orders.ts). */
  sentOrders: SentOrder[];
  /** What the profile chip shows (lib/avatars.ts): a line icon or 'own'; absent, the initials. */
  avatar?: AvatarChoice;
  /** The user's own picture, a small data URL — kept while another choice is shown, until removed. */
  avatarImage?: string;
  /**
   * Further banks shown beside this login's (lib/linked-banks.ts): BLZ, name
   * and login name, so the next login can offer them again. Never a PIN.
   * Absent while there are none.
   */
  linkedBanks?: LinkedBankRef[];
  /**
   * Keep this login's booked Umsätze on this computer (lib/history.ts), sealed
   * with the PIN. Absent means off, the default; only `true` turns it on.
   */
  keepBookings?: true;
  /** Sparziele: one per savings account (lib/savings-goal.ts). Absent while there are none. */
  goals?: SavingsGoal[];
  /** Aufteilen's requests: who was asked for how much, from which booking, and whether it came (lib/split-requests.ts). Absent while there are none. */
  splitRequests?: SplitRequest[];
  /**
   * "Konten anordnen" (lib/account-overview.ts): the accounts in the user's
   * order, by accountNumber, and how the overview groups them. Absent while
   * the user has not arranged them: the banks' order, grouped by kind.
   */
  accountOrder?: string[];
  accountGrouping?: AccountGrouping;
  /**
   * Girovo Next: the user's own account groups, "Eigene"
   * (lib/account-groups.ts), in their order, each with its account keys.
   * Absent until "Eigene" is chosen the first time; kept while another
   * grouping is chosen, so the groups are there again. Synced.
   */
  accountGroups?: OwnGroup[];
  /**
   * "Eigene" is chosen. A field of its own rather than a fourth value of
   * accountGrouping, on purpose: 6.x devices sync this vault too, and their
   * sanitizer knows only 'type', 'bank' and 'none'. Given a value it does not
   * know there, a 6.x device drops accountGrouping, and its Girovo API
   * promises one of the three. A field it does not know at all another 6.x
   * device never reads into its vault, so never stamps and never sends back
   * as deleted (lib/sync.ts stamps only what the kept vault holds; its state
   * file passes the entry on as it came), while accountGrouping keeps the
   * last of the three the user chose, which 6.x goes on showing (Nach Art
   * unless the user picked another there) and this version's phone shows
   * again once "Eigene" is off. One choice for every device: on, the
   * desktop's sidebar and the phone's Übersicht both show the groups
   * (lib/account-groups.ts shownGrouping); picking one of the three on the
   * phone turns it off everywhere and keeps the groups. Not covered, as for
   * every field newer than 6.x (askTone, say): a 6.x build installed over
   * this one on the same data folder, whose first round finds this
   * version's stamps for fields it drops. Synced.
   */
  accountGroupsOn?: true;
  /** The folded groups by id, "rest" for Weitere Konten. Synced, like the groups. */
  accountGroupsFolded?: string[];
  /**
   * Konten als Ebenen (the desktop's sidebar): the accounts unticked there,
   * by accountNumber — their Umsätze and balance stay out of the Übersicht.
   * This device's view only: never synced. Absent while every one is ticked.
   */
  accountsHidden?: string[];
  /**
   * The last balance each account was read at, and the overview's figures
   * once a day (lib/kept-balances.ts) — so the overview has every figure at
   * once, dated. Kept unless the user said no: `keepBalances: false`, which
   * also deletes both.
   */
  keptBalances?: Record<string, KeptBalance>;
  netWorth?: NetWorthDay[];
  keepBalances?: false;
  /** Girovo Next: "Frag deine Umsätze" switched off in Einstellungen (answers, the month recap and the asking bars go). */
  askOff?: true;
  /** Girovo Next: the sheet that explains asking was seen once. */
  askIntroSeen?: true;
  /** Girovo AI's tone (lib/ask-style.ts); left out while it is the default, friendly. Synced. */
  askTone?: AskTone;
  /** Girovo AI's length; left out while it is the default, short. Synced. */
  askLength?: AskLength;
  /** Girovo AI does not call the user by the first name the bank gives. Synced. */
  askNameOff?: true;
  /**
   * Girovo AI's finished conversations (lib/ask-saved.ts): the questions, how
   * each was read and Gemma's sentences, never a booking or its figures. The
   * newest within the caps; kept while Girovo AI is switched off. This
   * device's own, never synced. Absent while there are none.
   */
  askConversations?: SavedConversation[];
  /** Girovo Next on the desktop: "Namen mit Girovo AI aufräumen" switched on. This device's own, never synced. */
  aiNamesOn?: true;
  /** Girovo AI's cleaned counterparty names (lib/ai-names-store.ts), kept while switched off. This device's own, never synced. */
  aiNames?: AiNamesCache;
  /** Girovo AI's notes closed on the desktop Übersicht's line, by key (lib/ask-notes-line.ts). This device's own, never synced. */
  aiNotesClosed?: string[];
  /**
   * Girovo Next builds before 2026-11-14: "Girovo API zulassen" switched on.
   * The shell keeps the switch now (components/api/bridge.ts); a vault that
   * still says so turns the shell's on at the login, and the flag goes
   * (lib/api/host-state.ts vaultSwitchMove). This device's own, never synced.
   */
  apiOn?: true;
  /** The apps allowed to use the Girovo API, each with its permissions (lib/api/grants.ts). This device's own, never synced. */
  apiGrants?: ApiGrant[];
  /** The Girovo API's Verlauf: the last calls of each app (lib/api/grants.ts capLog). This device's own, never synced. */
  apiLog?: ApiLogEntry[];
  /** ISO */
  updatedAt: string;
};

export const EMPTY_VAULT: VaultData = {
  version: 1,
  templates: [],
  aliases: {},
  categoryRules: {},
  txCategories: {},
  customCategories: [],
  splits: {},
  dismissedRecurring: [],
  budgets: {},
  notes: {},
  sentOrders: [],
  updatedAt: new Date(0).toISOString(),
};

/**
 * idle      — not logged in yet
 * loading   — fetching after login
 * ready     — `vault` holds the decrypted data (possibly EMPTY_VAULT for a first use)
 * unavailable — no PIN in this session (cannot happen today) or the server refused
 * error     — the file exists but could not be decrypted (PIN changed at the bank);
 *             the app keeps working with an in-memory EMPTY_VAULT and offers a reset
 */
export type VaultStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'error';

/** The /api/vault wire shapes. */
export type VaultGetResponse =
  | { status: 'ready'; data: VaultData | null }
  | { status: 'error'; reason: 'decrypt' | 'corrupt' };

export type VaultPutResponse = { ok: true; updatedAt: string };

/** Re-exported so views can import every client shape from one module. */
export type { SerializedTransaction };
