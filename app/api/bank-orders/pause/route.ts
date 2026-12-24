// Pausing one of the bank's Daueraufträge (HKCDU, lib/fints-orders.ts): it
// keeps its place in the list and skips the executions in the days named.
// Named by the last read's handle, as for a deletion.

import { body, fail, sessionExpired, wrap } from '@/lib/api';
import { lookupBlz } from '@/lib/banks';
import { BankOrderPauseInteraction, orderCaps, stillPaused } from '@/lib/fints-orders';
import { isoDate } from '@/lib/format';
import { msgs } from '@/lib/i18n';
import { runOrderAction } from '@/lib/order-action';
import { pauseAsSent, pauseProblems, type PauseWish } from '@/lib/order-schedule';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type PauseBody = { sessionId: string; accountNumber: string; ref: string; from: string; to?: string | null; count?: number | null };

export const POST = wrap(async (req: Request) => {
  const { sessionId, accountNumber, ref, from, to, count } = await body<PauseBody>(req);
  const s = getSession(sessionId);
  if (!s) return sessionExpired();
  const words = msgs().orders;

  const held = typeof ref === 'string' ? s.bankOrders.get(ref) : undefined;
  if (!ref || !held || held.accountNumber !== accountNumber) return fail(words.route.unknownOrder);
  const rules = orderCaps(s.client.config, accountNumber).standing?.pause;
  const { schedule, pausable } = held.order;
  if (!rules || !pausable || schedule?.kind !== 'standing' || stillPaused(held.order)) return fail(words.route.cannotPause);

  const wish: PauseWish = rules.by === 'count' ? { from: from ?? '', count } : { from: from ?? '', to };
  const problems = pauseProblems(schedule, wish, rules, isoDate(new Date()));
  const problem = problems.from ?? problems.end;
  if (problem) return fail(words.pause.problem[problem]);

  const debtorBic = lookupBlz(s.client.config.bankId)?.bic || s.meta?.bic || undefined;
  const interaction = new BankOrderPauseInteraction(accountNumber, held, pauseAsSent(schedule, wish), debtorBic);
  console.log(`[orders] ${interaction.segId} acct=...${String(accountNumber).slice(-4)} orderId=${held.order.orderId ? 'yes' : 'no'}`);
  // A handle names one order of one read: used once, whatever comes of it.
  s.bankOrders.delete(ref);
  return runOrderAction(s, interaction, 'order-pause', accountNumber, { type: 'orderPause', accountNumber, segId: interaction.segId });
});
