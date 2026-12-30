'use client';

// Einstellungen → Updates: the one place for versions (owner, 2026-12-29).
// Girovo itself and every module in use, each with the version installed and
// the newest its channel has; one "Nach Updates suchen" for all of them; and
// how updates come (the automatic look, the channel, staged releases, a file).
// Until then the app's version and its check sat in Über Girovo's head and
// the modules had a page of their own, with a second check button.
//
// Girovo looks and tells; it installs nothing by itself. The app's newer
// version is installed from the update dialog (the row's "Details"), a
// module's right in its row: nothing of it is fetched before "Installieren".
// A module that does not pass its check is taken from the installation again
// here ("Reparieren"). Each module's info button opens what Core knows of it
// (docs/modules.md).
//
// "Weitere Module" lists what the channel has that is not installed: the
// modules Girovo installs on request, the first time a feature needs one.
// They can be installed here as well. A module Girovo runs without has
// "Entfernen" in its information; it then stands under "Weitere Module" again.
//
// Each module shows its own icon. What a module is handed of the user's data
// stands with it before it is installed, in its information afterwards, and
// at an update that asks for more. A version its publisher took back is said
// in its row: stopped when it is a security matter, else only told.
//
// The Play build has neither the updater nor modules: only Google Play's row,
// while Play has a newer version.

import { useEffect, useState, type ReactNode } from 'react';
import { fmtBytes } from '@/lib/format';
import { rich, useLocale, useT } from '@/lib/i18n/react';
import { CONTRACT_DATA } from '@/lib/contracts';
import { heldBack } from '@/lib/kernel/modules';
import { moduleEntries, withModuleValue, withoutModule } from '@/lib/module-store';
import type { ModuleAvailable, ModuleInUse } from '@/types/electron-window';
import { PlayUpdateRow } from '../android/AndroidSettings';
import { useFints } from '../FintsProvider';
import { AlertCircleIcon, CheckCircleIcon, DownloadIcon, InfoIcon, RefreshIcon } from '../icons';
import { ModuleIcon } from '../modules/ModuleIcon';
import { useAccessWords } from '../modules/ModuleNeeded';
import { BrandName, BrandPlate } from '../shell/BrandMark';
import { fmtSince } from '../shell/session';
import { Button, Dialog, IconButton, Spinner, cx } from '../ui';
import { hasNewer, isReady, updates, useUpdates } from '../updates/store';
import { checkModules, hasModulesBridge, installModule, openOffers, passes, reinstallModule, removeModule, repairModules, useModules } from './modules-store';
import { SettingItem, SettingsGroup, SwitchItem } from './rows';
import { EarlyUpdatesRow, FromFileRow, UpdateChannelRow } from './UpdateChannel';

