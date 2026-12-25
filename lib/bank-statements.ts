// The bank's own Kontoauszüge over FinTS: fetched, and kept as they arrive
// (lib/doc-store.ts keepStatements). Over HKEKA where the account offers it —
// the PDF format where the bank does — and over HKEKP ("Kontoauszug im
// PDF-Format", lib/fints-statement-pdf.ts) where that is all it offers, or the
// only one of the two with a PDF: some Sparkassen name nothing but MT940 for
// HKEKA. Both answers come in one shape.
//
// The bank hands out one statement per request and says when another is
// waiting (an Aufsetzpunkt, `nextOffset`). After the approval the rest come
// in the same dialog without one; should the bank ask again part-way, the
// read stops there and says that more are waiting — another read fetches
// them. Nothing is acknowledged to the bank (no receipt is sent), so a bank
// that wants one keeps offering the statement: nothing is lost on its side.
//
// That request brings only statements nobody has fetched yet, and one opened
// in the online banking counts as fetched. The others are then asked for by
// number and year, from the bank's overview (lib/fints-statement-list.ts).

import { StatementFormat, type ElectronicStatement, type ElectronicStatementOptions, type ElectronicStatementResponse } from 'lib-fints';
import type { BankStatementsAnswer, ClientResponseWithResult, PagedRead } from './fints-types';
import { bankAccountOf } from './account-key.ts';
import { keepStatements, listDocs } from './doc-store.ts';
import { STATEMENT_LIST_SEG, StatementListInteraction, type ListedStatement } from './fints-statement-list.ts';
import { PDF_STATEMENT_SEG, PdfStatementInteraction } from './fints-statement-pdf.ts';
import type { Session } from './session';

/** The two ways a bank hands out its Kontoauszüge. */
export type StatementSeg = 'HKEKA' | typeof PDF_STATEMENT_SEG;

/** How this account's statements are fetched: HKEKA, unless the bank names no PDF for it and the account offers HKEKP; null for neither. */
export function statementSeg(s: Session, accountNumber: string): StatementSeg | null {
  const config = s.client.config;
  const account = bankAccountOf(config, accountNumber);
  const hkeka = config.isAccountTransactionSupported(account, 'HKEKA');
  const hkekp = config.isAccountTransactionSupported(account, PDF_STATEMENT_SEG);
  const formats = config.getTransactionParameters<{ supportedFormats?: string[] }>('HKEKA')?.supportedFormats;
  if (hkeka && !(hkekp && formats?.length && !formats.includes(StatementFormat.PDF))) return 'HKEKA';
  return hkekp ? PDF_STATEMENT_SEG : null;
}

/** One request for the account's waiting statements, from `offset` on, or for one by number — each a dialog of its own, as lib-fints runs HKEKA. */
export async function requestStatements(
  s: Session, accountNumber: string, seg: StatementSeg, offset?: string, one?: ListedStatement,
): Promise<ElectronicStatementResponse> {
  if (seg === 'HKEKA') return s.client.getElectronicStatements(bankAccountOf(s.client.config, accountNumber), { ...statementOptions(s), offset, ...one });
  return (await s.client.startCustomerOrderInteraction(new PdfStatementInteraction(accountNumber, { offset, ...one }))) as ElectronicStatementResponse;
}

/** The answer after the approval of a statement request. */
export async function continueStatements(
  s: Session, seg: StatementSeg, tanReference: string, tan?: string,
): Promise<ElectronicStatementResponse> {
  if (seg === 'HKEKA') return s.client.getElectronicStatementsWithTan(tanReference, tan);
  return (await s.client.continueCustomerInteractionWithTan([seg], tanReference, tan)) as ElectronicStatementResponse;
}

/** Requests after the first in one read, at most. */
export const STATEMENT_ROUNDS = 36;

/** Statements asked for by number in one read, at most: each is a dialog of its own. */
export const NUMBERED_MAX = 24;
/** Refused or empty answers in a row after which the bank is not asked for more. */
const NUMBERED_MISSES = 2;

/** Whether single statements can be asked for by number, without an approval for each. */
export function canAskByNumber(s: Session, seg: StatementSeg): boolean {
  const config = s.client.config;
  if (!config.isTransactionSupported(STATEMENT_LIST_SEG)) return false;
  if (seg === 'HKEKA') {
    // The year is there from version 3 on; without it a number could mean any year's.
    if ((config.getMaxSupportedTransactionVersion('HKEKA') ?? 0) < 3) return false;
    if (config.getTransactionParameters<{ indexAllowed?: boolean }>('HKEKA')?.indexAllowed === false) return false;
  }
  const tans = config.bankingInformation?.bpd?.allowedTransactions ?? [];
  return !tans.some((t) => (t.transId === seg || t.transId === STATEMENT_LIST_SEG) && t.tanRequired);
}

