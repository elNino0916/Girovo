// What the modules that draw a screen of Girovo's are handed (lib/contracts/
// host.ts: girovo.forecast, girovo.budgets, girovo.contracts), and how their
// asks are read.
//
// The engines stay Girovo's: the regular payments are found by lib/
// recurring.ts, the month's end by lib/forecast.ts, the budgets are measured
// by lib/budgets.ts. Girovo AI, the Girovo API, the notices and the phone
// read the same figures. Here those results become plain data for a module's
// page, field by field, and nothing else of a booking goes along.
//
// A contract and a booking go out under names of this session (lib/
// module-data.ts BookingNames): Girovo's own ids are made from the payee's
// IBAN or creditor id, and a module is handed neither.
//
// Pure and node-test-safe: no path aliases, `.ts` on sibling imports.

import type { AccountBasis, RecurringModel } from '../components/insights/recurring-model';
import {
  BUDGET_MAX_CENTS, budgetCategories, budgetCents, budgetLines, isBudgetCategory, monthCoverage, type Budgets,
} from './budgets.ts';
import { categoryLabel, txKey, type CategoryId } from './categories.ts';
import { CONTRACT_NAME_MAX, REMINDER_LEADS, dayNum, reminderDaysLeft, type ContractReminder } from './contract-watch.ts';
import type {
  HostBudgetField, HostBudgets, HostContractAccount, HostContractCandidate, HostContractList, HostContractRow, HostForecast,
} from './contracts/host.ts';
import type { SerializedTransaction } from './fints-types';
import { dueEvents, type Forecast } from './forecast.ts';
import { dayKey, dayNumber, displayName, initials } from './format.ts';
import { MANUAL_CADENCES } from './manual-contracts.ts';
import { AskRefused, line, type BookingNames } from './module-data.ts';
import { MODULE_DATA_LIMITS, MODULE_KEY, textBytes } from './module-store.ts';
import { seriesTitle, type Cadence, type RecurringSeries } from './recurring.ts';

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const DAY = /^(?:19|2[01])\d{2}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DAY.test(v)) return false;
  const at = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === v;
};
const refuse = (contract: string, message: string): never => {
  throw new AskRefused(`${contract}.bad-input`, message);
};

/** A loaded history this long counts as a year (components/insights/shared.tsx YEAR_SPAN). */
const YEAR_SPAN = 360;

// ---------------------------------------------------------------------------
// girovo.forecast
// ---------------------------------------------------------------------------

/** The expected balance at the end of each day, from today to the month's end (as the built-in chart steps). */
export function forecastDays(f: Forecast): { day: string; balance: number }[] {
  const out: { day: string; balance: number }[] = [];
  let cents = Math.round(f.start * 100);
  const usual = f.usualPerDay != null ? Math.round(f.usualPerDay * 100) : 0;
  const byDay = new Map<string, number>();
  for (const e of f.events) byDay.set(e.date, (byDay.get(e.date) ?? 0) + Math.round(e.amount * 100));
  for (let d = new Date(`${f.today}T12:00:00`), first = true; dayKey(d) <= f.until && out.length < 40; d.setDate(d.getDate() + 1), first = false) {
    const key = dayKey(d);
    // usualPerDay is the day's usual spending, already negative.
    if (!first) cents += usual;
    cents += byDay.get(key) ?? 0;
    out.push({ day: key, balance: cents / 100 });
  }
  return out;
}

export function hostForecast(
  result: null | 'stale' | { currency: string; f: Forecast },
  opts: { account: string; none: boolean },
): HostForecast {
  if (opts.none || !result) return { state: 'none', account: opts.account };
  if (result === 'stale') return { state: 'stale', account: opts.account };
  const { f, currency } = result;
  return {
    state: 'ready',
    account: opts.account,
    currency,
    today: f.today,
    until: f.until,
    start: f.start,
    end: f.end,
    low: { day: f.low.date, balance: f.low.balance },
    breach: f.breach ? { day: f.breach.date, balance: f.breach.balance, line: f.breach.line } : null,
    days: forecastDays(f),
    due: dueEvents(f).map((e) => ({
      day: e.date,
      amount: e.amount,
      kind: e.kind === 'series' ? 'contract' as const : e.kind,
      name: line(e.kind === 'series' ? e.name : displayName(e.name), 120),
      approximate: e.approximate,
    })),
    basis: {
      pending: f.events.filter((e) => e.kind === 'pending').length,
      contracts: f.events.filter((e) => e.kind === 'series').length,
      orders: f.events.filter((e) => e.kind === 'order').length,
      usualMonths: f.usualPerDay != null ? f.usualMonths : null,
    },
  };
}

