// A list the bank may hand out in parts: the Aufsetzpunkt mechanism, once for
// every business transaction that has it (Lastschriften, Depotumsätze, the
// Postfach). lib/fints-orders.ts has the same for the Bestand, from before.
//
// Every round's answer adds to the one read all rounds share; where the bank
// has more (3040 with an Aufsetzpunkt), the same request goes out again with
// it, inside the same dialog, until the bank is done or MAX_LIST_ROUNDS have
// passed. That works the same before and after an approval, and the read is on
// every answer (`paged`), so whichever the caller ends up holding has it all.
//
// The segments name the element `offset`, never `continuationMark`: that name
// switches on lib-fints' own reassembly, which only runs before an approval
// and cannot say when a list was cut short.

import type { Message } from 'lib-fints';
import { CustomerOrderInteraction } from './fints-internals.js';
import type { ClientResponseWithResult, PagedRead } from './fints-types';

/** How many times the Aufsetzpunkt is followed before the list counts as cut short. */
export const MAX_LIST_ROUNDS = 10;

/** The Aufsetzpunkt of return code 3040, if the bank gave one. */
export function offsetOf(response: Message): string | null {
  const answer = response.getBankAnswers().find((a) => a.code === 3040);
  return answer?.params?.find((p) => !!p && p.trim() !== '')?.trim() || null;
}

export type Round<T> = { offset: string; read: PagedRead<T>; round: number };

export abstract class PagedInteraction<T> extends CustomerOrderInteraction {
  readonly read: PagedRead<T>;
  protected readonly offset: string | undefined;
  private readonly round: number;

  // No parameter properties: `node --test` loads this with type stripping only.
  constructor(segId: string, responseSegId: string, next?: Round<T>) {
    super(segId, responseSegId);
    this.read = next?.read ?? { items: [], complete: true, unreadable: 0 };
    this.offset = next?.offset;
    this.round = next?.round ?? 1;
  }

  /** The same request once more, from the bank's Aufsetzpunkt on. */
  protected abstract again(next: Round<T>): PagedInteraction<T>;

  handleClientResponse(response: Message): ClientResponseWithResult {
    const clientResponse = super.handleClientResponse(response) as ClientResponseWithResult;
    clientResponse.paged = this.read;
    if (!clientResponse.success || clientResponse.requiresTan || !response.hasReturnCode(3040)) return clientResponse;
    const offset = offsetOf(response);
    const dialog = this.dialog as { hasEnded?: boolean; addCustomerInteraction?: (i: CustomerOrderInteraction, after?: boolean) => void } | undefined;
    // The same mark again would bring the same part again.
    if (!offset || offset === this.offset || this.round >= MAX_LIST_ROUNDS || !dialog?.addCustomerInteraction || dialog.hasEnded) {
      this.read.complete = false;
      return clientResponse;
    }
    console.log(`[paged] ${this.segId}: more to come, round ${this.round + 1}`);
    dialog.addCustomerInteraction(this.again({ offset, read: this.read, round: this.round + 1 }), true);
    return clientResponse;
  }
}
