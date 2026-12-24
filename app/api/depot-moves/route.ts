// A Depot's bookings (HKWDU, lib/fints-depot-moves.ts): the last year, or as
// far back as the bank keeps them. Only on request.

import { body, fail, json, sessionExpired, wrap } from '@/lib/api';
import { DepotMovesInteraction, depotMovesAnswer, depotMovesFrom } from '@/lib/fints-depot-moves';
import type { DepotMovesResponse } from '@/lib/fints-types';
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

  const from = depotMovesFrom(s.client.config);
  const interaction = new DepotMovesInteraction(accountNumber, from);
  const resp = await s.client.startCustomerOrderInteraction(interaction);
  logResp('depot-moves', s, resp);
  if (resp.requiresTan) {
    s.pending = { type: 'depotMoves', tanReference: resp.tanReference, accountNumber, segId: interaction.segId, from };
    return json({ ...tanPayload(resp, s), accountNumber } satisfies DepotMovesResponse);
  }
  if (!resp.success) return fail(bankAnswerText(resp) || msgs().depot.moves.failed);
  return json({ needsTan: false, accountNumber, ...depotMovesAnswer(interaction.read, from) } satisfies DepotMovesResponse);
});
