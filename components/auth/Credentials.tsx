'use client';

// Step two: the online-banking credentials for the chosen bank.
//
// The PIN only ever exists in this component's state and in the one request
// that carries it; it is cleared after a successful login and never written
// anywhere. The login name is remembered per BLZ (it is not a secret, and
// typing it every time is what makes people paste it from a notes file).

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { FormEvent, KeyboardEvent as ReactKeyboardEvent } from 'react';
import { post, store } from '@/lib/client-api';
import { formatBankAnswer, isBankOutage, isCredentialAnswer, isNotAboutPin, isStaleKeptPin } from '@/lib/bank-answer';
import { APPROVAL_APP } from '@/lib/brands';
import { CONNECT_PROVIDERS, FINTS_CONNECT, viaFintsConnect } from '@/lib/fints-connect';
import type { MetaResponse } from '@/lib/fints-types';
import type { Messages } from '@/lib/i18n';
import { rich, useT } from '@/lib/i18n/react';
import { IS_ANDROID } from '@/lib/platform';
import { forgetHello, helloOn, helloStoreBroken, openWithHello } from '@/lib/windows-hello-client';
import { forgetSecurityKeys, openWithSecurityKey, securityKeysOf } from '@/lib/security-key-client';
import { useWindowInFront } from '../shell/useWindowInFront';
import { useIntroPlaying } from '../shell/Intro';
import { useDemo } from '../demo/demo-mode';
import { BankAnswerAlert } from '../BankAnswer';
import { BankLogo } from '../BankLogo';
import { IntegrityNotice } from '../android/IntegrityNotice';
import { useFints, type ChosenBank } from '../FintsProvider';
import { AlertTriangleIcon, ExternalIcon, EyeIcon, EyeOffIcon, FingerprintIcon, PhoneIcon, ShieldIcon } from '../icons';
import { Alert, Button, Field, IconButton, Input } from '../ui';
import { PrivacyNote } from './AuthShell';
import { LoginHelp } from './LoginHelp';
import { fmtBlz } from './format';

type CredentialWords = Messages['auth']['credentials'];

/**
 * What the bank calls the login name, where we know it for certain. Everyone
 * else gets the generic wording — a wrong specific label is worse than a
 * plain one.
 */
const LOGIN_LABEL: Record<string, keyof CredentialWords['loginLabels']> = {
  vrbank: 'vrNetKey',
  gls: 'vrNetKey',
  sparkasse: 'loginName',
  ing: 'accessNumber',
  comdirect: 'accessNumber',
  commerzbank: 'participantNumber',
  postbank: 'postbankId',
};
const GENERIC_LOGIN_LABEL = 'loginName';

/**
 * What the bank calls the secret, by the same rule. "PIN" alone invites the
 * four digits of the bank card, so the default says which PIN it is.
 */
const SECRET: Record<string, keyof CredentialWords['secrets']> = {
  postbank: 'postbank',
};
const GENERIC_SECRET = 'pin';

/** After this long without an answer, the login can be called off. */
const CANCEL_AFTER_MS = 8000;

/**
 * Android: the PIN came from behind the fingerprint — with the PINs of the
 * further banks kept beside it, which the provider logs in next. The
 * desktop: `hello`, it came from behind Windows Hello (lib/windows-hello.ts);
 * `securityKey`, from behind a security key (lib/security-key.ts). `opened`,
 * on either: it is a further bank's, opened by the first login (its
 * fingerprint; lib/linked-unlock.ts) and handed in as `openedPin`.
 */
export type Unsealed = { linked: GirovoSealedLogin[]; hello?: true; securityKey?: true; opened?: true };

