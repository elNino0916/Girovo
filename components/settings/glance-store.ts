// What the iPhone says of "Siri & Apple Watch" (window.girovoMobile.glance):
// on or off, whether there is a watch, CarPlay, a PIN for it. One answer for
// everyone who shows it (./Glance.tsx, the list of pages, the search) and for
// the provider, which turns it off with the wiped data. A module of its own:
// the provider cannot import a component that reads the provider.

import { useEffect, useSyncExternalStore } from 'react';
import { IS_IOS } from '@/lib/platform';

let now: GirovoGlanceState | null = null;
let asked = false;
// Counts the changes: an answer asked for before one is not news any more.
let changes = 0;
const listeners = new Set<() => void>();

const bridge = () => (IS_IOS && typeof window !== 'undefined' ? window.girovoMobile?.glance : undefined);

function set(next: GirovoGlanceState | null) {
  now = next;
  listeners.forEach((fn) => fn());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

async function ask(): Promise<void> {
  const glance = bridge();
  if (!glance) return;
  asked = true;
  const at = changes;
  const state = await glance.state();
  if (at === changes) set(state);
}

/** Null everywhere but in the iPhone app, and until it answered. `fresh` asks again (a watch paired since). */
export function useGlance(fresh = false): GirovoGlanceState | null {
  const state = useSyncExternalStore(subscribe, () => now, () => null);
  useEffect(() => {
    if (fresh || !asked) void ask();
  }, [fresh]);
  return state;
}

/** Turns it on or off; off deletes what was kept. Answers whether that worked. */
export async function turnGlance(on: boolean): Promise<boolean> {
  const done = (await bridge()?.setOn(on)) ?? false;
  if (done) {
    changes++;
    if (now) set({ ...now, on });
  }
  return done;
}

/** Sets the PIN CarPlay asks for, or removes it (empty). Answers whether that worked. */
export async function setCarPin(pin: string): Promise<boolean> {
  const done = (await bridge()?.setCarPin(pin)) ?? false;
  if (done) {
    changes++;
    if (now) set({ ...now, carPin: pin !== '' });
  }
  return done;
}

/** "Gerät vergessen", the wiped data: the figures go, and it is off until the user wants it again; the car's PIN goes too. */
export function forgetGlance(): void {
  const glance = bridge();
  if (!glance) return;
  changes++;
  if (now) set({ ...now, on: false, carPin: false });
  void glance.clear();
  void glance.setOn(false);
  void glance.setCarPin('');
}
