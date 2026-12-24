// The direct debits the bank would still take back (HKDSB, lib/fints-returns.ts).
// Only on request; like any read it may need an approval, which /api/tan-poll
// then continues. What a return has to send back stays here, in the session.

import { body, fail, json, sessionExpired, wrap } from '@/lib/api';
import { lookupBlz } from '@/lib/banks';
import { DirectDebitListInteraction, holdDirectDebits, returnCaps } from '@/lib/fints-returns';
import type { DirectDebitsResponse } from '@/lib/fints-types';
import { msgs } from '@/lib/i18n';
import { bankAnswerText, logResp, tanPayload } from '@/lib/serialize';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = wrap(async (req: Request) => {
  const { sessionId, accountNumber } = await body<{ sessionId: string; accountNumber: string }>(req);
  const s = getSession(sessionId);
  if (!s) return sessionExpired();
  if (!accountNumber) return fail(msgs().transactions.api.noAccount);
  const words = msgs().returns.route;
  if (!returnCaps(s.client.config, accountNumber)) return fail(words.unsupported);

  const bic = lookupBlz(s.client.config.bankId)?.bic || s.meta?.bic || undefined;
  const interaction = new DirectDebitListInteraction(accountNumber, bic);
  const resp = await s.client.startCustomerOrderInteraction(interaction);
  logResp('direct-debits', s, resp);
  if (resp.requiresTan) {
    s.pending = { type: 'directDebits', tanReference: resp.tanReference, accountNumber, segId: interaction.segId };
    return json({ ...tanPayload(resp, s), accountNumber } satisfies DirectDebitsResponse);
  }
  if (!resp.success) return fail(bankAnswerText(resp) || words.listFailed);
  return json({ needsTan: false, accountNumber, ...holdDirectDebits(s, accountNumber, interaction.read) } satisfies DirectDebitsResponse);
});