// ---------------------------------------------------------------------------
// girovo.budgets
// ---------------------------------------------------------------------------

type Icon = (id: CategoryId) => string;

export function hostBudgets(opts: {
  budgets: Budgets | undefined;
  /** The month on view as the Analyse's bucket, null for the whole range. */
  month: { month: string; from: string; to: string; noData?: boolean } | null;
  /** That period's spending by category, positive euros. */
  spending: readonly { id: CategoryId; amount: number; count: number }[];
  currency: string;
  today: string;
  sessionOnly: boolean;
  icon: Icon;
}): HostBudgets {
  const coverage = opts.month ? monthCoverage(opts.month, opts.today) : null;
  const lines = budgetLines(opts.budgets ?? {}, coverage === 'none' ? [] : opts.spending, coverage ?? 'none');
  return {
    currency: opts.currency,
    month: opts.month ? { month: opts.month.month, from: opts.month.from, to: opts.month.to } : null,
    coverage: coverage === 'complete' ? 'full' : coverage,
    lines: lines.map((l) => ({
      id: l.id, label: line(categoryLabel(l.id), 80), icon: opts.icon(l.id), budget: l.budget, spent: l.spent, rest: l.rest, state: l.state, share: l.share,
    })),
    sessionOnly: opts.sessionOnly,
  };
}

export function hostBudgetForm(opts: {
  budgets: Budgets | undefined;
  /** Whole cents a month spent there on average. */
  averages: ReadonlyMap<CategoryId, number>;
  currency: string;
  sessionOnly: boolean;
  icon: Icon;
}): { currency: string; max: number; fields: HostBudgetField[]; sessionOnly: boolean } {
  return {
    currency: opts.currency,
    max: BUDGET_MAX_CENTS,
    fields: budgetCategories().map((id) => ({
      id,
      label: line(categoryLabel(id), 80),
      icon: opts.icon(id),
      budget: budgetCents(opts.budgets?.[id]) ?? 0,
      average: Math.max(0, Math.round(opts.averages.get(id) ?? 0)),
    })),
    sessionOnly: opts.sessionOnly,
  };
}

/** The budgets a module sets: categories that can have one, whole cents within the limits. Anything else refuses the whole ask. */
export function readBudgetsSet(input: unknown): Budgets {
  const contract = 'girovo.budgets';
  if (!plain(input) || !plain(input.budgets)) return refuse(contract, 'budgets: category to whole cents');
  const can = new Set<string>(budgetCategories());
  const out: Budgets = {};
  for (const [id, value] of Object.entries(input.budgets)) {
    if (!can.has(id) || !isBudgetCategory(id as CategoryId)) return refuse(contract, 'a category named cannot have a budget');
    const cents = budgetCents(value);
    if (cents === null) return refuse(contract, 'a budget is whole cents above zero, within the largest there is');
    out[id as CategoryId] = cents;
  }
  return out;
}

export function readCategoryAsk(input: unknown): CategoryId {
  if (!plain(input) || typeof input.category !== 'string' || !new Set<string>(budgetCategories()).has(input.category)) {
    return refuse('girovo.budgets', 'category: one that can have a budget');
  }
  return input.category as CategoryId;
}

export function readMonthAsk(input: unknown): string {
  if (!plain(input) || typeof input.month !== 'string' || !/^(?:19|2[01])\d{2}-(?:0[1-9]|1[0-2])$/.test(input.month)) {
    return refuse('girovo.budgets', 'month: yyyy-mm');
  }
  return input.month;
}

