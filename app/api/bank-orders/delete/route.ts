// Deleting one of the bank's Daueraufträge or terminierten Überweisungen
// (HKCDL / HKCSL, lib/fints-orders.ts). The browser names the order by the
// handle the last read gave it; the bank's own pain message and details,
// which the deletion sends back, never left the server.
//
// Sent and answered as every such order is: lib/order-action.ts.

import { body, fail, sessionExpired, wrap } from '@/lib/api';
import { lookupBlz } from '@/lib/banks';
import { msgs } from '@/lib/i18n';
import { BankOrderDeleteInteraction, orderCaps } from '@/lib/fints-orders';
import { runOrderAction } from '@/lib/order-action';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type DeleteBody = { sessionId: string; accountNumber: string; ref: string };

export const POST = wrap(async (req: Request) => {
  const { sessionId, accountNumber, ref } = await body<DeleteBody>(req);
  const s = getSession(sessionId);
  if (!s) return sessionExpired();
  const words = msgs().orders.route;

  const held = typeof ref === 'string' ? s.bankOrders.get(ref) : undefined;
  if (!held || held.accountNumber !== accountNumber) return fail(words.unknownOrder);
  const caps = orderCaps(s.client.config, accountNumber)[held.kind];
  if (!caps?.remove || !held.order.deletable) return fail(words.unsupported(held.kind));

  const debtorBic = lookupBlz(s.client.config.bankId)?.bic || s.meta?.bic || undefined;
  const interaction = new BankOrderDeleteInteraction(accountNumber, held, debtorBic);
  console.log(`[orders] ${interaction.segId} acct=...${String(accountNumber).slice(-4)} orderId=${held.order.orderId ? 'yes' : 'no'}`);
  // A handle names one order of one read: used once, whatever comes of it.
  s.bankOrders.delete(ref as string);
  return runOrderAction(s, interaction, 'order-delete', accountNumber, {
    type: 'orderDelete', accountNumber, segId: interaction.segId, ref: ref as string,
  });
});
