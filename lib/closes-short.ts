import { dayKey } from './format.ts';
import type { SerializedBalance } from './fints-types.ts';

/**
 * Whether a statement stops before a balance the session already holds: its
 * closing balance is of an earlier day AND of another amount. The same
 * amount on an earlier day is a quiet account, whose statement closes on the
 * day of its last booking: nothing was left out. With "Salden beim Anmelden
 * abrufen" on, every such account was called cut short at each login
 * (owner, 2026-12-29).
 */
export function closesShort(
  statement: Pick<SerializedBalance, 'balance' | 'currency' | 'date'>,
  known: Pick<SerializedBalance, 'balance' | 'currency' | 'date'> | null | undefined,
): boolean {
  if (!known) return false;
  const day = dayKey(statement.date);
  const knownDay = dayKey(known.date);
  if (!day || !knownDay || day >= knownDay) return false;
  const same = Math.round(statement.balance * 100) === Math.round(known.balance * 100)
    && (statement.currency || 'EUR') === (known.currency || 'EUR');
  return !same;
}
