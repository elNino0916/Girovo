'use client';

// What the user does with a contract apart from reading it: hiding one with
// the way back, and the phrase for the rhythms a short history cannot show.
// Verträge & Abos uses it (components/Contracts.tsx), and so does what
// Girovo answers a module that draws that view (components/modules/
// ModuleBroker.tsx).

import { useCallback } from 'react';
import { namesList } from '@/lib/balances';
import type { Messages } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { seriesTitle, type Cadence, type RecurringSeries } from '@/lib/recurring';
import { useFints } from '../FintsProvider';

/**
 * "Vierteljährliche und jährliche" ("Quarterly and yearly") — the rhythms a
 * short history cannot show, as one phrase.
 */
export function unseenPhrase(unseen: readonly Cadence[], t: Messages): string {
  const adjective = t.insights.contracts.unseenAdjective;
  const text = namesList(unseen.map((c) => adjective[c]).filter((w): w is string => !!w));
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function useDismiss() {
  const { dismissRecurring, restoreRecurring, toast, vault, setManualContract, setContractReminder } = useFints();
  const t = useT();
  const manual = vault?.manualContracts;
  const reminders = vault?.contractReminders;
  const dismiss = useCallback((s: RecurringSeries) => {
    // Its cancellation reminder goes with it (the provider takes it), and comes back with the undo.
    const reminder = reminders?.[s.id];
    const back = () => {
      if (reminder) setContractReminder(s.id, reminder);
    };
    // One the user added is taken out, not hidden — with the way back.
    if (s.manual) {
      const kept = manual?.[s.id];
      setManualContract(s.id, null);
      toast(t.insights.contracts.manual.removed(seriesTitle(s)), 'info', 6500, kept ? {
        label: t.insights.contracts.undo,
        run: () => {
          setManualContract(s.id, kept);
          back();
        },
      } : undefined);
      return;
    }
    dismissRecurring(s.id);
    toast(t.insights.contracts.dismissed(seriesTitle(s)), 'info', 6500, {
      label: t.insights.contracts.undo,
      run: () => {
        restoreRecurring(s.id);
        back();
      },
    });
  }, [dismissRecurring, restoreRecurring, toast, t, manual, reminders, setManualContract, setContractReminder]);
  const restore = useCallback((s: RecurringSeries) => restoreRecurring(s.id), [restoreRecurring]);
  return { dismiss, restore };
}
