'use client';

// The Android app's own rows of the Einstellungen page (components/settings/
// Settings.tsx), each placed in its section there: what the phone's integrity
// check found and fingerprint login under Sicherheit, the category guess with
// Gemini Nano under Kategorien, Play's updates under Über Girovo. The colours
// and light or dark are the phone's (mobile/bridges/appearance.ts) — not a
// setting here. Each talks to the phone runtime (window.girovoMobile,
// mobile/runtime.ts); none of them exists on the desktop or the website,
// where each renders nothing.

import { useEffect, useState, useSyncExternalStore } from 'react';
import { integrityClass, keepsNothing, mayAllowSaving, mayUseFingerprint } from '@/lib/device-integrity';
import { fmtBytes } from '@/lib/format';
import { useIntegrity } from './IntegrityNotice';
import { SaveAnywayWarning } from './SaveAnyway';
import { useT } from '@/lib/i18n/react';
import { IS_ANDROID } from '@/lib/platform';
import { useFints } from '../FintsProvider';
import { AlertCircleIcon, CheckCircleIcon, DownloadIcon, EyeOffIcon, FingerprintIcon, AiMarkIcon, XCircleIcon } from '../icons';
import { ActionItem, SettingItem, SwitchItem } from '../settings/rows';
import { Button, Dialog, Progress, Tag, cx } from '../ui';
import { useDemo } from '../demo/demo-mode';

/**
 * On for the login this session belongs to — the first bank's, the one the
 * app opens with: turning it on seals that login's PIN behind a fingerprint,
 * and the PINs of the further banks logged in beside it; turning it off
 * deletes them all. A further bank logged in later is sealed beside them
 * after a fingerprint of its own (the provider's offerSeal).
 */
export function FingerprintSwitch() {
  const t = useT();
  const b = t.android.biometric;
  const { bank, sessionId, userId, links, toast, profile } = useFints();
  const integrity = useIntegrity();
  // The made-up bank has no PIN to seal: the phone's real fingerprint stays out of it.
  const demo = useDemo();
  const [available, setAvailable] = useState<GirovoBiometricState | null>(null);
  const [on, setOn] = useState(false);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    const mobile = window.girovoMobile;
    if (demo || !mobile || !bank || !userId) return;
    let live = true;
    void mobile.biometric.state().then((s) => live && setAvailable(s));
    void mobile.biometric.isOn(bank.blz, userId).then((e) => live && setOn(e));
    return () => {
      live = false;
    };
  }, [bank, userId, demo]);

  // Girovo 7: with the profile open, its own fingerprint row (ProfileGroup) is the one.
  if (demo || profile.open || !available || !bank || !userId || !sessionId || integrity === undefined) return null;
  // Turning it on stores the PIN on the phone: on an unsafe one only once the
  // user lets Girovo keep its data there anyway. Off stays possible — it
  // deletes what an earlier start sealed.
  const refused = !mayUseFingerprint(integrity) && !on;

  const change = async (next: boolean) => {
    const mobile = window.girovoMobile;
    if (!mobile || working) return;
    setWorking(true);
    try {
      if (next) {
        const linked = links.flatMap((l) => (l.sessionId ? [l.sessionId] : []));
        const result = await mobile.biometric.enroll(sessionId, linked, {
          title: b.enrollTitle,
          subtitle: b.enrollSubtitle(bank.name, linked.length),
          cancel: b.cancel,
        });
        if (result === 'enrolled') {
          setOn(true);
          toast(b.nowOn, 'success');
        } else if (result === 'failed') {
          toast(b.enrollFailed, 'error');
        } else if (result === 'notYet') {
          // The bank has not answered for this login yet: its first Umsätze will.
          toast(t.history.server.notYet, 'info');
        }
      } else {
        await mobile.biometric.forget(bank.blz, userId);
        setOn(false);
        toast(b.nowOff, 'info');
      }
    } finally {
      setWorking(false);
    }
  };

  return (
    <SwitchItem
      icon={<FingerprintIcon />}
      checked={on}
      onChange={(next) => void change(next)}
      disabled={!available.available || working || refused}
      title={b.label}
      summary={refused ? t.android.integrity.noFingerprint : available.available ? b.hint : b.unavailable[available.reason ?? 'unavailable']}
    />
  );
}

/** "Screenshots sperren", in the iPhone app, where its iOS can do it; on until it is turned off here. */
export function ScreenshotSwitch() {
  const s = useT().android.screenshots;
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void window.girovoMobile?.screenshots?.state().then((r) => live && r.supported && setOn(r.secure));
    return () => {
      live = false;
    };
  }, []);
  if (on === null) return null;
  const change = async (next: boolean) => {
    if (await window.girovoMobile?.screenshots?.block(next)) setOn(next);
  };
  return <SwitchItem icon={<EyeOffIcon />} checked={on} onChange={(next) => void change(next)} title={s.label} summary={s.hint} />;
}

