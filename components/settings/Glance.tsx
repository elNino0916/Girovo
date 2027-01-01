'use client';

// "Siri & Apple Watch", the iPhone app's only:
//
//   GlancePage   Einstellungen: the switch, and what can be said to Siri
//   GlanceFeed   nothing to see: hands the iPhone the Gesamtsaldo and the next
//                expected bookings while it is on (lib/glance.ts)
//
// What is kept, and that it goes when it is turned off, is the app's
// (ios/App/Glance/GlanceStore.swift).

import { useEffect, useMemo, useRef, useState } from 'react';
import { dayKey } from '@/lib/format';
import { glanceOf } from '@/lib/glance';
import { useT } from '@/lib/i18n/react';
import { nextOf } from '@/lib/payment-alerts';
import { useDemo } from '../demo/demo-mode';
import { useFints } from '../FintsProvider';
import { CalendarIcon, Icon, QrIcon, ScanIcon, TransferIcon, WalletIcon, type IconProps } from '../icons';
import { useRecurringModel } from '../insights/recurring-model';
import { turnGlance, useGlance } from './glance-store';
import { SettingItem, SettingsGroup, SwitchItem } from './rows';

/** A voice's wave. Drawn: the font's subset has no symbol for it. */
export function VoiceIcon(p: IconProps) {
  return <Icon {...p}><path d="M4 10.5v3M8 7v10M12 4v16M16 8v8M20 10.5v3" /></Icon>;
}

export function GlancePage() {
  const t = useT();
  const words = t.glance;
  const { vault, vaultStatus, toast } = useFints();
  const demo = useDemo();
  const glance = useGlance();
  const [busy, setBusy] = useState(false);
  if (!glance) return null;

  const change = async (on: boolean) => {
    setBusy(true);
    try {
      if (!(await turnGlance(on))) toast(words.failed, 'error');
    } finally {
      setBusy(false);
    }
  };
  const keepsNoBalance = vaultStatus === 'ready' && vault?.keepBalances === false;
  return (
    <>
      <SettingsGroup note={demo ? words.demo : keepsNoBalance ? words.needsBalances(t.settings.balances.keep) : undefined}>
        <SwitchItem
          icon={<VoiceIcon />}
          setting="glance"
          checked={glance.on}
          disabled={busy}
          onChange={(on) => void change(on)}
          title={words.label}
          summary={words.hint}
        />
      </SettingsGroup>

      <SettingsGroup title={words.say.title}>
        <SettingItem icon={<WalletIcon />} title={words.say.balance} />
        <SettingItem icon={<CalendarIcon />} title={words.say.next} />
        <SettingItem icon={<TransferIcon />} title={words.say.transfer} />
        <SettingItem icon={<ScanIcon />} title={words.say.scan} />
        <SettingItem icon={<QrIcon />} title={words.say.request} />
      </SettingsGroup>
    </>
  );
}

/** How long the figures must hold still: a login reads them one after the other. */
const SETTLE_MS = 1500;

/**
 * Hands the iPhone the whole snapshot whenever it changed. Mounted only while
 * it is on: the detection it reads is not free. The provider says which
 * Gesamtsaldo may leave the page (glanceTotal), as for the widget; none in the
 * demo. While the Umsätze are still on their way nothing goes: a list without
 * bookings would replace the last whole one.
 */
export function GlanceFeed() {
  const t = useT();
  const { glanceTotal } = useFints();
  const model = useRecurringModel();
  const sent = useRef('');
  const snapshot = useMemo(() => {
    if (!glanceTotal || model.loading) return null;
    const today = dayKey(new Date());
    return glanceOf(glanceTotal, model.basis ? nextOf([...model.income, ...model.expense], today) : []);
    // `t`: its texts are worded in the language on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t, glanceTotal, model.loading, model.basis, model.income, model.expense]);

  useEffect(() => {
    if (!snapshot) {
      // It may have been cleared meanwhile ("Letzte Salden behalten" off): the same figures count as new.
      sent.current = '';
      return;
    }
    const id = JSON.stringify(snapshot);
    if (id === sent.current) return;
    const timer = setTimeout(() => {
      void window.girovoMobile?.glance?.update(snapshot).then((stored) => {
        if (stored) sent.current = id;
      });
    }, SETTLE_MS);
    return () => clearTimeout(timer);
  }, [snapshot]);

  return null;
}
