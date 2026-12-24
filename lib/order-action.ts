// An order that answers with its return codes only: deleting or pausing one of
// the bank's own orders, returning a direct debit. One way through for all of
// them: it may need an approval, and once it went out an answer that did not
// come back leaves it unclear ("Status unklar"), never sent again by itself
// (lib/fints-order.ts). Reading the list again says how it stands.

import type { FinTSConfig, Segment } from 'lib-fints';
import { fail, json } from './api';
import { isDefiniteRefusal } from './bank-answer';
import { ORDER_UNANSWERED_STATUS, OrderUnanswered, startOrder } from './fints-order';
import { encodeSegment, type CustomerOrderInteraction } from './fints-internals.js';
import type { OrderActionResponse } from './fints-types';
import { bankAnswerCodes, bankAnswerText, logResp, tanPayload } from './serialize';
import type { PendingOperation, Session } from './session';
import { noteTanMediumAnswer } from './tan-media';

export async function runOrderAction(
  s: Session,
  interaction: CustomerOrderInteraction,
  label: string,
  accountNumber: string,
  /** What /api/tan-poll continues with, once the bank wants an approval. */
  pending: PendingOperation,
) {
  s.vopHold = null;
  // Written out once before: an order that cannot be is an error of its own, not one the bank may have.
  const build = interaction as unknown as { createSegments(config: FinTSConfig): Segment[] };
  for (const segment of build.createSegments(s.client.config)) encodeSegment(segment);
  const resp = await startOrder(s.client, interaction).catch((err: unknown) => {
    if (err instanceof OrderUnanswered) return err;
    throw err;
  });
  if (resp instanceof OrderUnanswered) {
    console.error(`[${label}] sent, answer lost:`, (resp.cause as Error)?.message || resp.cause);
    return fail(resp.message, ORDER_UNANSWERED_STATUS);
  }
  logResp(label, s, resp);
  noteTanMediumAnswer(s, bankAnswerCodes(resp));

  if (resp.requiresTan) {
    s.pending = { ...pending, tanReference: resp.tanReference };
    return json({ ...tanPayload(resp, s), accountNumber } satisfies OrderActionResponse);
  }
  if (!resp.success) {
    // As for a transfer: only a clean refusal says nothing was done.
    return json({
      outcome: isDefiniteRefusal(bankAnswerCodes(resp)) ? 'refused' : 'unclear', accountNumber, bankAnswers: bankAnswerText(resp),
    } satisfies OrderActionResponse);
  }
  return json({ needsTan: false, accountNumber, bankAnswers: bankAnswerText(resp) } satisfies OrderActionResponse);
}
