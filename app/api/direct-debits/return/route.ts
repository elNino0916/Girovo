// Returning a direct debit (HKDSW, lib/fints-returns.ts): the entry of the last
// list, by its handle, and why. Sent and answered as every order without an
// answer of its own is: lib/order-action.ts.

import { body, fail, sessionExpired, wrap } from '@/lib/api';
import { lookupBlz } from '@/lib/banks';
import { canName, DirectDebitReturnInteraction, returnCaps } from '@/lib/fints-returns';
import type { ReturnReason } from '@/lib/fints-types';
import { msgs } from '@/lib/i18n';
import { runOrderAction } from '@/lib/order-action';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type ReturnBody = { sessionId: string; accountNumber: string; ref: string; reason: ReturnReason };

export const POST = wrap(async (req: Request) => {
  const { sessionId, accountNumber, ref, reason } = await body<ReturnBody>(req);
  const s = getSession(sessionId);
  if (!s) return sessionExpired();
  const words = msgs().returns.route;

  const held = typeof ref === 'string' ? s.directDebits.get(ref) : undefined;
  if (!ref || !held || held.accountNumber !== accountNumber) return fail(words.unknownDebit);
  if (reason !== 'MD01' && reason !== 'MD06') return fail(words.cannotReturn);
  if (!returnCaps(s.client.config, accountNumber)?.return || held.debit.returned || !canName(s.client.config, held.raw)) {
    return fail(words.cannotReturn);
  }

  const bic = lookupBlz(s.client.config.bankId)?.bic || s.meta?.bic || undefined;
  const interaction = new DirectDebitReturnInteraction(accountNumber, held, reason, bic);
  console.log(`[returns] ${interaction.segId} acct=...${String(accountNumber).slice(-4)} reason=${reason}`);
  // A handle names one entry of one read: used once, whatever comes of it.
  s.directDebits.delete(ref);
  return runOrderAction(s, interaction, 'debit-return', accountNumber, { type: 'debitReturn', accountNumber, segId: interaction.segId });
});
