// Fetch current balance (Kontostand) for one account.

import { bankAccountOf } from '@/lib/account-key';
import { body, fail, json, sessionExpired, wrap } from '@/lib/api';
import { bankAnswerText, serializeBalance, tanPayload } from '@/lib/serialize';
import { CARD_BALANCE_SEG, CardBalanceInteraction } from '@/lib/fints-cards';
import { getSession, notePinAnswer } from '@/lib/session';
import type { AccountBalanceResponse } from 'lib-fints';
import type { BalanceResponse } from '@/lib/fints-types';
import { msgs } from '@/lib/i18n';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type BalanceBody = { sessionId: string; accountNumber: string };

export const POST = wrap(async (req: Request) => {
  const { sessionId, accountNumber } = await body<BalanceBody>(req);
  const s = getSession(sessionId);
  if (!s) return sessionExpired();
  if (!accountNumber) return fail(msgs().transactions.api.noAccount);

  const account = bankAccountOf(s.client.config, accountNumber);
  // A credit card without HKSAL may have a balance request of its own (lib/fints-cards.ts).
  const card = !s.client.config.isAccountTransactionSupported(account, 'HKSAL')
    && s.client.config.isAccountTransactionSupported(account, CARD_BALANCE_SEG);
  const resp = card
    ? (await s.client.startCustomerOrderInteraction(new CardBalanceInteraction(accountNumber))) as AccountBalanceResponse
    : await s.client.getAccountBalance(account);
  if (resp.requiresTan) {
    s.pinAccepted = true;
    s.pending = { type: 'balance', tanReference: resp.tanReference, accountNumber, ...(card ? { segId: CARD_BALANCE_SEG } : {}) };
    return json({ ...tanPayload(resp, s), accountNumber } satisfies BalanceResponse);
  }
  if (!resp.success) {
    const answer = bankAnswerText(resp);
    // A PIN the bank turns down now is not kept anywhere from here on (Session.pinAccepted).
    notePinAnswer(s, answer);
    return fail(answer || msgs().transactions.api.balanceFailed);
  }
  s.pinAccepted = true;
  return json({
    needsTan: false, accountNumber, balance: serializeBalance(resp.balance),
  } satisfies BalanceResponse);
});