/**
 * Whether this phone sorts with Gemini Nano (mobile/bridges/categories.ts).
 * Nothing to switch: where Android has it, it works; where Android is still
 * fetching it, that is said; where the phone has none, "Nicht unterstütztes
 * Telefon" and the rules sort alone.
 */
/** How long AICore may take to begin a download before the row says it has not. */
const NOT_STARTED_MS = 60_000;

export function NanoRow() {
  const t = useT();
  const m = t.android.categories;
  const [status, setStatus] = useState<GirovoNanoStatus | null>(null);
  // Asked for, but AICore has not begun: only its own callbacks say it has
  // (`started`, a size). After a minute of that, the row says so — and what helps.
  const begun = status?.state === 'downloading' && (!!status.started || (status.total ?? 0) > 0 || (status.received ?? 0) > 0);
  const waiting = status?.state === 'downloading' && !begun;
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    setStalled(false);
    if (!waiting) return;
    const timer = setTimeout(() => setStalled(true), NOT_STARTED_MS);
    return () => clearTimeout(timer);
  }, [waiting]);

  useEffect(() => {
    const categories = window.girovoMobile?.categories;
    if (!categories) return;
    let live = true;
    void categories.status().then((s) => live && setStatus(s));
    const off = categories.onStatus((s) => live && setStatus(s));
    return () => {
      live = false;
      off();
    };
  }, []);

  const categories = typeof window === 'undefined' ? undefined : window.girovoMobile?.categories;
  if (!categories || !status) return null;

  const download = async () => {
    setStatus({ state: 'downloading' });
    setStatus(await categories.download());
  };

  if (status.state === 'unsupported') {
    return (
      <SettingItem
        tone="ai"
        icon={<AiMarkIcon />}
        title={m.title}
        summary={status.reason === 'update' ? m.update : status.reason === 'aicore' ? m.aicore : m.unsupportedHint}
        below={(
          <>
            <Tag className="mt-2">{m.unsupported}</Tag>
            {/* AICore's own answer for each model variant, once and small — something to report, as a bank's code is. */}
            {status.probed && (
              <span className="mt-1.5 block text-[12.5px] leading-snug break-words text-ink-2">{m.aicoreSaid}: {status.probed}</span>
            )}
          </>
        )}
      />
    );
  }

  const total = status.total ?? 0;
  return (
    <SettingItem
      tone="ai"
      icon={<AiMarkIcon />}
      title={m.title}
      summary={m.hint}
      // Android has it, and it sorts: a small confirmation, in Credit Green.
      trailing={status.state === 'available' && (
        <span className="grid size-6 place-items-center text-green">
          <CheckCircleIcon size={22} strokeWidth={2} />
          <span className="sr-only">{m.running}</span>
        </span>
      )}
      below={status.state === 'downloading' && stalled ? (
        <span className="mt-1.5 block">
          <span className="block text-[13px] leading-snug font-medium text-ink">{m.notStarted}</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-ink-2">{m.notStartedHint}</span>
        </span>
      ) : status.state === 'downloading' ? (
        <span className="mt-2.5 block">
          <span className="flex items-baseline justify-between gap-3 text-[13px] leading-snug text-ink-2">
            <span className="min-w-0">{m.downloading}</span>
            {total > 0 && (
              <span className="tnum shrink-0">{m.downloadProgress(fmtBytes(status.received ?? 0, { unitOf: total, bare: true }), fmtBytes(total))}</span>
            )}
          </span>
          {total > 0 && <Progress value={((status.received ?? 0) / total) * 100} label={m.downloading} className="mt-1.5" />}
        </span>
      ) : status.state === 'downloadable' ? (
        <span className="mt-1.5 block">
          <span className="block text-[13px] leading-snug text-ink-2">{m.downloadable}</span>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => void download()}>{m.downloadNow}</Button>
        </span>
      ) : undefined}
    />
  );
}

/**
 * What the phone's integrity check found (lib/device-integrity.ts), said
 * always — the login warns only about a modified phone or a foreign copy.
 * The row gives the verdict as its mark and in a few words; pressed, it says
 * it in full, with what follows from it.
 */
