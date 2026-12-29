// A bank's CSV export, read into rows.
//
// The German banks' layouts: Sparkasse ("CSV-CAMT"), the Volksbanken and
// Raiffeisenbanken (Atruvia), and those that write Buchung/Valuta/Betrag
// much alike (ING, DKB, Commerzbank, comdirect, Postbank), found by the
// header's words and never by the bank's name, and Girovo's own export
// (lib/csv.ts) in either language.
//
// This file lies twice, the same but for the import below. In the module
// that offers the contract bookings.files (GirovoModules,
// modules/girovo-import-export/src/csv-read.ts) it is what the desktop reads
// with. In Girovo (lib/csv-read.ts) it serves where there are no modules.
// A bank that changes its export is answered in the module, by a new version
// of it, and the change is copied over.
//
// Pure: no import but the contract's types.

import type { FileBooking } from './contracts/bookings-files.ts';

/** What a CSV holds, as the contract hands it over. */
export type CsvFile = { format: 'csv'; bookings: FileBooking[]; account: string | null; skipped: number };


/** One CSV line into cells: RFC 4180 quoting, the separator given. */
function cells(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((c) => c.trim());
}

/** The file's lines, a quoted cell's line breaks kept inside it. */
function lines(text: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (const ch of text.replace(/^﻿/, '')) {
    if (ch === '"') quoted = !quoted;
    if (!quoted && (ch === '\n' || ch === '\r')) {
      if (cur.trim()) out.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

/** A header word reduced to what tells it apart: "Beguenstigter/Zahlungspflichtiger" → "beguenstigterzahlungspflichtiger". */
const fold = (s: string) =>
  s.toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/\(.*?\)/g, '')
    .replace(/[^a-z0-9]/g, '');

type Column =
  | 'entryDate' | 'valueDate' | 'name' | 'payer' | 'payee' | 'iban' | 'bic' | 'bookingText' | 'purpose' | 'amount' | 'debit'
  | 'credit' | 'sign' | 'currency' | 'creditorId' | 'mandate' | 'e2e' | 'account' | 'status' | 'ultimate';

// The header words as fold() leaves them. Girovo's own export is among them in
// both languages (lib/i18n/messages/transactions.ts csv.columns): a column
// renamed there needs its word here, and the round trip in the tests says so.
// i18n-data-start — the words banks write in their export's header row, matched, never shown
const COLUMNS: Record<Column, string[]> = {
  entryDate: ['buchungstag', 'buchungsdatum', 'buchung', 'datum', 'bookingdate', 'date'],
  valueDate: ['valutadatum', 'valuta', 'wertstellung', 'wertstellungsdatum', 'wertstellungstag', 'valuedate'],
  // One column for the other side, whichever way the money went.
  name: [
    'beguenstigterzahlungspflichtiger', 'namezahlungsbeteiligter', 'auftraggeberempfaenger', 'auftraggeberbeguenstigter',
    'counterpartyname', 'name',
  ],
  // A column each for who paid and who was paid (DKB: "Zahlungspflichtige*r", "Zahlungsempfänger*in"):
  // one of the two is the account holder, by the booking's sign. The gender form as genderless() leaves it.
  payer: ['zahlungspflichtiger', 'auftraggeber'],
  payee: ['zahlungsempfaenger', 'empfaenger', 'beguenstigter'],
  iban: ['kontonummeriban', 'ibanzahlungsbeteiligter', 'counterpartyiban', 'iban', 'kontonummer', 'gegenkonto'],
  bic: ['bic', 'bicswiftcode', 'biczahlungsbeteiligter', 'counterpartybic', 'bankleitzahl'],
  bookingText: ['buchungstext', 'umsatztyp', 'vorgang', 'umsatzart', 'transactiontype', 'bookingtext'],
  purpose: ['verwendungszweck', 'purpose', 'paymentreference', 'beschreibung'],
  amount: ['betrag', 'umsatz', 'betrageur', 'amount', 'umsatzineur'],
  debit: ['soll', 'ausgang', 'belastung'],
  credit: ['haben', 'eingang', 'gutschrift'],
  sign: ['sollhaben', 'sh'],
  currency: ['waehrung', 'currency'],
  creditorId: ['glaeubigerid', 'glaeubigeridentifikation', 'creditorid'],
  mandate: ['mandatsreferenz', 'mandatereference'],
  e2e: ['kundenreferenz', 'endtoendreferenz', 'kundenreferenzendtoend', 'customerreference', 'e2ereference'],
  account: ['auftragskonto', 'ibanauftragskonto', 'accountiban', 'kontonummerauftragskonto'],
  status: ['status', 'info'],
  ultimate: ['abweichenderempfaengerauftraggeber', 'ultimaterecipientpayer', 'ultimatepayeepayer'],
};
// i18n-data-end

/**
 * A payer's or payee's header without its gender form, folded: "Zahlungspflichtige*r",
 * "Zahlungspflichtige:r", "Zahlungspflichtige/-r", "Zahlungspflichtige(r)" and
 * "Zahlungspflichtiger/Zahlungspflichtige" are all "zahlungspflichtiger";
 * "Zahlungsempfänger*in", "ZahlungsempfängerIn" and "Zahlungsempfänger/Zahlungsempfängerin"
 * all "zahlungsempfaenger". Banks change the mark, not the word.
 */
function genderless(header: string): string {
  // "(r)", "(in)": an ending in brackets is part of the word; fold() drops any other bracket with what it holds.
  const forms = header.replace(/\((r|n|in|innen)\)/gi, '$1').split('/').map(fold).filter(Boolean);
  const stem = (f: string) => f
    .replace(/^zahlungspflichtige[rn]?(in)?$/, 'zahlungspflichtiger')
    .replace(/^(zahlungsempfaenger|empfaenger|auftraggeber)(in|innen)?$/, '$1')
    .replace(/^beguenstigte[rn]?$/, 'beguenstigter');
  // "…/r", "…/in", "…/-in": the ending alone after the slash belongs to the word before it.
  const joined: string[] = [];
  for (const f of forms) {
    if (joined.length && /^(r|n|in|innen)$/.test(f)) joined[joined.length - 1] += f;
    else joined.push(f);
  }
  const stems = [...new Set(joined.map(stem))];
  return stems.length === 1 ? stems[0] : '';
}

/** Which column of `header` holds what: the first exact match per role, in the order the roles are tried. */
function mapColumns(header: string[]): Partial<Record<Column, number>> {
  const folded = header.map(fold);
  const parties = header.map(genderless);
  const out: Partial<Record<Column, number>> = {};
  const taken = new Set<number>();
  // Most specific first, so "IBAN Auftragskonto" is the account, not the counterparty's IBAN.
  const order: Column[] = ['account', 'ultimate', 'valueDate', 'entryDate', 'payer', 'payee', 'name', 'iban', 'bic', 'bookingText',
    'purpose', 'creditorId', 'mandate', 'e2e', 'sign', 'amount', 'debit', 'credit', 'currency', 'status'];
  for (const col of order) {
    const heads = col === 'payer' || col === 'payee' ? parties : folded;
    for (const word of COLUMNS[col]) {
      const at = heads.findIndex((h, i) => h === word && !taken.has(i));
      if (at >= 0) {
        out[col] = at;
        taken.add(at);
        break;
      }
    }
  }
  // One of the two alone is the other side's name whichever way the money
  // went; a bare "Name" beside it says less.
  if ((out.payer == null) !== (out.payee == null)) {
    if (out.name == null || folded[out.name] === 'name') out.name = out.payee ?? out.payer;
    delete out.payer;
    delete out.payee;
  }
  return out;
}

/** The columns that hold an identifier, never prose: an IBAN or account number, a BIC, a Gläubiger-ID, a reference. */
const ID_COLUMNS: ReadonlySet<Column> = new Set<Column>(['iban', 'bic', 'creditorId', 'mandate', 'e2e', 'account']);

/**
 * A cell without what a file made for Excel wraps around its text — one
 * wrapper at most, so what was under it comes back as it was:
 *   - ="000123", the text formula that keeps an identifier's zeros and long
 *     digits (Girovo's own export writes it: lib/csv.ts csvIdCell). Written
 *     bare between the separators its quotes are gone by here, and =000123
 *     is left: in an identifier's column that "=" is the wrapper too. In a
 *     name or a purpose a bare "=" is the bank's text and stays.
 *   - a leading apostrophe in front of = + - @, which makes Excel show a text
 *     that starts like a formula as text (csvTextCell). Any other apostrophe
 *     is the text's own ("'s-Hertogenbosch").
 */
function excelText(cell: string, id: boolean): string {
  const formula = /^="(.*)"$/.exec(cell);
  if (formula) return formula[1];
  if (id && /^=[A-Za-z0-9]/.test(cell)) return cell.slice(1);
  return /^'[=+\-@]/.test(cell) ? cell.slice(1) : cell;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** "03.11.2025", "3.11.25", "2025-11-03", "03/11/2025" → "2025-11-03"; '' for anything else. */
export function readDate(s: string): string {
  const v = String(s ?? '').trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = /^(\d{1,2})[./](\d{1,2})[./](\d{2}|\d{4})$/.exec(v);
  if (!m) return '';
  const year = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
  const d = new Date(year, Number(m[2]) - 1, Number(m[1]));
  if (d.getDate() !== Number(m[1]) || d.getMonth() !== Number(m[2]) - 1) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/**
 * An amount as a bank's export writes it: "-1.234,56", "1234,56-", "+12,99",
 * "−12,99", "1,234.56", "12.99 €". Null for anything that is not one.
 */
export function readAmount(s: string): number | null {
  let v = String(s ?? '').replace(/\s|€|EUR/gi, '').replace(/[−–]/g, '-');
  if (!v) return null;
  let sign = 1;
  if (v.endsWith('-')) {
    sign = -1;
    v = v.slice(0, -1);
  }
  if (v.startsWith('-')) {
    sign = -sign;
    v = v.slice(1);
  } else if (v.startsWith('+')) v = v.slice(1);
  if (!/^[\d.,']+$/.test(v)) return null;
  // With both marks, the later one is the decimal mark. With one kind, it is
  // decimal when it occurs once with at most two digits after it ("12,5",
  // "12.99"); otherwise it groups thousands ("1.234", "1,234,567").
  const comma = v.lastIndexOf(',');
  const dot = v.lastIndexOf('.');
  const lone = (mark: string, at: number) => v.indexOf(mark) === at && v.length - at - 1 <= 2;
  const decimal = comma >= 0 && dot >= 0
    ? (comma > dot ? ',' : '.')
    : comma >= 0 ? (lone(',', comma) ? ',' : '') : dot >= 0 ? (lone('.', dot) ? '.' : '') : '';
  const plain = decimal
    ? v.replace(decimal === ',' ? /[.']/g : /[,']/g, '').replace(decimal, '.')
    : v.replace(/[.,']/g, '');
  const n = Number(plain);
  return Number.isFinite(n) ? sign * Math.round(n * 100) / 100 : null;
}

/** The separator a CSV uses: the one its header line has most of. */
function separatorOf(line: string): string {
  const counts = [';', ',', '\t'].map((sep) => [sep, line.split(sep).length] as const);
  return counts.sort((a, b) => b[1] - a[1])[0][0];
}

/**
 * Reads a bank's CSV export. The header is the first line that names a date
 * and an amount (banks put an account summary above it); every line after it
 * with a valid day and amount is a booking. A row the file marks as not booked
 * ("vorgemerkt", "noch nicht gebucht", "Umsatz vorgemerkt") is left out:
 * the history keeps booked Umsätze only. Every text is as the file has it:
 * the caller cleans and bounds it.
 */
export function readCsv(text: string): CsvFile {
  const all = lines(text);
  let headerAt = -1;
  let sep = ';';
  let map: Partial<Record<Column, number>> = {};
  for (let i = 0; i < Math.min(all.length, 40); i++) {
    const candidate = separatorOf(all[i]);
    const m = mapColumns(cells(all[i], candidate));
    if (m.entryDate != null && (m.amount != null || (m.debit != null && m.credit != null))) {
      headerAt = i;
      sep = candidate;
      map = m;
      break;
    }
  }
  if (headerAt < 0) return { format: 'csv', bookings: [], account: null, skipped: 0 };

  // An account summary above the header: "Kontonummer:;DE12…" (ING, DKB).
  let account: string | null = null;
  for (const line of all.slice(0, headerAt)) {
    const c = cells(line, sep);
    const iban = c.map((x) => x.replace(/\s+/g, '').toUpperCase()).find((x) => /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(x));
    if (iban) {
      account = iban;
      break;
    }
  }

  const bookings: FileBooking[] = [];
  let skipped = 0;
  const get = (row: string[], col: Column) => excelText(map[col] != null ? row[map[col]!] ?? '' : '', ID_COLUMNS.has(col));
  const paired = map.payer != null && map.payee != null;
  for (const line of all.slice(headerAt + 1)) {
    const row = cells(line, sep);
    const entry = readDate(get(row, 'entryDate')) || readDate(get(row, 'valueDate'));
    const value = readDate(get(row, 'valueDate')) || entry;
    let amount = map.amount != null ? readAmount(get(row, 'amount')) : null;
    if (amount == null && map.debit != null && map.credit != null) {
      const debit = readAmount(get(row, 'debit'));
      const credit = readAmount(get(row, 'credit'));
      amount = debit ? -Math.abs(debit) : credit ? Math.abs(credit) : debit === 0 || credit === 0 ? 0 : null;
    }
    const sign = get(row, 'sign').trim().toUpperCase();
    if (amount != null && (sign === 'S' || sign === 'SOLL')) amount = -Math.abs(amount);
    const status = fold(get(row, 'status'));
    if (!entry || amount == null || /vorgemerkt|nichtgebucht|pending|notbooked|notyetbooked/.test(status)) {
      skipped++;
      continue;
    }
    if (!account) {
      const own = get(row, 'account').replace(/\s+/g, '').toUpperCase();
      if (own) account = own;
    }
    const currency = get(row, 'currency').trim().toUpperCase();
    bookings.push({
      entryDate: entry,
      valueDate: value,
      amount,
      currency: /^[A-Z]{3}$/.test(currency) ? currency : 'EUR',
      purpose: get(row, 'purpose'),
      bookingText: get(row, 'bookingText'),
      // The payer of money that came in, the payee of money that went out — the other one is the account holder.
      remoteName: (paired ? get(row, amount > 0 ? 'payer' : 'payee') : '') || get(row, 'name'),
      remoteIban: get(row, 'iban').replace(/\s+/g, ''),
      remoteBic: get(row, 'bic').replace(/\s+/g, ''),
      creditorId: get(row, 'creditorId'),
      ultimateName: get(row, 'ultimate'),
      e2eReference: get(row, 'e2e'),
      mandateReference: get(row, 'mandate'),
    });
  }
  return { format: 'csv', bookings, account, skipped };
}
