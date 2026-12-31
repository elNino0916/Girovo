'use client';

// "Weitere Bank anmelden": the login's own steps — the bank, Anmeldename and
// PIN, the Sicherheitsverfahren — in a sheet over the dashboard, for a session
// beside the first one (lib/linked-banks.ts, the provider's "more banks").
// The very components of the login screen, so a further bank is logged in to
// exactly like the first; the Freigabe is the usual approval overlay, which
// then names the bank. Closing the sheet calls the login off and leaves the
// dashboard as it was.
//
// A login Girovo starts itself after the first one, with a kept PIN
// (flow.auto), stays out of sight while all goes well: the sheet used to open
// and close once per further bank at every start, over an overview that was
// still filling in (owner, 2026-12-29). It comes into view the moment it
// needs someone: the bank refused, a method has to be picked, or the answer
// takes long. The form is the same one either way and is never started
// twice: it lives in a holder of its own that is moved into the sheet.

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '@/lib/i18n/react';
import { BankPicker } from './auth/BankPicker';
import { Credentials } from './auth/Credentials';
import { useFints } from './FintsProvider';
import { TanMethodChoice } from './TanMethodPicker';
import { Overlay, Sheet } from './ui';

const STEP_NO = { bank: 1, credentials: 2, method: 3 } as const;

export function AddBankSheet() {
  const { addBank } = useFints();
  return addBank ? <AddBank /> : null;
}

/** A quiet login that has not come back by now is shown: something is slow, and the sheet says what is going on. */
const QUIET_LIMIT_MS = 20_000;

function AddBank() {
  const {
    addBank: flow, popularBanks, logoFiles, meta, closeAddBank, pickAddBank, connectAddBank, cancelConnect,
    chooseAddBankMethod, clearAddBankMedia, addBankBack, forgetLinkedPin, linkedUnlock,
  } = useFints();
  const t = useT();
  // The form's own home: moved between the hidden holder and the sheet, so showing the sheet never starts the form anew.
  const [home] = useState(() => document.createElement('div'));
  const slot = useCallback((el: HTMLElement | null) => { el?.appendChild(home); }, [home]);
  const [needed, setNeeded] = useState(false);
  const quiet = !!flow?.auto && !needed && flow.step === 'credentials' && !flow.error;
  useEffect(() => {
    if (!quiet) return;
    const timer = setTimeout(() => setNeeded(true), QUIET_LIMIT_MS);
    return () => clearTimeout(timer);
  }, [quiet]);
  // A login that did not go through needs someone: the form says why.
  const submit = useCallback<typeof connectAddBank>(async (...args) => {
    try {
      return await connectAddBank(...args);
    } catch (err) {
      setNeeded(true);
      throw err;
    }
  }, [connectAddBank]);
  if (!flow) return null;
  const { bank } = flow;

  const frame = (content: ReactNode) => (quiet ? <div hidden>{content}</div> : (
    <Overlay
      open
      onClose={closeAddBank}
      // A stray click beside the sheet must not throw away a typed PIN.
      onBackdrop={() => {}}
      label={t.banks.add}
    >
      <Sheet size="md" onClose={closeAddBank}>{content}</Sheet>
    </Overlay>
  ));

  return (
    <>
      {frame(<div ref={slot} />)}
      {createPortal((
        // The step's own title heads the sheet, a size below the login
        // page's, where it heads the whole screen.
        <div className="[&_h1]:text-[24px]">
          <p className="pr-10 text-[13px] leading-snug font-semibold text-ink-3">{t.banks.step(STEP_NO[flow.step], 3)}</p>
          <div className="mt-2">
            {/* The picker without the demo: it would replace a live session without a logout. */}
            {flow.step === 'bank' || !bank ? (
              <BankPicker banks={popularBanks} logoFiles={logoFiles} bankCount={meta?.bankCount} onPick={pickAddBank} demo={false} />
            ) : flow.step === 'credentials' ? (
              <Credentials
                // As on the login screen: another bank is another form.
                key={bank.blz}
                bank={bank}
                logoFile={logoFiles[bank.brand]}
                meta={meta}
                initialLogin={flow.prefill?.blz === bank.blz ? flow.prefill.userId : undefined}
                // A login the view could not take (an account number already
                // shown) comes back here, saying why.
                initialError={flow.error}
                // Its PIN, opened by the first login (Android: its fingerprint; the desktop: its PIN).
                openedPin={flow.openedPin ?? undefined}
                onOpenedPinRefused={(blz, userId) => void forgetLinkedPin({ blz, userId })}
                pinKept={linkedUnlock === true}
                onChange={() => pickAddBank(null)}
                onSubmit={submit}
                onCancel={cancelConnect}
              />
            ) : (
              <TanMethodChoice
                bank={bank}
                tanMethods={flow.tanMethods}
                mediaChoice={flow.mediaChoice}
                selectedMethod={flow.selectedMethod}
                tanMethodError={flow.error}
                chooseTanMethod={chooseAddBankMethod}
                clearMediaChoice={clearAddBankMedia}
                onBack={addBankBack}
              />
            )}
          </div>
        </div>
      ), home)}
    </>
  );
}