export function UpdatesPage() {
  const t = useT();
  const { locale } = useLocale();
  const u = t.shell.updates;
  const words = t.settings.updatesPage;
  const m = t.settings.modulesPage;
  const { state } = useUpdates();
  const modules = useModules();
  const accessOf = useAccessWords();
  // The module whose information is open; it stays named while its dialog closes.
  const [info, setInfo] = useState<{ id: string; open: boolean } | null>(null);
  const withModules = hasModulesBridge();
  // A module that was removed has no information left: its dialog does not come back when it is installed again.
  const inUse = modules.status?.modules;
  useEffect(() => {
    if (info && inUse && !inUse.some((mod) => mod.id === info.id)) setInfo(null);
  }, [info, inUse]);
  if (!state && !withModules) {
    return (
      <SettingsGroup>
        <PlayUpdateRow />
      </SettingsGroup>
    );
  }

  const { status, unreadable, busy, repairFailed, installing, installFailed, installed, newest, looking, looked, lookFailed, available, removing, removeFailed } = modules;
  const offers = openOffers(modules);
  // What the channel has for Girovo: a newer version, or the way back to an
  // older one (after leaving a preview channel), which is no update.
  const offered = state && hasNewer(state) ? state.release : null;
  const newer = offered && !offered.back ? offered : null;
  const back = offered?.back ? offered : null;
  const count = (newer ? 1 : 0) + offers.length;
  const broken = withModules && (unreadable || (!!status && !passes(status)));
  const takenBack = withModules && !!status?.modules.some((mod) => mod.state === 'ok' && mod.withdrawn);
  const searching = state?.phase === 'checking' || looking || busy === 'check';
  const checkedAt = state?.checkedAt ?? looked;
  const pct = state && state.total > 0 ? Math.min(100, Math.floor((state.received / state.total) * 100)) : 0;

  const nameOf = (mod: ModuleInUse | ModuleAvailable) => mod.name[locale] || mod.name.de || (m.names as Record<string, string>)[mod.id] || mod.id;
  const whyNot = (reason: string, fresh: boolean) => (reason === 'network' ? m.installFailed.network : reason === 'io' ? m.installFailed.io : fresh ? m.installFailed.refusedModule : m.installFailed.refused);
  const problemOf = (mod: ModuleInUse) => (m.problems as Record<string, string>)[mod.problem ?? 'missing'] ?? m.problems.content;

  // What the page says first, by what needs the user most.
  let head: { icon: ReactNode; title: string; summary?: ReactNode; alert?: boolean };
  const since = checkedAt != null ? rich(u.lastChecked(<span className="tnum">{fmtSince(checkedAt)}</span>)) : undefined;
  if (searching) {
    head = { icon: <Spinner size={20} />, title: u.checking };
  } else if (broken) {
    head = unreadable
      ? { icon: <AlertCircleIcon className="text-red" />, title: m.unreadable, summary: m.unreadableHint, alert: true }
      : { icon: <AlertCircleIcon className="text-red" />, title: m.bad, alert: true };
  } else if (count > 0) {
    head = { icon: <DownloadIcon className="text-accent" />, title: words.status.available(count), summary: since };
  } else if (back) {
    head = { icon: <DownloadIcon className="text-accent" />, title: u.backTo(back.version), summary: since };
  } else if (state?.error) {
    // Only a search that failed is called one; a download or an install says its own sentence.
    head = state.error.during === 'check'
      ? { icon: <InfoIcon />, title: words.status.failed, summary: state.error.message }
      : { icon: <AlertCircleIcon className="text-red" />, title: state.error.message, alert: true };
  } else if (!state && lookFailed) {
    // No updater of Girovo's own here (a Store copy): the modules' list is all that was asked.
    head = { icon: <InfoIcon />, title: words.status.failed, summary: since };
  } else if (takenBack) {
    // Nothing to install, and a version in use was taken back: not "Alles ist aktuell".
    head = { icon: <AlertCircleIcon className="text-red" />, title: m.taken.head, summary: since, alert: true };
  } else if (state ? state.phase === 'current' : looked != null) {
    // Girovo's own answer came, the modules' list did not: said as it is.
    head = withModules && lookFailed
      ? { icon: <CheckCircleIcon className="text-green" />, title: words.status.appOnly, summary: words.status.modulesUnknown }
      : { icon: <CheckCircleIcon className="text-green" />, title: words.status.current, summary: since };
  } else {
    head = { icon: <InfoIcon />, title: words.status.never, summary: withModules && lookFailed ? words.status.modulesUnknown : undefined };
  }

  // A module in use whose copy no longer passes is listed to install anew: it has its row above.
  const more = available.filter((mod) => !status?.modules.some((used) => used.id === mod.id));
  const check = () => {
    if (state) void updates.check();
    if (withModules) checkModules();
  };
  const shown = info ? status?.modules.find((mod) => mod.id === info.id) : undefined;

  return (
    <>
      <SettingsGroup>
        <SettingItem
          setting="updates"
          icon={head.icon}
          title={<span role="status">{head.title}</span>}
          summary={head.summary}
          alert={head.alert}
          trailing={(
            <Button variant="secondary" size="sm" iconLeft={<RefreshIcon size={16} />} disabled={searching || !!busy || !!installing || !!removing} onClick={check}>
              {t.shell.checkForUpdates}
            </Button>
          )}
        />
      </SettingsGroup>

      <SettingsGroup title={withModules ? words.versions : undefined}>
        {state && (
          <SettingItem
            icon={<BrandPlate size={24} />}
            title={<BrandName />}
            summary={<Versions installed={state.current} newest={newer ? newer.version : state.phase === 'current' ? state.current : null} newer={!!newer} />}
            below={offered && (state.phase === 'downloading' || isReady(state)) ? (
              <span className="tnum block text-[14px] leading-5 font-medium text-accent">
                {state.phase === 'downloading' ? u.loadingPct(pct) : u.readyTag}
              </span>
            ) : back ? (
              <span className="tnum block text-[14px] leading-5 text-ink-2">{u.backTo(back.version)}</span>
            ) : undefined}
            trailing={offered ? (
              <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => updates.openDialog()}>{u.details}</Button>
            ) : state.installed ? (
              <Button variant="tertiary" size="sm" aria-haspopup="dialog" onClick={() => updates.openDialog()}>{u.whatsNewAsk}</Button>
            ) : undefined}
          />
        )}
        {status?.modules.map((mod) => {
          const good = mod.state === 'ok';
          // A newer version is offered only for a module that passes: a broken one is repaired first.
          const offer = good ? offers.find((o) => o.id === mod.id) : undefined;
          const failed = offer && installFailed?.id === mod.id ? installFailed.reason : null;
          // The installer brings the modules Girovo needs. Any other is repaired by installing it anew.
          const anew = !good && !mod.required;
          const anewFailed = anew && installFailed?.id === mod.id ? installFailed.reason : null;
          const name = nameOf(mod);
          // The list's version is "Neueste" when this copy can take it or already has it.
          // One it cannot take (an older one, or one for a newer Girovo) is not shown as a goal nobody can reach.
          const listed = newest[mod.id] ?? null;
          const newestShown = offer ? offer.version : listed === mod.version ? listed : null;
          // A version taken back: stopped, or only told. Either way its newer version is what helps.
          const taken = good && mod.withdrawn ? (mod.stopped ? m.taken.stopped : m.taken[mod.withdrawn]) : null;
          // A version that does not name the data its contracts carry is not asked (lib/kernel/modules.ts heldBack).
          // Only the contracts this build knows count: a module may offer one from a newer Girovo.
          const held = good && !taken && !!mod.script && Object.keys(mod.provides).some((contract) => Object.prototype.hasOwnProperty.call(CONTRACT_DATA, contract) && heldBack(mod, contract) === 'access');
          // Data the newer version asks for that this one does not have: said before it is installed, whatever else the row says.
          const wider = offer ? (offer.data ?? []).filter((kind) => !(mod.data ?? []).includes(kind)) : [];
          // "There is no update" is only said once the list was looked at.
          const notice = taken
            ? [taken, offer ? m.taken.update : looked != null ? m.taken.noUpdate : ''].filter(Boolean).join(' ')
            : held ? (offer ? m.taken.held : looked != null ? m.taken.heldNoUpdate : m.taken.heldUnknown) : null;
          const quiet = installing === mod.id || !!failed;
          const repairWord = (anew ? anewFailed : repairFailed) ? m.again : m.repair;
          const installWord = failed ? m.again : m.install;
          return (
            <SettingItem
              key={mod.id}
              icon={<ModuleIcon svg={mod.icon} />}
              title={name}
              alert={!good || !!taken}
              summary={anew
                ? `${problemOf(mod)}. ${installing === mod.id ? m.installing : anewFailed ? whyNot(anewFailed, true) : m.reinstallHint}`
                : !good
                ? `${problemOf(mod)}. ${busy === 'repair' ? m.repairing : repairFailed ? m.repairFailed : m.repairHint}`
                : installing === mod.id
                  ? <span role="status">{m.installing}</span>
                  : failed
                    ? <span role="status">{whyNot(failed, false)}</span>
                    : removeFailed === mod.id
                      ? <span role="status">{m.removeFailed}</span>
                      : <Versions installed={mod.version} newest={newestShown} newer={!!offer} />}
              below={!quiet && (notice || wider.length > 0)
                ? (
                  <>
                    {notice && <span className={cx('block text-[14px] leading-5', taken ? 'text-red' : 'text-ink-2')}>{notice}</span>}
                    {wider.length > 0 && <span className="block text-[14px] leading-5 text-ink-2">{m.newAccess(accessOf(wider))}</span>}
                  </>
                )
                // A version installed just now is used from the next start.
                : good && !offer && installed.includes(mod.id) ? <span className="block text-[14px] leading-5 text-ink-2">{m.afterRestart}</span> : undefined}
              trailing={(
                <span className="flex items-center gap-1">
                  {anew ? (
                    <Button variant="secondary" size="sm" aria-label={words.actionFor(repairWord, name)} busy={installing === mod.id} disabled={!!busy || !!installing || !!removing} onClick={() => void reinstallModule(mod.id)}>
                      {repairWord}
                    </Button>
                  ) : !good ? (
                    <Button variant="secondary" size="sm" aria-label={words.actionFor(repairWord, name)} busy={busy === 'repair'} disabled={!!busy || !!installing || !!removing} onClick={() => void repairModules()}>
                      {repairWord}
                    </Button>
                  ) : offer ? (
                    <Button variant="secondary" size="sm" aria-label={words.actionFor(installWord, name)} busy={installing === mod.id} disabled={!!installing || !!busy || !!removing} onClick={() => void installModule(mod.id, offer.version)}>
                      {installWord}
                    </Button>
                  ) : null}
                  <IconButton size="md" aria-label={words.info(name)} aria-haspopup="dialog" onClick={() => setInfo({ id: mod.id, open: true })}>
                    <InfoIcon size={20} />
                  </IconButton>
                </span>
              )}
            />
          );
        })}
      </SettingsGroup>

      {withModules && !unreadable && more.length > 0 && (
        <SettingsGroup title={m.more}>
          {more.map((mod) => {
            const name = nameOf(mod);
            const failed = installFailed?.id === mod.id ? installFailed.reason : null;
            const what = mod.summary[locale] || mod.summary.de || '';
            // The size is not known of a module removed just now, until the next look.
            const size = mod.bytes > 0 ? fmtBytes(mod.bytes) : '';
            const installWord = failed ? m.again : m.install;
            return (
              <SettingItem
                key={mod.id}
                icon={<ModuleIcon svg={mod.icon} />}
                title={name}
                // What it would be handed: said before "Installieren", which is the yes to it.
                below={installing !== mod.id && !failed ? <span className="block text-[14px] leading-5 text-ink-2">{m.accessLine(accessOf(mod.data ?? []))}</span> : undefined}
                summary={installing === mod.id
                  ? <span role="status">{m.installing}</span>
                  : failed
                    ? <span role="status">{whyNot(failed, true)}</span>
                    : what && size ? m.withSize(what, size) : what || size || undefined}
                trailing={(
                  <Button variant="secondary" size="sm" aria-label={words.actionFor(installWord, name)} busy={installing === mod.id} disabled={!!installing || !!busy || !!removing} onClick={() => void installModule(mod.id, mod.version)}>
                    {installWord}
                  </Button>
                )}
              />
            );
          })}
        </SettingsGroup>
      )}

      {state && (
        <SettingsGroup title={words.how}>
          <AutoCheckRow />
          {/* Stable or Nightly. */}
          <UpdateChannelRow />
          {/* Staged releases at once, like Windows Update's switch. */}
          <EarlyUpdatesRow />
          {/* A Setup.exe downloaded by hand, checked against the signed releases. */}
          <FromFileRow />
        </SettingsGroup>
      )}

      {shown && (
        <ModuleInfo
          open={!!info?.open}
          module={shown}
          name={nameOf(shown)}
          problem={shown.state !== 'ok' ? problemOf(shown) : null}
          newest={openOffers(modules).find((o) => o.id === shown.id)?.version ?? (newest[shown.id] === shown.version ? shown.version : null)}
          onClose={() => setInfo((now) => now && { ...now, open: false })}
          // Only a module Girovo runs without, and not while another change is under way.
          onRemove={shown.required || installing || busy ? undefined : () => void removeModule(shown.id)}
          removing={removing === shown.id}
        />
      )}
    </>
  );
}