/**
 * The statements of the bank's overview that are not kept yet, newest first,
 * each asked for by number. Never fails the read it follows: what the waiting
 * ones brought stays. `missed`: listed, but not handed out.
 */
async function collectByNumber(
  s: Session, accountNumber: string, seg: StatementSeg, got: readonly ElectronicStatement[],
): Promise<{ statements: ElectronicStatement[]; more: boolean; missed: number }> {
  const statements: ElectronicStatement[] = [];
  let wanted: ListedStatement[] = [];
  let misses = 0;
  let asked = 0;
  try {
    if (!canAskByNumber(s, seg)) {
      console.log('[bank-statements] no overview or no request by number at this bank');
      return { statements, more: false, missed: 0 };
    }
    const resp = await s.client.startCustomerOrderInteraction(new StatementListInteraction(accountNumber)) as ClientResponseWithResult;
    const read = resp.paged as PagedRead<ListedStatement> | undefined;
    const codes = (resp.bankAnswers ?? []).map((a) => a.code).join(',');
    console.log(`[bank-statements] ${STATEMENT_LIST_SEG} listed=${read?.items.length ?? 0} unreadable=${read?.unreadable ?? 0} tan=${resp.requiresTan} codes=${codes}`);
    if (!resp.success || resp.requiresTan || !read) return { statements, more: false, missed: 0 };
    const keyOf = (x: { number?: number | null; year?: number | null }) => `${x.year}/${x.number}`;
    const have = new Set([
      ...(await listDocs(s)).docs.filter((d) => d.kind === 'statement' && d.accountNumber === accountNumber).map(keyOf),
      ...got.map(keyOf),
    ]);
    wanted = [...new Map(read.items.map((x) => [keyOf(x), x])).values()]
      .filter((x) => !have.has(keyOf(x)))
      .sort((a, b) => b.year - a.year || b.number - a.number);
    for (const one of wanted.slice(0, NUMBERED_MAX)) {
      const answer = await requestStatements(s, accountNumber, seg, undefined, one);
      asked++;
      // An approval here would mean one per statement: left alone.
      if (answer.requiresTan) { misses = NUMBERED_MISSES; break; }
      const docs = answer.success ? (answer.statements ?? []).filter((st) => st.document?.length) : [];
      if (docs.length) {
        misses = 0;
        // Older versions of the answer do not say which one it is; the request did.
        statements.push(...docs.map((st) => ({ ...st, number: st.number ?? one.number, year: st.year ?? one.year })));
      } else if (++misses >= NUMBERED_MISSES) break;
    }
  } catch (err) {
    misses = NUMBERED_MISSES;
    console.warn('[bank-statements] by number stopped:', (err as Error)?.name ?? 'error');
  }
  const stopped = misses >= NUMBERED_MISSES;
  console.log(`[bank-statements] by number wanted=${wanted.length} asked=${asked} received=${statements.length}`);
  return {
    statements,
    more: !stopped && wanted.length > NUMBERED_MAX,
    missed: Math.max(0, (stopped ? wanted.length : Math.min(wanted.length, NUMBERED_MAX)) - statements.length),
  };
}

/** PDF where the bank offers it, else the bank's first format (lib-fints' default). */
export function statementOptions(s: Session): ElectronicStatementOptions {
  const params = s.client.config.getTransactionParameters<{ supportedFormats?: string[] }>('HKEKA');
  return params?.supportedFormats?.includes(StatementFormat.PDF) ? { format: StatementFormat.PDF } : {};
}

/** Collects the statements the bank has waiting after `first`, and keeps the new ones. */
export async function collectStatements(
  s: Session, accountNumber: string, first: ElectronicStatementResponse, seg: StatementSeg = 'HKEKA',
): Promise<BankStatementsAnswer> {
  const all: ElectronicStatement[] = [];
  let resp = first;
  let more = false;
  for (let round = 0; ; round++) {
    all.push(...(resp.statements ?? []));
    if (!resp.nextOffset) break;
    if (round >= STATEMENT_ROUNDS) { more = true; break; }
    const next = await requestStatements(s, accountNumber, seg, resp.nextOffset);
    if (next.requiresTan || !next.success) { more = true; break; }
    resp = next;
  }
  let missed = 0;
  if (!more) {
    const older = await collectByNumber(s, accountNumber, seg, all);
    all.push(...older.statements);
    ({ more, missed } = older);
  }
  const kept = await keepStatements(s, accountNumber, all);
  console.log(`[bank-statements] ${seg} received=${all.length} new=${kept.added.length} more=${more} missed=${missed} held=${kept.held}`);
  return { received: all.length, added: kept.added.length, more, missed, held: kept.held };
}