export function Credentials({
  bank, logoFile, meta, onChange, onSubmit, onCancel, initialLogin, initialError, openedPin, onOpenedPinRefused, pinKept,
  returning = false,
}: {
  bank: ChosenBank;
  logoFile?: string;
  meta: MetaResponse | null;
  onChange: () => void;
  onSubmit: (bank: ChosenBank, userId: string, pin: string, unsealed?: Unsealed) => Promise<void>;
  /** Calls off the login while the bank is being asked. */
  onCancel: () => void;
  /** The login name to start with, before the one this machine remembers (a linked bank's). */
  initialLogin?: string;
  /** Why the last login with this form did not go through, when it was found out after the form had gone. */
  initialError?: string | null;
  /**
   * This login's PIN, already opened by the first login — its fingerprint on
   * Android, its PIN on the desktop (lib/linked-unlock.ts) — tried at once.
   */
  openedPin?: string;
  /** That opened PIN was refused (the desktop), or no longer fits (either): its copy beside the first login has to go (FintsProvider forgetLinkedPin). */
  onOpenedPinRefused?: (blz: string, userId: string) => void;
  /** The desktop's add-bank sheet with "Weitere Banken mit anmelden" on: this PIN is kept, and the note says so. */
  pinKept?: boolean;
  /**
   * Someone who has logged in with this bank here before (Login): the form
   * alone. The first-time words go: the card PIN hint, the approval hint,
   * the remembered-device box, "Was brauche ich?" and the privacy note.
   */
  returning?: boolean;
}) {
  const uid = useId();
  const tr = useT();
  const words = tr.auth.credentials;
  // The demo (components/demo) never touches what this device keeps for a
  // real login: no remembered login name, no fingerprint, no Windows Hello.
  const demo = useDemo();
  const [login, setLogin] = useState(() => initialLogin || (demo ? '' : store.get(`fints.userId.${bank.blz}`)) || '');
  const [pin, setPin] = useState('');
  const [reveal, setReveal] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  // The answer as it came from the server or the bank; '' for a failure that
  // came without words, which is said in the language on screen (words.failed).
  const [error, setError] = useState<string | null>(initialError ?? null);
  // Which field is missing; what it says is the language's.
  const [fieldErrors, setFieldErrors] = useState<{ login?: boolean; pin?: boolean }>({});
  // Sticky for the visit: once the bank has turned the credentials down,
  // every further try is one closer to a locked access.
  const [lockoutRisk, setLockoutRisk] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // The bank has not answered for a while: "Abbrechen" shows.
  const [slow, setSlow] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  // Bumped per failed attempt, so the same error twice still refocuses.
  const [failures, setFailures] = useState(0);
  // Bumped per cancelled attempt: focus goes back to the form.
  const [cancels, setCancels] = useState(0);
  const [remembered, setRemembered] = useState(false);
  // Android: a fingerprint login is set up for this login name (mobile/bridges/biometric.ts).
  const [fingerprint, setFingerprint] = useState(false);
  const [fingerprintNotice, setFingerprintNotice] = useState<string | null>(null);
  const fingerprintAsked = useRef(false);
  // The desktop: this login name opens with Windows Hello (lib/windows-hello.ts).
  const [hello, setHello] = useState(false);
  // The desktop: this login name opens with a security key (lib/security-key.ts). Asked for by the button only: the key may not be plugged in.
  const [securityKey, setSecurityKey] = useState(false);
  const inFront = useWindowInFront();
  // The intro covers the screen for a moment: Windows Hello asks once it has gone.
  const intro = useIntroPlaying();
  const { autoLoggedOut, profile } = useFints();
  const pinRef = useRef<HTMLInputElement>(null);
  const loginRef = useRef<HTMLInputElement>(null);
  // One login at a time, and none for a form that has gone. `submitting` is
  // the picture of it; these are read after a wait: a Windows Hello or
  // security-key prompt can stay open for minutes, and the PIN it then hands
  // over must not start a login beside one typed meanwhile, nor after the
  // form went — that login would replace the live session.
  const inFlight = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** Before and after a prompt's wait: whether what it opens may log in — no login under way, the form still there. */
  const stillFree = useCallback(() => mounted.current && !inFlight.current, []);

  useEffect(() => {
    (login ? pinRef : loginRef).current?.focus();
    // Focus once, on mount, for whichever field still needs filling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Show a hint when this (bank, login name) has a remembered device, so the
  // user knows the PIN they type will unlock it (fewer TAN prompts).
  useEffect(() => {
    const name = login.trim();
    // The demo asks nothing of this machine's real remembered devices.
    if (demo || !bank.blz || !name) { setRemembered(false); return; }
    // The login name travels in a POST body, never the URL — a query string
    // lands in request logs and history. An answer for a name the user has
    // since typed past is dropped, so a slow reply cannot flip the hint back.
    let current = true;
    const t = setTimeout(() => {
      post<{ remembered: boolean }>('/api/device-status', { blz: bank.blz, userId: name })
        .then((r) => { if (current) setRemembered(!!r.remembered); })
        .catch(() => { if (current) setRemembered(false); });
    }, 250);
    return () => {
      current = false;
      clearTimeout(t);
    };
  }, [bank.blz, login, demo]);

  // Straight back to the PIN once the fields are editable again (an effect
  // rather than a call in the catch). Selected, so the next keystroke replaces
  // it, only when the bank turned the credentials down: after an outage the
  // PIN was never wrong, and a retry is one Enter.
  useEffect(() => {
    if (!failures) return;
    pinRef.current?.focus();
    if (isCredentialAnswer(error)) pinRef.current?.select();
    // `error` is set in the same update as `failures`; only a new failure re-runs this.
  }, [failures]);

  // Called off: the "Abbrechen" that had focus is gone; back to the PIN,
  // as typed, so Enter tries again.
  useEffect(() => {
    if (cancels) pinRef.current?.focus();
  }, [cancels]);

  useEffect(() => {
    if (!submitting) { setSlow(false); return; }
    const t = setTimeout(() => setSlow(true), CANCEL_AFTER_MS);
    return () => clearTimeout(t);
  }, [submitting]);

  // FinTS/Connect has a login name and a PIN of its own: never the bank's here.
  const connect = viaFintsConnect(bank.blz);
  const secret = connect ? words.connect.secret : words.secrets[SECRET[bank.brand] ?? GENERIC_SECRET];

  /** One login with `secretValue`: typed (no `unsealed`), or opened with a fingerprint. */
  const attempt = useCallback(async (secretValue: string, unsealed?: Unsealed) => {
    if (inFlight.current || !mounted.current) return;
    inFlight.current = true;
    setFieldErrors({});
    setError(null);
    setFingerprintNotice(null);
    setCancelled(false);
    setSubmitting(true);
    // A PIN left readable on screen while the bank is being asked is a PIN
    // left readable for whoever walks past during the wait.
    setReveal(false);
    try {
      await onSubmit(bank, login.trim(), secretValue, unsealed);
      setPin('');
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') {
        setCancelled(true);
        setCancels((n) => n + 1);
        return;
      }
      const message = (err as Error).message || '';
      // The kept PIN no longer opens what this device remembers, or the
      // bank turned it down before: the bank was not asked (app/api/connect).
      const stale = isStaleKeptPin(message);
      // A stored PIN the bank did not take is deleted at once: it is never
      // tried a second time, because a few wrong tries lock the access. Only
      // a bank that could not be reached, or a login turned down before the
      // bank was asked or after it took the PIN, says nothing about the PIN.
      if (unsealed && !demo && !isBankOutage(message) && !isNotAboutPin(err)) {
        const name = login.trim();
        const own = { blz: bank.blz, userId: name };
        // Where the PIN came from. A stale copy — found out here, no try used —
        // says nothing about the others: only the one that handed it over
        // goes, and each other is checked the same way when it is used. A PIN
        // the bank refused goes from all of them at once.
        const from = unsealed.hello ? 'hello' : unsealed.securityKey ? 'securityKey' : unsealed.opened || !IS_ANDROID ? 'opened' : 'fingerprint';
        if (profile.open) {
          // Girovo 7: the PIN came from the profile; its copy there goes, and only that one.
          if (from === 'opened') onOpenedPinRefused?.(bank.blz, name);
          if (!stale) setFingerprintNotice(tr.profile.pinRefused(bank.name));
        } else if (IS_ANDROID) {
          if (stale && from === 'opened' && onOpenedPinRefused) {
            // A further bank's, from behind the first login's fingerprint: that copy alone.
            onOpenedPinRefused(bank.blz, name);
          } else {
            // The login's own fingerprint entry is one piece; refused, every copy of the PIN goes with it.
            void window.girovoMobile?.biometric.forget(bank.blz, name);
            setFingerprint(false);
          }
          if (!stale) setFingerprintNotice(tr.android.biometric.refused);
        } else {
          // Windows Hello and every security key keep the same PIN, the
          // first login's: refused, both go and both buttons with them —
          // the other would send the refused PIN once more.
          if (!stale || from === 'hello') {
            void forgetHello(own);
            setHello(false);
          }
          if (!stale || from === 'securityKey') {
            void forgetSecurityKeys(own);
            setSecurityKey(false);
          }
          // A further bank's, opened by the first login: its copy beside that login.
          if (from === 'opened') onOpenedPinRefused?.(bank.blz, name);
          if (!stale) {
            const said = tr.settings;
            setFingerprintNotice(from === 'hello' ? said.windowsHello.refused : from === 'securityKey' ? said.securityKeys.refused : said.linkedUnlock.refused);
          }
        }
      }
      if (stale) {
        // Girovo's own answer, not the bank's: no error of the bank's, no
        // warning about a lock — no try was used up. The PIN field waits.
        setFingerprintNotice(tr.auth.api.keptPinStale);
        setFailures((n) => n + 1);
        return;
      }
      setError(message);
      // A locked access is not one more wrong try: no lockout warning, and
      // no PIN selected for another attempt — only the bank can help now.
      if (formatBankAnswer(message).locked) return;
      if (isCredentialAnswer(message)) setLockoutRisk(true);
      setFailures((n) => n + 1);
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }, [bank, login, onSubmit, onOpenedPinRefused, tr]);

  const submit = useCallback(async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (!login.trim()) {
      setFieldErrors({ login: true });
      loginRef.current?.focus();
      return;
    }
    if (!pin.trim()) {
      // Enter in the name field moves on to the PIN; only "Anmelden" with
      // the PIN still empty is something to point out.
      setFieldErrors(document.activeElement === loginRef.current ? {} : { pin: true });
      pinRef.current?.focus();
      return;
    }
    await attempt(pin);
  }, [login, pin, attempt, submitting]);

  /** Android: the PIN from behind the fingerprint, then the same login as a typed one. */
  const withFingerprint = useCallback(async () => {
    const mobile = window.girovoMobile;
    const name = login.trim();
    if (!mobile || submitting || !stillFree() || !name) return;
    const bio = tr.android.biometric;
    const opened = await mobile.biometric.unlock(bank.blz, name, {
      title: bio.unlockTitle,
      subtitle: bio.unlockSubtitle(bank.name),
      cancel: bio.usePin,
    });
    if (!mounted.current) return;
    if (opened.result === 'unlocked' && opened.pin) {
      // A typed login started while the prompt was open: that one counts.
      if (stillFree()) await attempt(opened.pin, { linked: opened.linked ?? [] });
      return;
    }
    if (opened.result === 'invalidated' || opened.result === 'missing') {
      setFingerprint(false);
      if (opened.result === 'invalidated') setFingerprintNotice(bio.invalidated);
    }
    pinRef.current?.focus();
  }, [bank, login, submitting, attempt, stillFree, tr]);

  /** The desktop: the PIN from behind Windows Hello, then the same login as a typed one. */
  const withHello = useCallback(async () => {
    const name = login.trim();
    if (submitting || !stillFree() || !name) return;
    const opened = await openWithHello({ blz: bank.blz, userId: name });
    // The prompt can stay open for minutes: the form may have gone meanwhile…
    if (!mounted.current) return;
    if (opened.result === 'opened') {
      // …or a typed login started, and that one counts.
      if (stillFree()) await attempt(opened.pin, { linked: [], hello: true });
      return;
    }
    // The prompt asked for earlier is still open (it came to the front): that request logs in.
    if (opened.result === 'busy') return;
    if (opened.result === 'gone' || opened.result === 'off') {
      setHello(false);
      if (opened.result === 'gone') setFingerprintNotice(tr.settings.windowsHello.invalidated);
    }
    if (opened.result === 'failed' && opened.code) {
      const said = tr.settings.windowsHello;
      setFingerprintNotice(helloStoreBroken(opened.code) ? said.brokenStore(opened.code) : said.openFailedCode(opened.code));
    }
    pinRef.current?.focus();
  }, [bank, login, submitting, attempt, stillFree, tr]);

  /** The desktop: the PIN from behind a security key, then the same login as a typed one. */
  const withSecurityKey = useCallback(async () => {
    const name = login.trim();
    if (submitting || !stillFree() || !name) return;
    const said = tr.settings.securityKeys;
    const opened = await openWithSecurityKey({ blz: bank.blz, userId: name });
    // As for Windows Hello: Windows' dialog waits up to two minutes for the key.
    if (!mounted.current) return;
    if (opened.result === 'opened') {
      if (stillFree()) await attempt(opened.pin, { linked: [], securityKey: true });
      return;
    }
    if (opened.result === 'busy') return;
    if (opened.result === 'off') setSecurityKey(false);
    if (opened.result === 'gone') {
      // Only this key's copy went; the others may still be there.
      const left = await securityKeysOf({ blz: bank.blz, userId: name });
      if (!mounted.current) return;
      setSecurityKey(!!left?.length);
      setFingerprintNotice(said.gone);
    }
    if (opened.result === 'wrong') setFingerprintNotice(said.wrongKey);
    if (opened.result === 'failed') setFingerprintNotice(opened.code ? said.openFailedCode(opened.code) : said.openFailed);
    pinRef.current?.focus();
  }, [bank, login, submitting, attempt, stillFree, tr]);

  // Android: a further bank whose PIN the first login's fingerprint opened
  // logs in at once, as if the fingerprint had just been given for it.
  useEffect(() => {
    if (!openedPin || fingerprintAsked.current) return;
    fingerprintAsked.current = true;
    void attempt(openedPin, { linked: [], opened: true });
    // Once, on mount: the provider hands the PIN in only for this form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Android: whether this login name has a fingerprint login, and if so the
  // fingerprint is asked for once, straight away, as a bank's own app does.
  useEffect(() => {
    // Girovo 7: with the profile open, its fingerprint is the one (Unlock), never a bank's own.
    const mobile = IS_ANDROID && !demo && !profile.open ? window.girovoMobile : undefined;
    const name = login.trim();
    if (!mobile || !name) {
      setFingerprint(false);
      return;
    }
    let current = true;
    void mobile.biometric.enrolled(bank.blz, name).then(({ on, dropped }) => {
      if (!current) return;
      setFingerprint(on);
      // The check for new Umsätze found the kept PIN refused, and its copies went: said once, here.
      if (dropped) setFingerprintNotice(tr.android.biometric.refused);
      if (on && !fingerprintAsked.current && !initialError) {
        fingerprintAsked.current = true;
        void withFingerprint();
      }
    });
    return () => {
      current = false;
    };
    // Per bank and login name; withFingerprint is current when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bank.blz, login, profile.open]);

  // The desktop: whether this login name opens with Windows Hello. Never for
  // a further bank's form (openedPin) — its PIN is already here — and never
  // with the profile open (Girovo 7): Windows Hello opens the profile, and a
  // PIN 6.x kept for this bank would log in behind its back.
  useEffect(() => {
    const name = login.trim();
    if (IS_ANDROID || demo || openedPin || !name || profile.open) {
      setHello(false);
      return;
    }
    let current = true;
    const t = setTimeout(() => {
      void helloOn({ blz: bank.blz, userId: name }).then((on) => {
        if (current) setHello(on);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(t);
    };
    // Per bank and login name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bank.blz, login, profile.open]);

  // The desktop: whether this login name opens with a security key (not with the profile open, as above).
  useEffect(() => {
    const name = login.trim();
    if (IS_ANDROID || demo || openedPin || !name || profile.open) {
      setSecurityKey(false);
      return;
    }
    let current = true;
    const t = setTimeout(() => {
      void securityKeysOf({ blz: bank.blz, userId: name }).then((keys) => {
        if (current) setSecurityKey(!!keys?.length);
      });
    }, 250);
    return () => {
      current = false;
      clearTimeout(t);
    };
    // Per bank and login name.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bank.blz, login, profile.open]);

  // …and if so, Windows asks for the gesture once by itself, like the
  // fingerprint — but only with Girovo's window in front: never from a window
  // still hidden behind the start window (the prompt would end up behind
  // Girovo) or in the notification area (a start with Windows), and never
  // after a session ended by itself (the idle limit): then the button alone.
  useEffect(() => {
    if (!hello || !inFront || intro || autoLoggedOut || submitting || fingerprintAsked.current || initialError) return;
    fingerprintAsked.current = true;
    void withHello();
    // withHello is current when it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hello, inFront, intro, autoLoggedOut]);

  const trackCapsLock = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    // getModifierState is the only way to know without a keypress of the
    // key itself; it is accurate on every key event once the field has focus.
    if (typeof e.getModifierState === 'function') setCapsLock(e.getModifierState('CapsLock'));
  };

  const loginLabel = connect ? words.connect.loginLabel : words.loginLabels[LOGIN_LABEL[bank.brand] ?? GENERIC_LOGIN_LABEL];
  const shownError = error === null ? null : error || words.failed;
  const locked = shownError ? formatBankAnswer(shownError).locked : false;
  const capsId = `pin${uid}-caps`;

  return (
    <>
      <h1 className="text-[28px] leading-tight font-medium text-headline sm:text-[32px]">{words.title}</h1>
      {!returning && <p className="mt-1.5 text-[15px] leading-snug text-ink-2">{connect ? words.connect.intro : words.intro}</p>}

      {meta && !meta.productRegistered && (
        <Alert tone="warn" className="mt-5">
          {rich(words.noProductId(<span className="num">config.json</span>))}
        </Alert>
      )}

      {/* Before the PIN is typed: a modified phone, or a copy of Girovo
          someone else signed (Android only). */}
      <IntegrityNotice className="mt-5" />

      {/* The chosen bank: a filled row, not a card inside the card.
          Beside the privacy tile (lg) the card is wide enough for one line —
          logo, name, Ändern. Narrower, a wide wordmark plus the button would
          leave the name a sliver to break in mid-word, so there the logo and
          Ändern share the top line and the name gets the whole width beneath
          them. One grid, one DOM order (logo, name, button), so the reading
          order is the same either way. */}
      <div className="mt-6 grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-[var(--radius-chip)] bg-inset py-3 pr-2 pl-3 sm:pl-4 @min-[59rem]/auth:gap-x-3.5">
        {/* A phone gets the small mark: the md plate is up to 100px wide. */}
        <span className="col-start-1 row-start-1 flex sm:hidden">
          <BankLogo brand={bank.brand} size="sm" file={logoFile} />
        </span>
        <span className="col-start-1 row-start-1 hidden sm:flex">
          <BankLogo brand={bank.brand} size="md" file={logoFile} />
        </span>
        <div className="col-span-3 row-start-2 min-w-0 pr-1 sm:pr-2 @min-[59rem]/auth:col-span-1 @min-[59rem]/auth:col-start-2 @min-[59rem]/auth:row-start-1 @min-[59rem]/auth:pr-0">
          {/* Wraps rather than truncates: a bank's full name is often the only
              thing that tells two institutes in one town apart. It breaks
              between words, balanced so "eG" is not left alone on a line;
              break-words is only the last resort for a single word longer
              than the whole line. */}
          <p className="text-[15px] leading-snug font-semibold text-balance break-words text-ink">{bank.name}</p>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">
            {/* The BLZ never splits; the town may go to the next line, and the
                no-break space keeps the dot at the end of the first. */}
            {connect && bank.country && bank.name !== FINTS_CONNECT.name ? (
              // Every bank there shares one BLZ; the place says which one was picked.
              [bank.location, tr.auth.bankPicker.countries[bank.country]].filter(Boolean).join(', ')
            ) : (
              <>
                <span className="whitespace-nowrap">BLZ <span className="num">{fmtBlz(bank.blz)}</span></span>
                {bank.location && <>&nbsp;· {bank.location}</>}
              </>
            )}
          </p>
        </div>
        {/* Stacked (below lg), the word ends near the name's right edge
            rather than a pill's padding inside it: a slimmer pill pulled
            into the row's padding, its hover fill still inside the row. */}
        <Button
          variant="tertiary"
          size="sm"
          className="col-start-3 row-start-1 justify-self-end @max-[58.99rem]/auth:-mr-2 @max-[58.99rem]/auth:px-3"
          onClick={onChange}
          disabled={submitting}
        >
          {words.change}<span className="sr-only">: {words.changeBank(bank.name)}</span>
        </Button>
      </div>

      {connect && !returning && (
        <Alert tone="info" title={words.connect.title} className="mt-3">
          <p>{words.connect.text(CONNECT_PROVIDERS.some((p) => p.name === bank.name) ? bank.name : null)}</p>
          <a
            href={FINTS_CONNECT.site}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1.5 inline-block font-semibold text-accent underline-offset-4 hover:underline"
          >
            {words.connect.link}
            <ExternalIcon size={12} className="ml-1 inline-block align-[-1px]" />
            <span className="sr-only">{` ${tr.shell.opensExternally}`}</span>
          </a>
        </Alert>
      )}

      <form onSubmit={submit} noValidate className="mt-6">
        <Field
          label={loginLabel}
          htmlFor={`login${uid}`}
          error={fieldErrors.login ? words.loginMissing : undefined}
        >
          <Input
            id={`login${uid}`}
            ref={loginRef}
            value={login}
            onChange={(e) => {
              setLogin(e.target.value);
              if (fieldErrors.login) setFieldErrors({});
            }}
            autoComplete="username"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            required
            // Read-only, not disabled, while the bank is asked: a disabled
            // field drops out of the tab order and loses focus mid-wait.
            readOnly={submitting}
          />
        </Field>

        <Field
          label={secret.label}
          htmlFor={`pin${uid}`}
          // The short login leaves the hint out until something went wrong:
          // after a refused PIN, "not your card's PIN" is the one that helps.
          hint={returning && !shownError ? undefined : secret.hint}
          error={fieldErrors.pin ? secret.missing : undefined}
          className="mb-0"
        >
          <Input
            id={`pin${uid}`}
            ref={pinRef}
            type={reveal ? 'text' : 'password'}
            value={pin}
            onChange={(e) => {
              setPin(e.target.value);
              if (fieldErrors.pin) setFieldErrors({});
            }}
            onKeyDown={trackCapsLock}
            onKeyUp={trackCapsLock}
            onBlur={() => setCapsLock(false)}
            autoComplete="current-password"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            required
            readOnly={submitting}
            aria-describedby={capsLock ? capsId : undefined}
            trailing={
              <IconButton
                aria-label={words.reveal(secret.short)}
                aria-pressed={reveal}
                aria-controls={`pin${uid}`}
                onClick={() => setReveal((r) => !r)}
                disabled={submitting}
              >
                {reveal ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
              </IconButton>
            }
          />
        </Field>
        {/* The live region is always there (one that appears together with
            its text is often not heard); the visible line comes and goes. */}
        <span id={capsId} aria-live="polite" className="sr-only">{capsLock ? words.capsLock : ''}</span>
        {capsLock && (
          <p aria-hidden className="mt-2 flex items-center gap-1.5 text-[13px] leading-snug font-semibold text-ink-2">
            <AlertTriangleIcon size={15} className="text-emphasis" />
            {words.capsLock}
          </p>
        )}

        {/* The one hard requirement, said before the PIN goes anywhere:
            approval in the bank's app. Named by brand where one app holds for
            the whole brand (lib/brands.ts), so it holds for banks found by
            search too. A remembered device says the opposite below (usually
            no approval), so the two never show together. */}
        {!connect && (!returning || !!shownError) && !(remembered && !shownError) && (
          <p className="mt-3 flex items-start gap-2 text-[13px] leading-snug text-ink-3">
            <PhoneIcon size={16} className="mt-px shrink-0" />
            <span>{words.approvalHint(APPROVAL_APP[bank.brand])}</span>
          </p>
        )}

        {!returning && remembered && !shownError && (
          <Alert tone="info" title={words.rememberedTitle} icon={<ShieldIcon size={18} check />} className="mt-4" role="status">
            {words.rememberedText(secret.withIt)}
          </Alert>
        )}

        {shownError && (
          <BankAnswerAlert message={shownError} className="mt-4">
            {isBankOutage(shownError) && <p>{tr.provider.bank.tryAgainLater}</p>}
            {locked ? (
              <p className="mt-1.5 font-semibold">{words.locked}</p>
            ) : lockoutRisk && (
              <p className="mt-1.5 font-semibold">{words.lockoutRisk}</p>
            )}
          </BankAnswerAlert>
        )}

        {fingerprintNotice && !submitting && (
          <Alert tone="info" className="mt-4" role="status">{fingerprintNotice}</Alert>
        )}

        <Button type="submit" variant="primary" size="lg" block busy={submitting} className="mt-6">
          {submitting ? tr.auth.connecting : words.title}
        </Button>

        {fingerprint && !submitting && (
          <Button
            variant="secondary"
            size="lg"
            block
            className="mt-3"
            iconLeft={<FingerprintIcon size={20} />}
            onClick={() => void withFingerprint()}
          >
            {tr.android.biometric.loginButton}
          </Button>
        )}

        {hello && !submitting && (
          <Button
            variant="secondary"
            size="lg"
            block
            className="mt-3"
            iconLeft={<FingerprintIcon size={20} />}
            onClick={() => void withHello()}
          >
            {tr.settings.windowsHello.loginButton}
          </Button>
        )}

        {securityKey && !submitting && (
          <Button
            variant="secondary"
            size="lg"
            block
            className="mt-3"
            iconLeft={<ShieldIcon size={20} />}
            onClick={() => void withSecurityKey()}
          >
            {tr.settings.securityKeys.loginButton}
          </Button>
        )}

        {/* A bank that does not answer must not hold the form — or the PIN
            on the server — for minutes: after a while the login can be
            called off. */}
        <p aria-live="polite" className="sr-only">
          {submitting && slow ? words.slowCanCancel : cancelled ? words.cancelled : ''}
        </p>
        {submitting && slow && (
          <div className="mt-2 flex flex-wrap items-center justify-center gap-x-1 text-[13px] leading-snug text-ink-3">
            <span aria-hidden>{words.slow}</span>
            <Button variant="tertiary" size="sm" onClick={onCancel}>
              {tr.common.cancel}
            </Button>
          </div>
        )}
        {cancelled && !submitting && (
          <p aria-hidden className="mt-3 text-center text-[13px] leading-snug text-ink-3">{words.cancelled}</p>
        )}
      </form>

      {!connect && (!returning || !!shownError) && <LoginHelp step="credentials" />}

      {!returning && (
        <PrivacyNote
          note={connect
            ? tr.auth.privacy.connect[pinKept ? 'noteKept' : 'note']
            : pinKept ? tr.settings.linkedUnlock.privacyNote : undefined}
        />
      )}
    </>
  );
}