/**
 * The version installed and the newest the channel has, one under the other
 * with their figures in a column, so the eye compares them down the page.
 * The newest is left out until a look has told it.
 */
function Versions({ installed, newest, newer }: { installed: string | null; newest: string | null; newer: boolean }) {
  const words = useT().settings.updatesPage;
  const figure = 'tnum [overflow-wrap:anywhere]';
  return (
    <span className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3">
      {installed && (
        <>
          <span>{words.installed}</span>
          <span className={cx(figure, 'text-ink')}>{installed}</span>
        </>
      )}
      {newest && (
        <>
          <span>{words.newest}</span>
          <span className={cx(figure, newer ? 'font-medium text-accent' : 'text-ink')}>{newest}</span>
        </>
      )}
    </span>
  );
}

/**
 * "Automatisch nach Updates suchen": Girovo asks at start and every six
 * hours, and only tells. Until 2026-12-29 the installed Windows app's switch
 * also installed at the next start, and it lived in the update dialog.
 * An unpackaged build never looks on its own; a switch would only mislead.
 */
function AutoCheckRow() {
  const u = useT().shell.updates;
  const { state } = useUpdates();
  if (!state || state.kind === 'dev') return null;
  return (
    <SwitchItem
      icon={<RefreshIcon />}
      title={u.auto}
      summary={u.autoHint}
      checked={state.auto}
      onChange={(on) => void updates.setAuto(on)}
    />
  );
}