// ---------------------------------------------------------------------------
// girovo.contracts
// ---------------------------------------------------------------------------

const spanDays = (from: string, to: string) => dayNumber(dayKey(to)) - dayNumber(dayKey(from)) + 1;

export type ContractListOpts = {
  model: RecurringModel;
  reminders: Readonly<Record<string, ContractReminder>> | undefined;
  today: string;
  /** The names contracts go out by. */
  names: BookingNames;
  accountLabel: (account: AccountBasis['account']) => string;
  /** The account on view. */
  active: string | null;
  categoryOf: (tx: SerializedTransaction) => { id: CategoryId };
  icon: Icon;
  /** The slower rhythms the history cannot show, in words. */
  unseen: string;
  noName: string;
  sessionOnly: boolean;
  /** The span a load without one of its own takes, and a whole year. */
  applied: { from: string; to: string } | null;
  year: { from: string; to: string };
};

function hostContractRow(s: RecurringSeries, opts: ContractListOpts, several: boolean): HostContractRow {
  const { model } = opts;
  const credit = s.kind === 'income';
  const name = seriesTitle(s) || opts.noName;
  const bank = displayName(s.name) || opts.noName;
  const rose = s.changed && (s.change ?? 0) > 0 && !s.variable;
  const price = s.variable ? null : s.priceChange;
  const reminder = credit ? undefined : opts.reminders?.[s.id];
  const basis = several ? model.accounts.find((b) => b.account.accountNumber === model.accountOf(s)) : undefined;
  return {
    id: opts.names.nameOf(s.id),
    kind: s.kind,
    name: line(name, 120),
    bankName: s.customName && bank !== name ? line(bank, 120) : '',
    ownName: line(s.customName ?? '', CONTRACT_NAME_MAX),
    initials: initials(name),
    category: line(categoryLabel(s.category), 80),
    icon: opts.icon(s.category),
    rhythm: line(s.cadenceLabel, 60),
    account: basis ? line(opts.accountLabel(basis.account), 80) : '',
    currency: s.currency,
    amount: s.amount,
    variable: s.variable,
    perYear: Math.abs(s.yearlyAmount),
    first: s.firstDate,
    last: s.lastDate,
    next: s.nextDate,
    count: s.count,
    due: s.ended ? 'ended' : s.overdue ? 'overdue' : (dayNum(s.nextDate) ?? 0) < (dayNum(opts.today) ?? 0) ? 'missing' : 'expected',
    directDebit: s.directDebit,
    creditorId: line(s.creditorId ?? '', 60),
    mandate: line(s.mandateReference ?? '', 80),
    manual: !!s.manual,
    rose: rose ? { by: s.change ?? 0, before: s.previousAmount != null ? Math.abs(s.previousAmount) : null } : null,
    price: price ? { since: price.since, before: price.previous, by: price.delta, perYear: price.perYear } : null,
    reminder: reminder ? { by: reminder.by, lead: reminder.lead, near: reminderDaysLeft(reminder, opts.today) !== null } : null,
    bookings: s.transactions.slice(0, 6).map((tx) => {
      const category = opts.categoryOf(tx).id;
      const other = category !== s.category;
      return {
        day: dayKey(tx.entryDate || tx.valueDate),
        amount: Number(tx.amount),
        currency: tx.currency || s.currency,
        category: other ? line(categoryLabel(category), 80) : null,
        icon: other ? opts.icon(category) : null,
      };
    }),
  };
}

function hostContractAccount(b: AccountBasis, opts: ContractListOpts): HostContractAccount {
  const included = b.status === 'included';
  const days = included ? b.span ?? 0 : 0;
  const can = b.status !== 'unsupported' && b.status !== 'loading';
  return {
    id: b.account.accountNumber,
    label: line(opts.accountLabel(b.account), 80),
    active: b.account.accountNumber === opts.active,
    status: b.status,
    from: included ? b.from ?? '' : '',
    to: included ? b.to ?? '' : '',
    days,
    thin: included && !!b.from && !!b.to && days < spanDays(b.from, b.to),
    short: included && days < YEAR_SPAN,
    error: b.status === 'failed' ? line(b.error ?? '', 300) : '',
    load: can && opts.applied ? opts.applied : null,
    loadYear: can ? opts.year : null,
  };
}

