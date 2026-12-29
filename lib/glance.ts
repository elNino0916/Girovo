// What the iPhone app hands to Siri, the Apple Watch and CarPlay
// (ios/App/Glance/GlanceStore.swift): the Gesamtsaldo and the next expected
// bookings, worded here in the app's language because nobody there can.
// Built by GlanceFeed (components/settings/Glance.tsx). Also the check of the
// PIN CarPlay asks for.
//
// Pure and node-test-safe: no path aliases, `.ts` on sibling imports.

import { fmtSignedMoney, toLocalDate } from './format.ts';
import { intlLocale, msgs } from './i18n/index.ts';
import type { WatchedNext } from './payment-alerts.ts';

/** GlanceStore.swift's limits: a snapshot over them is not kept. */
export const GLANCE_TEXT_MAX = 80;
export const GLANCE_NEXT_MAX = 6;

/** The overview's Gesamtsaldo, in cents, and since when it stands (epoch ms). */
export type GlanceTotal = { cents: number; at: number };

/** `on` (yyyy-mm-dd): the iPhone leaves a booking out once its day is past. */
export type GlanceBooking = { name: string; amount: string; day: string; on: string };
export type GlanceSnapshot = {
  title: string;
  amount: string;
  stamp: string;
  nextTitle: string;
  /** The soonest first. */
  next: GlanceBooking[];
};

/** At most GLANCE_TEXT_MAX characters, counted so that none is cut in half. */
export function glanceText(text: string): string {
  const chars = [...text.replace(/\s+/g, ' ').trim()];
  return chars.length <= GLANCE_TEXT_MAX ? chars.join('') : `${chars.slice(0, GLANCE_TEXT_MAX - 1).join('').trimEnd()}…`;
}

/** "3. Jan." of a yyyy-mm-dd. Never "Morgen": it may be read out days later. */
export function glanceDay(on: string): string {
  const date = toLocalDate(on);
  return date ? new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'short' }).format(date) : '';
}

/** The whole snapshot. `next` as nextOf (lib/payment-alerts.ts) lists it. */
export function glanceOf(total: GlanceTotal, next: readonly WatchedNext[]): GlanceSnapshot {
  const { android, glance } = msgs();
  return {
    title: glanceText(android.widget.title),
    amount: glanceText(fmtSignedMoney(total.cents / 100)),
    stamp: glanceText(android.widget.stamp(new Date(total.at))),
    nextTitle: glanceText(glance.next),
    next: [...next]
      .sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0))
      .slice(0, GLANCE_NEXT_MAX)
      .map((n) => {
        const amount = fmtSignedMoney(n.cents / 100, n.currency);
        return {
          name: glanceText(n.name),
          amount: glanceText(n.about ? glance.about(amount) : amount),
          day: glanceText(glanceDay(n.on)),
          on: n.on,
        };
      }),
  };
}

/** What is wrong with a new PIN for CarPlay: the car shows eight buttons, 1 to 8. */
export function carPinProblem(pin: string, again: string): 'digits' | 'mismatch' | null {
  if (!/^[1-8]{4}$/.test(pin)) return 'digits';
  return pin === again ? null : 'mismatch';
}
