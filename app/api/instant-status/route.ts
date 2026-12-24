// What became of an Echtzeitüberweisung (HKIPS, lib/fints-instant-status.ts),
// asked under the Auftragsidentifikation the bank gave it. A read: it moves
// nothing, and asking twice does no harm.

import { body, fail, json, sessionExpired, wrap } from '@/lib/api';
import { lookupBlz } from '@/lib/banks';
import { canAskInstant, InstantStatusInteraction } from '@/lib/fints-instant-status';
import type { InstantStatusResponse } from '@/lib/fints-types';
import { msgs } from '@/lib/i18n';
import { bankAnswerText, logResp, tanPayload } from '@/lib/serialize';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = wrap(async (req: Request) => {
  const { sessionId, accountNumber, orderId } = await body<{ sessionId: string; accountNumber: string; orderId: string }>(req);
  const s = getSession(sessionId);
  if (!s) return sessionExpired();
  if (!accountNumber) return fail(msgs().transactions.api.noAccount);
  const words = msgs().transfer.instantStatus;
  const id = typeof orderId === 'string' ? orderId.trim() : '';
  if (!/^[\x20-\x7e\u00a0-\u00ff]{1,99}$/.test(id) || !canAskInstant(s.client.config, accountNumber)) return fail(words.unsupported);

  const bic = lookupBlz(s.client.config.bankId)?.bic || s.meta?.bic || undefined;
  const interaction = new InstantStatusInteraction(accountNumber, id, bic);
  const resp = await s.client.startCustomerOrderInteraction(interaction);
  logResp('instant-status', s, resp);
  if (resp.requiresTan) {
    s.pending = { type: 'instantStatus', tanReference: resp.tanReference, accountNumber, segId: interaction.segId };
    return json({ ...tanPayload(resp, s), accountNumber } satisfies InstantStatusResponse);
  }
  if (!resp.success) return fail(bankAnswerText(resp) || words.failed);
  return json({
    needsTan: false, accountNumber, outcome: resp.instantOutcome ?? 'unknown', bankAnswers: bankAnswerText(resp),
  } satisfies InstantStatusResponse);
});