export function hostContractList(opts: ContractListOpts): HostContractList {
  const { model } = opts;
  const several = model.accounts.filter((b) => b.status === 'included').length > 1;
  const row = (s: RecurringSeries) => hostContractRow(s, opts, several);
  const empty = model.loading;
  return {
    loading: model.loading,
    basis: !empty && model.basis
      ? {
          from: model.basis.from, to: model.basis.to, accounts: model.basis.accounts, bookings: model.basis.bookings,
          longestDays: model.basis.longestSpan, shortestDays: model.basis.shortestSpan, short: model.basis.shortestSpan < YEAR_SPAN,
        }
      : null,
    today: opts.today,
    incomplete: model.incomplete,
    currency: model.totals.currency,
    totals: { perMonthIncome: model.totals.monthlyIncome, perMonthExpense: model.totals.monthlyExpense, perYearExpense: model.totals.yearlyExpense },
    otherCurrency: model.otherCurrency,
    unseen: line(opts.unseen, 120),
    income: empty ? [] : model.income.map(row),
    groups: empty ? [] : model.groups.map((g) => ({
      id: g.id, label: line(g.label, 80), currency: g.currency, perMonth: g.monthly, perYear: g.yearly, rows: g.series.map(row),
    })),
    ended: empty ? [] : model.ended.map(row),
    hidden: empty ? [] : model.dismissed.map(row),
    accounts: model.accounts.map((b) => hostContractAccount(b, opts)),
    sessionOnly: opts.sessionOnly,
  };
}

/** The contract a module names, among those it was told of. */
export function contractNamed(input: unknown, names: BookingNames, model: RecurringModel): RecurringSeries {
  const contract = 'girovo.contracts';
  if (!plain(input) || typeof input.id !== 'string') return refuse(contract, 'id: a contract');
  const id = names.keyOf(input.id);
  const found = id ? [...model.income, ...model.expense, ...model.ended, ...model.dismissed].find((s) => s.id === id) : undefined;
  if (!found) throw new AskRefused(`${contract}.unknown`, 'no such contract');
  return found;
}

export function readRename(input: unknown): string {
  if (!plain(input) || typeof input.name !== 'string') return refuse('girovo.contracts', 'name: a text');
  return line(input.name, CONTRACT_NAME_MAX);
}

export function readRemind(input: unknown, today: string): { by: string; lead: number } | null {
  const contract = 'girovo.contracts';
  if (!plain(input) || !('reminder' in input)) return refuse(contract, 'reminder: a day and a lead, or null');
  if (input.reminder === null) return null;
  const r = input.reminder;
  if (!plain(r) || !isDay(r.by) || !(REMINDER_LEADS as readonly number[]).includes(r.lead as number)) {
    return refuse(contract, 'reminder: by as yyyy-mm-dd, lead 7, 14 or 30');
  }
  if (r.by < today) throw new AskRefused(`${contract}.past`, 'the day is past');
  return { by: r.by, lead: r.lead as number };
}

export function readLetterAsk(input: unknown): { customerNumber: string; end: string } {
  if (!plain(input)) return refuse('girovo.contracts', 'id, and maybe customerNumber and end');
  if (input.end !== undefined && input.end !== '' && !isDay(input.end)) return refuse('girovo.contracts', 'end: yyyy-mm-dd');
  return { customerNumber: line(input.customerNumber, 60), end: typeof input.end === 'string' ? input.end : '' };
}

export function readLetterWay(input: unknown): 'print' | 'copy' | 'mail' {
  const way = plain(input) ? input.way : undefined;
  if (way !== 'print' && way !== 'copy' && way !== 'mail') return refuse('girovo.contracts', 'way: print, copy or mail');
  return way;
}

