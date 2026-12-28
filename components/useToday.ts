'use client';

import { useEffect, useState } from 'react';
import { onClockSet } from '@/lib/clock';
import { isoDate } from '@/lib/format';

/**
 * Today's day (yyyy-mm-dd), and a new render when it changes: at midnight,
 * when Girovo comes back into view after hours asleep, and when the clock is
 * set (lib/clock.ts).
 *
 * A list left open over midnight kept yesterday's "Heute" and "Morgen", and
 * a Vorgemerkter due "tomorrow" stayed under a day that had become today
 * (owner, 2026-12-29). What sorts or names days takes this as a dependency;
 * the screen's root calls it too, so everything drawn from `new Date()`
 * during a render is drawn again.
 */
export function useToday(): string {
  const [day, setDay] = useState(() => isoDate(new Date()));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      clearTimeout(timer);
      const now = new Date();
      setDay(isoDate(now));
      // A moment past midnight; a timer that slept through it is caught by the events below.
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 500;
      timer = setTimeout(look, Math.max(1000, next));
    };
    look();
    const seen = () => { if (document.visibilityState === 'visible') look(); };
    document.addEventListener('visibilitychange', seen);
    window.addEventListener('focus', look);
    const off = onClockSet(look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
      window.removeEventListener('focus', look);
      off();
    };
  }, []);
  return day;
}