export function IntegrityRow() {
  const t = useT();
  const m = t.android.integrity;
  const integrity = useIntegrity();
  const [open, setOpen] = useState(false);
  const [warning, setWarning] = useState(false);
  if (!IS_ANDROID || integrity === undefined) return null;
  const device = integrity?.device ?? 'unknown';
  const foreign = integrity?.copy === 'foreign';
  const bad = foreign || device === 'modified';
  const nothing = keepsNothing(integrity);
  // Kept anyway, past the warning: said in red wherever "keeps nothing" would stand.
  const kept = !!integrity?.savingAllowed && mayAllowSaving(integrity);
  // The way to the red warning, in plain sight: only where saving may be allowed and is not.
  const canAllow = nothing && mayAllowSaving(integrity);
  // The verdict as the row's mark, one for each of its three answers
  // (integrityClass): a check in Credit Green for a phone its hardware
  // vouches for, a cross in Soll Red for a modified phone or a foreign copy,
  // and the warning's orange mark where neither is shown: a phone that cannot
  // prove anything, or one with a sign of root beside its proof (amber is
  // Vorgemerkt's alone).
  const mark = bad
    ? <XCircleIcon className="text-red" strokeWidth={2} />
    : integrityClass(device) === 'insufficient'
      ? <AlertCircleIcon className="text-emphasis" strokeWidth={2} />
      : <CheckCircleIcon className="text-green" strokeWidth={2} />;
  return (
    <>
      <ActionItem
        icon={mark}
        title={m.title}
        summary={(
          <span className={cx((bad || kept) && 'text-red')}>
            {foreign ? m.foreignShort : m.short[device]}
            {nothing && ` · ${m.keepsNothingShort}`}
            {kept && ` · ${m.saveAnyway.keptShort}`}
          </span>
        )}
        onClick={() => setOpen(true)}
      />
      {open && !warning && (
        <Dialog
          open
          onClose={() => setOpen(false)}
          title={m.title}
          actions={<Button variant="primary" data-autofocus onClick={() => setOpen(false)}>{t.common.close}</Button>}
        >
          <div className="flex flex-col gap-3 text-[15px] leading-normal text-ink-2">
            {/* A modified phone is said in Soll Red, as the login's warning says it. */}
            <p className={cx(device === 'modified' && 'text-red')}>{m[device]}</p>
            {/* What was found, where the user can do something about it: an app they can remove. */}
            {device === 'inconclusive' && integrity?.doubt?.includes('manager') && <p>{m.inconclusiveManager}</p>}
            {foreign && <p className="text-red">{m.foreign}</p>}
            {integrity?.copy === 'development' && <p>{m.development}</p>}
            {nothing && <p className="text-ink">{m.keepsNothing}</p>}
            {canAllow && (
              <Button variant="tertiary" size="sm" className="-ml-3 self-start" onClick={() => setWarning(true)}>
                {m.saveAnyway.open}
              </Button>
            )}
            {kept && (
              <>
                <p className="font-semibold text-red">{m.saveAnyway.kept}</p>
                <Button variant="tertiary" size="sm" className="-ml-3 self-start" onClick={() => window.girovoMobile?.chooseSaving(null)}>
                  {m.saveAnyway.revoke}
                </Button>
              </>
            )}
          </div>
        </Dialog>
      )}
      {warning && integrity && (
        <SaveAnywayWarning
          verdict={integrity.device}
          onCancel={() => {
            setWarning(false);
            setOpen(false);
          }}
        />
      )}
    </>
  );
}

type PlayUpdate = Awaited<ReturnType<GirovoMobile['playUpdate']>>;

// What Google Play said last, shared: the row asks again each time it shows,
// Einstellungen' list of pages (the Updates page) reads the answer.
let playNow: PlayUpdate | null = null;
let playAsked = false;
let playAsking = false;
const playListeners = new Set<() => void>();
const onPlay = (fn: () => void) => {
  playListeners.add(fn);
  return () => {
    playListeners.delete(fn);
  };
};
function askPlay() {
  const mobile = typeof window === 'undefined' ? undefined : window.girovoMobile;
  if (!mobile || playAsking) return;
  playAsked = true;
  playAsking = true;
  void mobile.playUpdate().then((p) => {
    playNow = p;
  }, () => {
    playNow = null;
  }).finally(() => {
    playAsking = false;
    playListeners.forEach((fn) => fn());
  });
}

/**
 * Whether Google Play has a newer version (the Play build; elsewhere never),
 * null until it answered. `fresh` asks again; else it asks only the first time.
 */
export function usePlayUpdate(fresh = false): PlayUpdate | null {
  const play = useSyncExternalStore(onPlay, () => playNow, () => null);
  useEffect(() => {
    if (fresh || !playAsked) askPlay();
  }, [fresh]);
  return play;
}

/**
 * The Google Play build: when Play has a newer version, its own in-app
 * update, right here. Play may not be bypassed — the GitHub build's updater
 * (components/updates) is not in this build at all.
 */
export function PlayUpdateRow() {
  const t = useT();
  const u = t.android.updates;
  const play = usePlayUpdate(true);
  if (!play?.available) return null;
  // Play's own flow takes over from here: no dialog of Girovo's.
  return (
    <ActionItem
      icon={<DownloadIcon />}
      title={u.playUpdate}
      summary={u.playAvailable}
      haspopup={false}
      onClick={() => void play.start()}
    />
  );
}
