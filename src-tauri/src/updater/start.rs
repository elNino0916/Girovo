// The update a restart was asked for ("Jetzt neu starten und installieren",
// --update; the installed copy only), for the start window (splash.rs).
// Girovo installs nothing by itself (owner, 2026-12-29): a start nobody asked
// to update checks nothing here and opens the app, and a newer version is
// only told by the app's own notices. Until then a start installed whatever
// was newest unless "Updates automatisch installieren" was off.
//
// On an asked start the check runs beside whatever else the start does
// (start_check); update_at_start waits for it at most START_CHECK_LIMIT, and
// a newer release this copy can install is downloaded and installed with the
// start window showing how far it is. GitHub out of reach, a failed download
// or nothing new: Girovo opens as always, the app's own update notices saying
// the rest. A start window the user closes during the download opens Girovo
// at once; the download goes on behind it.
//
// lib.rs's start() runs on a thread of its own, so the blocking form is what it calls:
//
//   let updater = updater::get(&app);
//   let check = updater.start_check(&*splash);   // before the slow parts of the start
//   …
//   if updater.update_at_start_blocking(check, &*splash) {
//     return; // the app is quitting, and the installer starts once it has
//   }

use std::sync::Arc;
use std::time::Duration;

use tauri::async_runtime::{self, JoinHandle};

use super::engine::{Phase, UpdateState, Updater};
use super::logic::InstallKind;

/// How long a start waits for GitHub's answer before it opens Girovo anyway.
pub const START_CHECK_LIMIT: Duration = Duration::from_secs(6);
/// How often the start's download looks whether the start window is still open.
const WINDOW_LOOK: Duration = Duration::from_millis(150);

/// What update_at_start shows: the start window's own calls (splash.rs).
pub trait StartWindow: Send + Sync {
  /// "checking", "downloading" or "installing".
  fn step(&self, key: &'static str);
  /// "Nach Updates suchen" is one of this start's steps.
  fn set_checks(&self, on: bool);
  /// The version found to install, or None again.
  fn set_update(&self, version: Option<String>);
  /// How far the download is, 0–100.
  fn progress(&self, percent: f64);
  /// False once the user closed the start window: the start gives up on the update quietly.
  fn is_open(&self) -> bool {
    true
  }
}

impl StartWindow for crate::splash::Splash {
  fn step(&self, key: &'static str) {
    crate::splash::Splash::step(self, key);
  }
  fn set_checks(&self, on: bool) {
    crate::splash::Splash::set_checks(self, on);
  }
  fn set_update(&self, version: Option<String>) {
    crate::splash::Splash::set_update(self, version);
  }
  fn progress(&self, percent: f64) {
    crate::splash::Splash::progress(self, percent);
  }
  fn is_open(&self) -> bool {
    crate::splash::Splash::is_open(self)
  }
}

/// The check a start runs for the update at start, already under way.
pub struct StartCheck(JoinHandle<UpdateState>);

impl Updater {
  /// Whether this start installs an update: only the installed app, and only
  /// when the user asked for it with a restart (--update). The automatic
  /// check (PREF_AUTO) only looks and tells; it installs nothing.
  fn updates_at_start(&self) -> bool {
    !self.config().source_build && self.state().kind == InstallKind::Nsis && self.config().update_asked
  }

  /// Starts the check for the update at start and says so in the window, or
  /// None when this start does not update (not the installed app, or nobody
  /// asked).
  pub fn start_check(self: &Arc<Self>, window: &dyn StartWindow) -> Option<StartCheck> {
    if !self.updates_at_start() {
      return None;
    }
    window.set_checks(true);
    let updater = self.clone();
    // The user asked for it: a check that fails says why.
    Some(StartCheck(async_runtime::spawn(async move { updater.check(true).await })))
  }

  /// Installs what `check` found, with the window showing it. True when the
  /// installer is about to run and the app is quitting for it.
  pub async fn update_at_start(self: &Arc<Self>, check: Option<StartCheck>, window: &dyn StartWindow) -> bool {
    let Some(StartCheck(check)) = check else { return false };
    if !window.is_open() || !self.updates_at_start() {
      return false;
    }
    window.step("checking");
    // Too slow: the check goes on behind the app, whose notices say the rest.
    let Ok(Ok(found)) = tokio::time::timeout(START_CHECK_LIMIT, check).await else { return false };
    let Some(release) = found.release.clone() else { return false };
    // Whatever it is, the way back to an older release too: the user asked for it.
    if !window.is_open()
      || !release.can_install
      || !matches!(found.phase, Phase::Available | Phase::Ready)
    {
      return false;
    }
    window.set_update(Some(release.version.clone()));
    if found.phase == Phase::Available {
      window.step("downloading");
      let mut states = self.watch();
      // Its own task: a start window closed meanwhile does not cut the download off.
      let updater = self.clone();
      let mut download = async_runtime::spawn(async move { updater.download().await });
      // The window says nothing when it closes, so it is asked now and then.
      let mut look = tokio::time::interval(WINDOW_LOOK);
      let done = loop {
        tokio::select! {
          done = &mut download => break done.ok(),
          changed = states.changed() => {
            if changed.is_err() {
              break (&mut download).await.ok();
            }
            let s = states.borrow_and_update().clone();
            if s.phase == Phase::Downloading && s.total > 0 {
              window.progress(s.received as f64 / s.total as f64 * 100.0);
            }
          }
          _ = look.tick() => {
            // Closed by the user: Girovo opens now, not when the download
            // ends. The download goes on behind it, and the app's own notice
            // offers the restart once it is there.
            if !window.is_open() {
              return false;
            }
          }
        }
      };
      if !window.is_open() {
        return false;
      }
      if done.is_none_or(|s| s.phase != Phase::Ready) {
        window.set_update(None);
        return false;
      }
    }
    window.step("installing");
    if self.install().await.phase == Phase::Installing {
      return true;
    }
    window.set_update(None);
    false
  }

  /// update_at_start for a thread outside the async runtime (lib.rs start()).
  pub fn update_at_start_blocking(self: &Arc<Self>, check: Option<StartCheck>, window: &dyn StartWindow) -> bool {
    async_runtime::block_on(self.update_at_start(check, window))
  }
}