/** Tells bookings apart, also two the bank reports alike: counted in the order the detection read them. */
function candidateKeys(txs: readonly SerializedTransaction[]): string[] {
  const seen = new Map<string, number>();
  return txs.map((tx) => {
    const key = txKey(tx);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return `c\u0000${key}\u0000${n}`;
  });
}

const CANDIDATES = 40;

/** The bookings no contract has, newest first: where a contract the user adds is picked from. */
export function hostCandidates(opts: {
  txs: readonly SerializedTransaction[];
  inContract: ReadonlySet<SerializedTransaction>;
  query: string;
  names: BookingNames;
  /** What a search reads of a booking's payee, and the payee as Girovo shows it. */
  search: (tx: SerializedTransaction) => string;
  nameOf: (tx: SerializedTransaction) => string;
  noName: string;
}): HostContractCandidate[] {
  const q = opts.query.trim().toLowerCase();
  const keys = candidateKeys(opts.txs);
  const day = (tx: SerializedTransaction) => dayKey(tx.entryDate || tx.valueDate);
  return opts.txs
    .map((tx, i) => ({ tx, key: keys[i] }))
    .filter(({ tx }) => Number(tx.amount) !== 0 && !opts.inContract.has(tx))
    .filter(({ tx }) => !q || `${opts.search(tx)} ${tx.purpose ?? ''} ${Math.abs(Number(tx.amount)).toFixed(2).replace('.', ',')}`.toLowerCase().includes(q))
    .sort((a, b) => day(b.tx).localeCompare(day(a.tx)))
    .slice(0, CANDIDATES)
    .map(({ tx, key }) => ({
      id: opts.names.nameOf(key),
      day: day(tx),
      name: line(opts.nameOf(tx) || opts.noName, 120),
      amount: Number(tx.amount),
      currency: tx.currency || 'EUR',
    }));
}

export function readCandidatesAsk(input: unknown): string {
  return plain(input) ? line(input.query, 80) : '';
}

/** The booking a module names, among those it was offered. */
export function candidateNamed(input: unknown, names: BookingNames, txs: readonly SerializedTransaction[]): SerializedTransaction {
  const contract = 'girovo.contracts';
  if (!plain(input) || typeof input.booking !== 'string') return refuse(contract, 'booking: one of the candidates');
  const key = names.keyOf(input.booking);
  const at = key ? candidateKeys(txs).indexOf(key) : -1;
  if (at < 0) throw new AskRefused(`${contract}.unknown`, 'no such booking');
  return txs[at];
}

export function readAdd(input: unknown): { name: string; rhythm: Cadence } {
  const contract = 'girovo.contracts';
  if (!plain(input) || typeof input.name !== 'string' || !(MANUAL_CADENCES as readonly unknown[]).includes(input.rhythm)) {
    return refuse(contract, 'name: a text, rhythm: one of those the preview names');
  }
  return { name: line(input.name, CONTRACT_NAME_MAX), rhythm: input.rhythm as Cadence };
}

// ---------------------------------------------------------------------------
// girovo.storage
// ---------------------------------------------------------------------------

export function readStorageKey(input: unknown): string {
  if (!plain(input) || typeof input.key !== 'string' || !MODULE_KEY.test(input.key)) return refuse('girovo.storage', 'key: a plain name');
  return input.key;
}

export function readStorageValue(input: unknown): string | null {
  const value = plain(input) ? input.value : undefined;
  if (value === null) return null;
  if (typeof value !== 'string') return refuse('girovo.storage', 'value: a text, or null');
  if (value.length > MODULE_DATA_LIMITS.value || textBytes(value) > MODULE_DATA_LIMITS.value) throw new AskRefused('girovo.storage.too-large', 'the value is longer than one may be');
  return value;
}

// ---------------------------------------------------------------------------
// girovo.page layer
// ---------------------------------------------------------------------------

export function readLayerAsk(input: unknown): { title: string; description: string; size: 'sm' | 'md' } {
  if (!plain(input) || !line(input.title, 80)) return refuse('girovo.page', 'title: a text');
  return { title: line(input.title, 80), description: line(input.description, 200), size: input.size === 'md' ? 'md' : 'sm' };
}
