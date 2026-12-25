// Continue the operation that waits for an approval. With an app approval
// (decoupled) the frontend asks repeatedly while the user approves in their
// banking app; with a typed TAN it asks once, with the TAN. Returns the final
// data once the bank confirms the approval.

import { body, fail, json, sessionExpired, wrap } from '@/lib/api';
import { isDefiniteRefusal } from '@/lib/bank-answer';
import {
  accountCurrency, accountsFor, balanceFromStatements, bankAnswerCodes, bankAnswerText, logResp, logStatementDates,
  serializeBalance, serializeNoted, serializePortfolio, serializeTransactions, statementBlocks, tanPayload,
} from '@/lib/serialize';
import { noteDelivery } from '@/lib/history-store';
import { getSession, saveSessionProfile } from '@/lib/session';
import { noteTanMediumAnswer } from '@/lib/tan-media';
import { cleanTan, isPlausibleTan } from '@/lib/tan-entry';
import { msgs } from '@/lib/i18n';
import { PENDING_SEG } from '@/lib/fints-pending';
import { bankAccountOf } from '@/lib/account-key';
import { cardSegment } from '@/lib/fints-cards';
import { cutToAsked, statementFormat } from '@/lib/fints-statements';
import { holdBankOrders, orderCaps } from '@/lib/fints-orders';
import { holdDirectDebits, type ReadDirectDebit } from '@/lib/fints-returns';
import { depotMovesAnswer } from '@/lib/fints-depot-moves';
import { holdMails, type ReadMail } from '@/lib/fints-mailbox';
import { instantOrderIdOf } from '@/lib/fints-sepa';
import type { ClientResponseWithResult, PagedRead, TanPollResponse } from '@/lib/fints-types';
import type { AccountBalanceResponse, ElectronicStatementResponse, PortfolioResponse, StatementResponse } from 'lib-fints';
import { collectStatements, continueStatements, type StatementSeg } from '@/lib/bank-statements';
import { DocError } from '@/lib/doc-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = wrap(async (req: Request) => {
  const { sessionId, tan: typed } = await body<{ sessionId: string; tan?: string }>(req);
  const s = getSession(sessionId);
  if (!s) return sessionExpired();
  if (!s.pending) return fail('Kein offener Vorgang.');

  const pending = s.pending;
  const { type, tanReference } = pending;
  const accountNumber = 'accountNumber' in pending ? pending.accountNumber : undefined;
  // A typed TAN goes to the bank as typed, less the spaces around it; an app
  // approval sends none. What cannot be a TAN (FinTS syntax characters among
  // it) never leaves.
  const tan = typeof typed === 'string' && cleanTan(typed) ? cleanTan(typed) : undefined;
  if (tan !== undefined && !isPlausibleTan(tan)) return fail(msgs().provider.wait.badTan);

  let resp: ClientResponseWithResult;
  try {
    switch (type) {
      case 'sync':
        resp = await s.client.synchronizeWithTan(tanReference!, tan);
        break;
      case 'balance':
        resp = pending.segId
          ? await s.client.continueCustomerInteractionWithTan([pending.segId], tanReference!, tan)
          : await s.client.getAccountBalanceWithTan(tanReference!, tan);
        break;
      case 'portfolio':
        resp = await s.client.getPortfolioWithTan(tanReference!, tan);
        break;
      case 'bankStatements':
        // HKEKA or HKEKP, whichever the read went out as (lib/bank-statements.ts).
        resp = await continueStatements(s, pending.segId, tanReference!, tan);
        break;
      case 'statements':
        // A card's Umsätze went out as DKKKU or HKKKU (lib/fints-cards.ts): its
        // answer, not the dialog's last one, which after these is the end's.
        resp = statementFormat(s.client.config, pending.accountNumber) === 'card'
          ? await s.client.continueCustomerInteractionWithTan(
            [cardSegment(s.client.config, bankAccountOf(s.client.config, pending.accountNumber))!], tanReference!, tan,
          )
          : await s.client.getAccountStatementsWithTan(tanReference!, tan);
        break;
      case 'pending':
        resp = await s.client.continueCustomerInteractionWithTan([PENDING_SEG], tanReference!, tan);
        break;
      case 'transfer':
      case 'bankOrders':
      case 'orderDelete':
      case 'orderPause':
      case 'directDebits':
      case 'debitReturn':
      case 'instantStatus':
      case 'depotMoves':
      case 'mailbox':
      case 'mail':
        resp = await s.client.continueCustomerInteractionWithTan([pending.segId], tanReference!, tan);
        break;
      default:
        return fail('Unbekannter Vorgang.');
    }
  } catch (err) {
    // lib-fints throws this when the bank ended the FinTS dialog between status
    // polls (some banks, e.g. Sparkasse decoupled, close the dialog on each
    // still-pending status response). The library cannot resume such a dialog.
    if (/already ended/i.test((err as Error)?.message || '')) {
      console.log(`[tan-poll] dialog ended between polls (type=${type}). hasEnded=${s.client?.currentDialog?.hasEnded}`);
      s.pending = null;
      const ended: TanPollResponse = { status: 'dialog_ended', type, accountNumber };
      return json(ended);
    }
    throw err;
  }

  logResp('tan-poll', s, resp);
  noteTanMediumAnswer(s, bankAnswerCodes(resp));

  if (resp.requiresTan) {
    // Not approved yet — keep the same reference and ask the client to poll again.
    s.pending = { ...pending, tanReference: resp.tanReference || tanReference };
    // After a typed TAN the bank asks for another one: its new challenge goes along.
    if (tan !== undefined) return json({ status: 'pending', again: tanPayload(resp, s) } satisfies TanPollResponse);
    return json({ status: 'pending' } satisfies TanPollResponse);
  }

  if (!resp.success) {
    // The bank's answer, not a lost connection: it says so explicitly, so the
    // client never has to guess from a status code. Only an answer that
    // refuses and says nothing else is a refusal (lib/bank-answer.ts) — for a
    // transfer that means no money moved, and the client may say so. A dialog
    // abort alone, or an error beside "Auftrag ausgeführt", is 'unclear'.
    s.pending = null;
    const status = isDefiniteRefusal(bankAnswerCodes(resp)) ? 'refused' : 'unclear';
    console.log(`[tan-poll] bank answered with an error (type=${type}): ${status}`);
    return json({
      status, type, accountNumber, bankAnswers: bankAnswerText(resp),
      ...(pending.type === 'transfer' ? instantOrderIdOf(resp, pending.segId) : {}),
    } satisfies TanPollResponse);
  }

  // Approved — deliver the result for whatever was pending.
  s.pending = null;
  s.pinAccepted = true;

  if (type === 'sync') {
    saveSessionProfile(s); // remember the device now that we hold a systemId + UPD
    return json({
      status: 'done', kind: 'accounts',
      accounts: accountsFor(s), deviceSaved: s.deviceSaved || false,
    } satisfies TanPollResponse);
  }
  if (type === 'balance') {
    return json({
      status: 'done', kind: 'balance', accountNumber,
      balance: serializeBalance((resp as AccountBalanceResponse).balance),
    } satisfies TanPollResponse);
  }
  if (type === 'bankStatements') {
    // The approved read, then the statements the bank has waiting behind it.
    try {
      const got = await collectStatements(s, accountNumber!, resp as ElectronicStatementResponse, (pending as { segId?: StatementSeg }).segId ?? 'HKEKA');
      return json({ status: 'done', kind: 'bankStatements', accountNumber, ...got } satisfies TanPollResponse);
    } catch (err) {
      if (err instanceof DocError) return fail(err.message, err.status);
      throw err;
    }
  }
  if (type === 'portfolio') {
    return json({
      status: 'done', kind: 'portfolio', accountNumber,
      portfolio: serializePortfolio(resp as PortfolioResponse, accountCurrency(s, accountNumber!)),
    } satisfies TanPollResponse);
  }
  if (pending.type === 'statements') {
    const statements = (resp as StatementResponse).statements;
    logStatementDates(accountNumber!, statements);
    // A card's answer reaches past the asked end: cut to it (as app/api/transactions).
    const { transactions, blocks } = cutToAsked(
      statementFormat(s.client.config, pending.accountNumber), pending.asked,
      serializeTransactions(statements), statementBlocks(statements),
    );
    // As app/api/transactions: kept on this computer if the vault says so,
    // for the days the approved request asked for.
    noteDelivery(s, pending.accountNumber, pending.asked, transactions, blocks);
    return json({
      status: 'done', kind: 'statements', accountNumber,
      transactions,
      balance: balanceFromStatements(statements),
      blocks,
      // The approval continued lib/fints-statements.ts' interaction, which
      // kept the Vormerkposten of this answer too.
      pending: serializeNoted(s, accountNumber!, resp.notedStatements),
    } satisfies TanPollResponse);
  }
  if (type === 'pending') {
    return json({
      status: 'done', kind: 'pending', accountNumber,
      pending: serializeTransactions(resp.pendingStatements, accountCurrency(s, accountNumber!)),
    } satisfies TanPollResponse);
  }
  if (pending.type === 'bankOrders') {
    // The list interaction gathered every round of the approved read (lib/fints-orders.ts).
    const caps = orderCaps(s.client.config, pending.accountNumber)[pending.kind];
    const read = resp.bankOrders ?? { orders: [], complete: false, unreadable: 0 };
    return json({
      status: 'done', kind: 'bankOrders', accountNumber,
      ...holdBankOrders(s, pending.accountNumber, pending.kind, read, !!caps?.remove, !!caps?.change, !!(caps && 'pause' in caps && caps.pause)),
    } satisfies TanPollResponse);
  }
  if (pending.type === 'orderDelete') {
    return json({ status: 'done', kind: 'orderDeleted', accountNumber, bankAnswers: bankAnswerText(resp) } satisfies TanPollResponse);
  }
  if (pending.type === 'orderPause') {
    return json({ status: 'done', kind: 'orderPaused', accountNumber, bankAnswers: bankAnswerText(resp) } satisfies TanPollResponse);
  }
  if (pending.type === 'debitReturn') {
    return json({ status: 'done', kind: 'debitReturned', accountNumber, bankAnswers: bankAnswerText(resp) } satisfies TanPollResponse);
  }
  // The lists the bank may send in parts: every round is in the read the answer carries (lib/fints-paged.ts).
  const paged = <T,>() => (resp.paged ?? { items: [], complete: false, unreadable: 0 }) as PagedRead<T>;
  if (pending.type === 'directDebits') {
    return json({
      status: 'done', kind: 'directDebits', accountNumber,
      ...holdDirectDebits(s, pending.accountNumber, paged<ReadDirectDebit>()),
    } satisfies TanPollResponse);
  }
  if (pending.type === 'depotMoves') {
    return json({
      status: 'done', kind: 'depotMoves', accountNumber, ...depotMovesAnswer(paged<string>(), pending.from),
    } satisfies TanPollResponse);
  }
  if (pending.type === 'mailbox') {
    return json({ status: 'done', kind: 'mailbox', accountNumber, ...holdMails(s, paged<ReadMail>(), resp.bankAnswers) } satisfies TanPollResponse);
  }
  if (pending.type === 'mail') {
    return json({ status: 'done', kind: 'mail', accountNumber, documents: resp.mailDocuments ?? [] } satisfies TanPollResponse);
  }
  if (pending.type === 'instantStatus') {
    return json({
      status: 'done', kind: 'instantStatus', accountNumber,
      outcome: resp.instantOutcome ?? 'unknown', bankAnswers: bankAnswerText(resp),
    } satisfies TanPollResponse);
  }
  return json({
    status: 'done', kind: 'transfer', accountNumber,
    transferResult: resp.transferResult || null,
    bankAnswers: bankAnswerText(resp),
  } satisfies TanPollResponse);
});