/** What Core knows of one module: its versions, who made and signed it, how large it is and where it lies. */
function ModuleInfo({ open, module: mod, name, problem, newest, onClose, onRemove, removing }: {
  open: boolean; module: ModuleInUse; name: string; problem: string | null; newest: string | null; onClose: () => void;
  /** Takes the module out of use; missing for one Girovo needs. */
  onRemove?: () => void; removing: boolean;
}) {
  const t = useT();
  const { locale } = useLocale();
  const rows = t.settings.updatesPage.infoRows;
  const accessOf = useAccessWords();
  const access = accessOf(mod.data ?? []);
  // What the module keeps with the profile: it stays when the module is removed, and goes here.
  const { vault, updateVault, toast } = useFints();
  const own = Object.keys(moduleEntries(vault?.moduleData, mod.id)).length;
  const deleteOwn = () => {
    const kept = moduleEntries(vault?.moduleData, mod.id);
    const write = (next: (data: Record<string, string>) => Record<string, string>) => updateVault((v) => {
      const data = next(v.moduleData ?? {});
      const { moduleData: _was, ...rest } = v;
      return Object.keys(data).length ? { ...rest, moduleData: data } : rest;
    });
    write((data) => withoutModule(data, mod.id));
    toast(rows.ownDeleted(name), 'info', 6500, {
      label: rows.ownUndo,
      // Back as it was. What the module has written meanwhile stays, and what no longer fits beside it stays out.
      run: () => write((data) => {
        const fresh = moduleEntries(data, mod.id);
        let next = data;
        for (const [key, value] of Object.entries(kept)) if (!(key in fresh)) next = withModuleValue(next, mod.id, key, value) ?? next;
        return next;
      }),
    });
  };
  const label = 'text-ink-2';
  const value = 'min-w-0 text-ink';
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      picture={<ModuleIcon svg={mod.icon} size={40} />}
      title={name}
      description={mod.summary[locale] || mod.summary.de || undefined}
      // Removing is the one thing here that takes something away: red, and the focus stays on the way out.
      actions={(
        <>
          <Button variant={onRemove ? 'secondary' : 'primary'} data-autofocus disabled={removing} onClick={onClose}>{t.common.close}</Button>
          {onRemove && <Button variant="danger" busy={removing} onClick={onRemove}>{t.settings.modulesPage.remove}</Button>}
        </>
      )}
    >
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2.5 text-[14px] leading-5">
          <dt className={label}>{rows.state}</dt>
          <dd className={cx(value, (problem || mod.withdrawn) && 'text-red')}>{problem ?? (mod.stopped ? rows.stopped : mod.withdrawn ? rows.withdrawn : rows.ok)}</dd>
          {mod.version && (
            <>
              <dt className={label}>{rows.version}</dt>
              <dd className={cx(value, 'tnum')}>{mod.version}</dd>
            </>
          )}
          {newest && (
            <>
              <dt className={label}>{rows.newest}</dt>
              <dd className={cx(value, 'tnum')}>{newest}</dd>
            </>
          )}
          {mod.publisher && (
            <>
              <dt className={label}>{rows.publisher}</dt>
              <dd className={value}>{mod.publisher}</dd>
            </>
          )}
          {mod.state === 'ok' && (
            <>
              <dt className={label}>{rows.signature}</dt>
              <dd className={value}>{mod.signedBy ? rows.signedBy((rows.keys as Record<string, string>)[mod.signedBy] ?? mod.signedBy) : rows.unsigned}</dd>
              <dt className={label}>{rows.size}</dt>
              <dd className={cx(value, 'tnum')}>{rows.sizeOf(fmtBytes(mod.bytes), mod.files)}</dd>
            </>
          )}
          {mod.state === 'ok' && (
            <>
              <dt className={label}>{rows.access}</dt>
              <dd className={value}>{access.charAt(0).toLocaleUpperCase(locale) + access.slice(1)}</dd>
              {mod.script && (
                <>
                  <dt className={label}>{rows.internet}</dt>
                  <dd className={value}>{rows.noInternet}</dd>
                </>
              )}
            </>
          )}
          {own > 0 && (
            <>
              <dt className={label}>{rows.own}</dt>
              <dd className={value}>
                {rows.ownKept(own)}
                <Button variant="tertiary" size="xs" className="mt-1 -ml-3 flex" data-module-own-delete onClick={deleteOwn}>{rows.ownDelete}</Button>
              </dd>
            </>
          )}
          <dt className={label}>{rows.id}</dt>
          <dd className={cx(value, 'select-text [overflow-wrap:anywhere]')}>{mod.id}</dd>
          {mod.dir && (
            <>
              <dt className={label}>{rows.folder}</dt>
              <dd className={cx(value, 'select-text [overflow-wrap:anywhere]')}>{mod.dir}</dd>
            </>
          )}
      </dl>
    </Dialog>
  );
}
