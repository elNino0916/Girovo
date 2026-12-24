// One message of the Postfach with its document (HKKAA, lib/fints-mailbox.ts),
// by the handle the last list gave it. Never fetched but when the user opens
// it: the bank may count it as delivered from then on.

import { body, fail, json, sessionExpired, wrap } from '@/lib/api';
import { hasMailbox, MailReadInteraction } from '@/lib/fints-mailbox';
import type { MailResponse } from '@/lib/fints-types';
import { msgs } from '@/lib/i18n';
import { bankAnswerText, logResp, tanPayload } from '@/lib/serialize';
import { getSession } from '@/lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = wrap(async (req: Request) => {
  const { sessionId, accountNumber, ref } = await body<{ sessionId: string; accountNumber: string; ref: string }>(req);
  const s = getSession(sessionId);
  if (!s) return sessionExpired();
  if (!accountNumber) return fail(msgs().transactions.api.noAccount);
  const words = msgs().mailbox.route;
  if (!hasMailbox(s.client.config)) return fail(words.unsupported);
  const documentId = typeof ref === 'string' ? s.mails.get(ref) : undefined;
  if (!documentId) return fail(words.unknownMail);

  const interaction = new MailReadInteraction(documentId);
  const resp = await s.client.startCustomerOrderInteraction(interaction);
  logResp('mail', s, resp);
  if (resp.requiresTan) {
    s.pending = { type: 'mail', tanReference: resp.tanReference, accountNumber, segId: interaction.segId };
    return json({ ...tanPayload(resp, s), accountNumber } satisfies MailResponse);
  }
  if (!resp.success) return fail(bankAnswerText(resp) || words.readFailed);
  return json({ needsTan: false, accountNumber, documents: resp.mailDocuments ?? [] } satisfies MailResponse);
});
