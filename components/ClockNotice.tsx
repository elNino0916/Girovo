'use client';

// The device's clock is far off the time the PTB's servers give (lib/clock.ts):
// said once per start, on whichever screen the app starts with. Girovo itself
// goes by the right time then, but the device does not: the bank's server is
// reached over a connection whose certificates the system checks by its own
// clock, and a clock that is hours off makes that fail.

import { useState, useSyncExternalStore } from 'react';
import { clockOffset, FAR_OFF_MS, offsetAmount, onClockSet } from '@/lib/clock';
import { useT } from '@/lib/i18n/react';
import { AlertTriangleIcon } from './icons';
import { Button, Dialog } from './ui';

export function ClockNotice() {
  const t = useT();
  const words = t.shell.clockOff;
  const offset = useSyncExternalStore(onClockSet, clockOffset, () => 0);
  // Closed for this start: the next answer of the servers does not bring it back.
  const [closed, setClosed] = useState(false);

  if (closed || Math.abs(offset) < FAR_OFF_MS) return null;
  const { unit, n } = offsetAmount(offset);
  return (
    <Dialog
      open
      onClose={() => setClosed(true)}
      title={words.title}
      icon={<AlertTriangleIcon size={20} />}
      actions={<Button onClick={() => setClosed(true)}>{words.ok}</Button>}
    >
      {/* A positive offset: the servers are ahead, so the device's clock is behind. */}
      <p className="text-[14px] leading-5 text-ink-2">{words.text(words[unit](n), offset > 0)}</p>
      <p className="mt-2 text-[14px] leading-5 text-ink-2">{words.hint}</p>
    </Dialog>
  );
}
