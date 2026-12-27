'use client';

// The desktop app's secret for this computer (src-tauri/src/secret.rs) is
// kept here and does not open: a data folder copied from another computer or
// Windows account, or a protected store that lost it. The vault, the kept
// Umsätze and the documents are sealed under it (lib/machine-key.ts), so the
// shell never replaces it on its own. This says so once per start, on
// whichever screen the app starts with, and offers the two ways on: try
// again, or start over with a new secret (the old files stay, unopened).

import { useEffect, useState, useSyncExternalStore } from 'react';
import { useT } from '@/lib/i18n/react';
import { AlertTriangleIcon } from './icons';
import { Button, Dialog } from './ui';

const subscribeShown = (onChange: () => void) => {
  window.addEventListener('girovo:window-shown', onChange);
  document.addEventListener('visibilitychange', onChange);
  return () => {
    window.removeEventListener('girovo:window-shown', onChange);
    document.removeEventListener('visibilitychange', onChange);
  };
};
/** On screen: not behind the start window, where nobody would read it. */
const onScreen = () => document.visibilityState === 'visible' && (window.electronWindow?.shown?.() ?? true);

export function SecretLostNotice() {
  const t = useT();
  const words = t.shell.secretLost;
  const shown = useSyncExternalStore(subscribeShown, onScreen, () => false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const ask = window.electronLinkedUnlock?.state;
    if (!shown || !ask) return;
    let current = true;
    void ask().then((state) => { if (current && state === 'unreadable') setOpen(true); }, () => {});
    return () => { current = false; };
  }, [shown]);

  if (!open) return null;
  const renew = async () => {
    setBusy(true);
    setFailed(false);
    const ok = await window.electronLinkedUnlock?.renew?.().catch(() => false);
    if (ok) { window.location.reload(); return; }
    setBusy(false);
    setFailed(true);
  };
  return (
    <Dialog
      open
      onClose={busy ? undefined : () => setOpen(false)}
      title={words.title}
      icon={<AlertTriangleIcon size={20} />}
      actions={(
        <>
          <Button variant="secondary" disabled={busy} onClick={() => window.location.reload()}>{words.retry}</Button>
          <Button variant="danger" busy={busy} onClick={() => void renew()}>{words.renew}</Button>
        </>
      )}
    >
      <p className="text-[14px] leading-5 text-ink-2">{words.text}</p>
      <p className="mt-2 text-[14px] leading-5 text-ink-2">{words.renewHint}</p>
      {failed && <p role="alert" className="mt-2 text-[14px] leading-5 text-red">{words.failed}</p>}
    </Dialog>
  );
}
