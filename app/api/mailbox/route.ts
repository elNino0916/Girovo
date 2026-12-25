// The bank's Postfach: the list of messages in it (HKPOF, lib/fints-mailbox.ts).
// Only on request. The Postfach is the login's; `accountNumber` is only the
// account an approval is shown for.

import { body, fail, json, sessionExpired, wrap } from '@/lib/api';
import { hasMailbox, holdMails, MailListInteraction } from '@/lib/fints-mailbox';
import type { MailboxResponse } from '@/lib/fints-types';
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
  const words = msgs().mailbox.route;
  if (!hasMailbox(s.client.config)) return fail(words.unsupported);

  const interaction = new MailListInteraction();
  const resp = await s.client.startCustomerOrderInteraction(interaction);
  logResp('mailbox', s, resp);
  if (resp.requiresTan) {
    s.pending = { type: 'mailbox', tanReference: resp.tanReference, accountNumber, segId: interaction.segId };
    return json({ ...tanPayload(resp, s), accountNumber } satisfies MailboxResponse);
  }
  if (!resp.success) return fail(bankAnswerText(resp) || words.listFailed);
  return json({ needsTan: false, accountNumber, ...holdMails(s, interaction.read, resp.bankAnswers) } satisfies MailboxResponse);
});
