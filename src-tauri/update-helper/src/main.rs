// girovo-update.exe: installs a downloaded Girovo update once Girovo has
// quit (docs/updater-v2.md, step 4). Girovo copies this program out of its
// installation (the installer is about to replace it), starts the copy with
// the installer, its signed SHA-256 and the installer's arguments, and quits.
// This then:
//
//   1. waits for Girovo to end (--wait-pid),
//   2. checks the installer once more against the signed hash (--sha256) —
//      a file changed after Girovo checked it is never run — and holds the
//      file from that check until it has started (shared.rs, LockedFile),
//   3. runs the installer (the arguments after `--`) and waits for it, however
//      long it takes; after 15 minutes the window says so and can be closed,
//   4. starts the new version (--app-exe) once its window has closed — the
//      installer is told not to, so Girovo never opens beside this window,
//
// in a plain Windows window: no WebView2, no Tauri, so an update still
// installs when the app itself is what is broken. A failure says what went
// wrong and offers Girovo (while it is still there) or the download page, and
// the update log (--log), where every step is noted.
// `--quiet` does the same without a window (the tests).
//
// The arguments are a contract with every Girovo since 7.1: from 7.2 on an
// older Girovo starts the newer version's copy of this program, which it
// downloads with the update. So an argument is never renamed, dropped or given
// another meaning, a new one always takes a value and is optional, and one
// this copy does not know is passed over (the tests hold 7.1's exact list).

#![cfg_attr(all(windows, not(test)), windows_subsystem = "windows")]

#[cfg(windows)]
mod card;
#[cfg_attr(not(windows), allow(dead_code))]
mod motion;
#[path = "../../src/updater/shared.rs"]
mod shared;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use shared::LockedFile;

/// How long Girovo may take to end after it handed over.
const QUIT_LIMIT: Duration = Duration::from_secs(90);
/// How long an installer runs before the window says that it takes longer.
const SLOW_AFTER: Duration = Duration::from_secs(15 * 60);
/// How long the window stays at least, its finished moment included, so a quick update is still seen (owner, 2026-11-07).
const MIN_SHOWN: Duration = Duration::from_secs(10);

// ---- what to do ----------------------------------------------------------------------

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Plan {
  pub installer: PathBuf,
  /// The installer's SHA-256 from the signed manifest, lower-case hex.
  pub sha256: String,
  pub version: String,
  /// Girovo's process, which must have ended first; 0: none to wait for.
  pub wait_pid: u32,
  /// The installed app, which this starts once its window is gone.
  pub app_exe: Option<PathBuf>,
  /// The way on when the install fails and Girovo is gone (github.com only).
  pub releases_url: String,
  pub english: bool,
  /// "Girovo", "Girovo Nightly" or "Girovo Next".
  pub name: String,
  pub quiet: bool,
  /// The update log to write to (shared::note).
  pub log: Option<PathBuf>,
  pub installer_args: Vec<String>,
}

/// The arguments that make no sense without a value.
const KNOWN: [&str; 9] = ["--installer", "--sha256", "--version", "--wait-pid", "--app-exe", "--releases-url", "--lang", "--name", "--log"];

impl Plan {
  /// The arguments Girovo starts this with (src-tauri/src/updater/helper.rs writes them).
  pub fn parse(args: &[String]) -> Result<Plan, String> {
    let mut plan = Plan { name: "Girovo".into(), ..Plan::default() };
    let mut it = args.iter().peekable();
    while let Some(a) = it.next() {
      if a == "--" {
        plan.installer_args = it.cloned().collect();
        break;
      }
      if a == "--quiet" {
        plan.quiet = true;
        continue;
      }
      // A value never begins with "--": one a newer Girovo might add without
      // a value must not swallow what comes after it.
      let Some(value) = it.next_if(|v| !v.starts_with("--")).cloned() else {
        if KNOWN.contains(&a.as_str()) {
          return Err(format!("{a} needs a value"));
        }
        continue;
      };
      match a.as_str() {
        "--installer" => plan.installer = PathBuf::from(value),
        "--sha256" => plan.sha256 = value.to_ascii_lowercase(),
        "--version" => plan.version = value,
        "--wait-pid" => plan.wait_pid = value.parse().map_err(|_| "--wait-pid is a number".to_string())?,
        "--app-exe" => plan.app_exe = Some(PathBuf::from(value)).filter(|p| !p.as_os_str().is_empty()),
        "--releases-url" => plan.releases_url = value,
        "--lang" => plan.english = value == "en",
        "--name" => plan.name = value,
        "--log" => plan.log = Some(PathBuf::from(value)),
        // From a Girovo this copy does not know: nothing it needs.
        _ => {}
      }
    }
    if plan.installer.as_os_str().is_empty() {
      return Err("--installer is missing".into());
    }
    if plan.sha256.len() != 64 || !plan.sha256.bytes().all(|b| b.is_ascii_hexdigit()) {
      return Err("--sha256 is not a SHA-256".into());
    }
    Ok(plan)
  }

  fn note(&self, line: &str) {
    if let Some(log) = &self.log {
      shared::note(log, &format!("{}: {line}", self.version));
    }
  }

  /// The update log, once there is something in it.
  pub fn log_there(&self) -> Option<&Path> {
    self.log.as_deref().filter(|p| p.is_file())
  }
}

// ---- the words ---------------------------------------------------------------------

pub struct Words {
  pub failed: &'static str,
  pub open: &'static str,
  pub download: &'static str,
  pub close: &'static str,
  /// Opens the update log.
  pub details: &'static str,
  /// Round the step's number: "Schritt" 3 "von 4".
  pub count: (&'static str, &'static str),
}

const DE: Words = Words {
  failed: "Das Update hat nicht geklappt",
  open: "Girovo öffnen",
  download: "Zur Download-Seite",
  close: "Schließen",
  details: "Details",
  count: ("Schritt", "von 4"),
};

const EN: Words = Words {
  failed: "The update didn’t work",
  open: "Open Girovo",
  download: "Go to the download page",
  close: "Close",
  details: "Details",
  count: ("Step", "of 4"),
};

impl Plan {
  pub fn words(&self) -> &'static Words {
    if self.english { &EN } else { &DE }
  }

  /// The window's heading, with the edition's name.
  pub fn title(&self) -> String {
    if self.english { format!("Updating {}", self.name) } else { format!("{} wird aktualisiert", self.name) }
  }

  /// The heading once the update is installed.
  pub fn done(&self) -> String {
    if self.english { format!("{} is up to date", self.name) } else { format!("{} ist aktuell", self.name) }
  }

  /// The line under it, just before the window goes.
  pub fn opening(&self) -> String {
    if self.english { format!("Opening {} …", self.name) } else { format!("{} wird geöffnet …", self.name) }
  }

  /// What the window says while `stage` runs.
  pub fn line(&self, stage: Stage) -> String {
    match (stage, self.english) {
      (Stage::Waiting, false) => format!("{} wird beendet …", self.name),
      (Stage::Waiting, true) => format!("Closing {} …", self.name),
      (Stage::Checking, false) => "Das Update wird geprüft …".into(),
      (Stage::Checking, true) => "Checking the update …".into(),
      (Stage::Installing, false) => "Update installieren …".into(),
      (Stage::Installing, true) => "Installing the update …".into(),
      (Stage::StillInstalling, false) => "Die Installation läuft noch …".into(),
      (Stage::StillInstalling, true) => "Still installing the update …".into(),
      (Stage::Starting, false) => "Update abschließen …".into(),
      (Stage::Starting, true) => "Finishing the update …".into(),
    }
  }

  /// The installer's arguments without the ones that have it start Girovo
  /// (Tauri's /R; --force-run for the hooks and electron-builder): with the
  /// app to start, this does that itself, after its window has closed.
  pub fn install_args(&self) -> Vec<String> {
    if self.app_exe.is_none() {
      return self.installer_args.clone();
    }
    self.installer_args.iter().filter(|a| !a.eq_ignore_ascii_case("/R") && *a != "--force-run").cloned().collect()
  }

  /// What Girovo starts with after the update: what /ARGS had for it (up to
  /// the next /option, as NSIS reads it), else --updated.
  pub fn app_args(&self) -> Vec<String> {
    let Some(at) = self.installer_args.iter().position(|a| a.eq_ignore_ascii_case("/ARGS")) else {
      return vec!["--updated".into()];
    };
    self.installer_args[at + 1..].iter().take_while(|a| !a.starts_with('/')).filter(|a| *a != "--force-run").cloned().collect()
  }

  /// "Version 6.0.2 Nightly": the version as a person reads it, not the build's
  /// whole name. Without the "Nightly" where the app's name above already says it.
  pub fn version_line(&self) -> String {
    let (core, pre) = self.version.split_once('-').unwrap_or((self.version.as_str(), ""));
    let kind = if pre.starts_with("next.") {
      " Next".to_string()
    } else if pre.starts_with("nightly.") || (pre.starts_with("preview.") && pre.len() > 12) {
      " Nightly".to_string()
    } else if let Some(n) = pre.strip_prefix("preview.").filter(|n| n.chars().all(|c| c.is_ascii_digit())) {
      format!(" Preview {n}")
    } else {
      String::new()
    };
    let kind = if self.name.ends_with(&kind) { "" } else { &kind };
    format!("Version {core}{kind}")
  }

  /// What the window says when `failure` stopped it.
  pub fn why(&self, failure: &Failure) -> String {
    match (failure, self.english) {
      (Failure::StillRunning, false) => format!("{} hat sich nicht beendet. Schließe es und versuch es noch einmal.", self.name),
      (Failure::StillRunning, true) => format!("{} didn’t close. Close it and try again.", self.name),
      (Failure::Changed, false) => "Das Update wurde verändert und wird nicht installiert.".into(),
      (Failure::Changed, true) => "The update was changed and won’t be installed.".into(),
      (Failure::NoInstaller, false) => "Das Update ließ sich nicht starten.".into(),
      (Failure::NoInstaller, true) => "The update couldn’t start.".into(),
      (Failure::InstallerFailed(code), false) => format!("Die Installation ist fehlgeschlagen (Code {code})."),
      (Failure::InstallerFailed(code), true) => format!("The installation failed (code {code})."),
    }
  }
}

// ---- the work ------------------------------------------------------------------------

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stage {
  Waiting,
  Checking,
  Installing,
  Starting,
  /// Not a step of its own: Installing has taken longer than SLOW_AFTER.
  StillInstalling,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Failure {
  StillRunning,
  Changed,
  NoInstaller,
  InstallerFailed(i32),
}

/// The plate drawn in place of a missing app icon, in 0xRRGGBB: the colour of
/// the edition `name` says (Girovo Next violet, Girovo Nightly amber, Girovo navy).
#[cfg_attr(not(windows), allow(dead_code))]
pub fn plate_of(name: &str) -> u32 {
  if name.contains("Next") {
    0x7b4fe0
  } else if name.contains("Nightly") {
    0xf5a623
  } else {
    0x0a2c5e
  }
}

/// Steps 1 to 4, telling `report` each stage as it begins and the log how it went.
pub fn run(plan: &Plan, report: &dyn Fn(Stage)) -> Result<(), Failure> {
  plan.note("update program started");
  let done = steps(plan, report, SLOW_AFTER);
  match &done {
    Ok(()) => plan.note("installed"),
    Err(failure) => plan.note(&format!("failed: {failure:?}")),
  }
  done
}

fn steps(plan: &Plan, report: &dyn Fn(Stage), slow_after: Duration) -> Result<(), Failure> {
  report(Stage::Waiting);
  if plan.wait_pid != 0 && !os::wait_for_exit(plan.wait_pid, QUIT_LIMIT) {
    return Err(Failure::StillRunning);
  }
  report(Stage::Checking);
  let not_started = |e: std::io::Error| {
    plan.note(&format!("the installer could not be started (Windows code {})", e.raw_os_error().unwrap_or(0)));
    Failure::NoInstaller
  };
  let mut installer = LockedFile::open(&plan.installer).map_err(not_started)?;
  if installer.sha256().map_err(not_started)? != plan.sha256 {
    return Err(Failure::Changed);
  }
  report(Stage::Installing);
  let mut child = Command::new(&plan.installer).args(plan.install_args()).spawn().map_err(not_started)?;
  // It runs: Windows itself keeps a running program from being changed.
  drop(installer);
  plan.note("installer started");
  let started = Instant::now();
  let mut slow = false;
  let code = loop {
    match child.try_wait() {
      Ok(Some(status)) => break status.code().unwrap_or(-1),
      Ok(None) => {
        if !slow && started.elapsed() > slow_after {
          slow = true;
          plan.note("the installer is still running, waiting for it");
          report(Stage::StillInstalling);
        }
        std::thread::sleep(Duration::from_millis(200));
      }
      Err(e) => return Err(not_started(e)),
    }
  };
  plan.note(&format!("installer ended after {} s with code {code}", started.elapsed().as_secs()));
  if code != 0 {
    return Err(Failure::InstallerFailed(code));
  }
  report(Stage::Starting);
  Ok(())
}

/// Step 4: the new version, unless something already started it.
pub fn start_app(plan: &Plan) {
  let Some(app) = plan.app_exe.as_deref() else { return };
  if !app.is_file() || os::running(&app.to_string_lossy()) {
    return;
  }
  let mut command = Command::new(app);
  command.args(plan.app_args());
  if let Some(dir) = app.parent() {
    command.current_dir(dir);
  }
  if let Err(e) = command.spawn() {
    plan.note(&format!("Girovo could not be started (Windows code {})", e.raw_os_error().unwrap_or(0)));
  }
}

/// The way on after a failure: Girovo while it is still there, else the download page.
pub enum WayOn {
  Open(PathBuf),
  Download(String),
  None,
}

pub fn way_on(plan: &Plan) -> WayOn {
  match plan.app_exe.as_ref() {
    Some(app) if app.exists() => WayOn::Open(app.clone()),
    _ if plan.releases_url.starts_with("https://github.com/") => WayOn::Download(plan.releases_url.clone()),
    _ => WayOn::None,
  }
}

/// The two buttons' ids. Never 1 or 2: those are Windows' IDOK and IDCANCEL,
/// which the message loop (IsDialogMessageW) sends for Enter and Esc at any
/// time, button or no button.
pub const ID_PRIMARY: usize = 101;
pub const ID_CLOSE: usize = 102;
pub const ID_DETAILS: usize = 103;
const ID_ENTER: usize = 1;
const ID_ESC: usize = 2;

/// What a command to the window asks for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pressed {
  /// The way on (way_on), then the window closes.
  Primary,
  Close,
  /// The update log; the window stays.
  Details,
}

/// What the command `id` means. Nothing while the update runs: the buttons
/// are only there after a failure, and Enter or Esc must neither start Girovo
/// under the installer nor end this window before the installer has run.
/// After a failure Enter is the way on and Esc closes.
pub fn pressed(id: usize, failed: bool) -> Option<Pressed> {
  if !failed {
    return None;
  }
  match id {
    ID_PRIMARY | ID_ENTER => Some(Pressed::Primary),
    ID_CLOSE | ID_ESC => Some(Pressed::Close),
    ID_DETAILS => Some(Pressed::Details),
    _ => None,
  }
}

fn main() {
  #[allow(unused_mut)]
  let mut args: Vec<String> = std::env::args().skip(1).collect();
  #[cfg(all(windows, debug_assertions))]
  if let Some(at) = args.iter().position(|a| a == "--snapshot") {
    let out = std::path::PathBuf::from(args.get(at + 1).cloned().unwrap_or_default());
    args.drain(at..=at + 1);
    let mut flag = |name: &str| args.iter().position(|a| a == name).map(|i| args.remove(i)).is_some();
    let (dark, failed, calm) = (flag("--dark"), flag("--failed"), flag("--calm"));
    let _ = flag("--light");
    let mut value = |name: &str| {
      args.iter().position(|a| a == name).and_then(|i| {
        let v = args.get(i + 1).and_then(|v| v.parse::<f32>().ok());
        args.drain(i..=i + 1);
        v
      })
    };
    let (dpi, at) = (value("--dpi").unwrap_or(96.0) as u32, value("--at").unwrap_or(6.0));
    if let Ok(plan) = Plan::parse(&args) {
      ui::snapshot(plan, ui::Shot { out, dark, failed, calm, dpi, at });
    }
    return;
  }
  let plan = match Plan::parse(&args) {
    Ok(plan) => plan,
    Err(err) => {
      eprintln!("girovo-update: {err}");
      std::process::exit(2);
    }
  };
  if plan.quiet {
    match run(&plan, &|stage| eprintln!("girovo-update: {stage:?}")) {
      Ok(()) => {
        start_app(&plan);
        std::process::exit(0)
      }
      Err(failure) => {
        eprintln!("girovo-update: {failure:?}");
        std::process::exit(1);
      }
    }
  }
  #[cfg(windows)]
  ui::show(plan);
  #[cfg(not(windows))]
  std::process::exit(match run(&plan, &|_| {}) {
    Ok(()) => {
      start_app(&plan);
      0
    }
    Err(_) => 1,
  });
}

// ---- Windows ---------------------------------------------------------------------------

#[cfg(windows)]
mod os {
  use std::time::Duration;
  use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WAIT_OBJECT_0};
  use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, QueryFullProcessImageNameW, WaitForSingleObject,
  };
  use windows::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId};
  use windows::core::{BOOL, PWSTR};

  /// Whether process `pid` has ended within `limit` (or was never there).
  pub fn wait_for_exit(pid: u32, limit: Duration) -> bool {
    let Ok(process) = (unsafe { OpenProcess(PROCESS_SYNCHRONIZE, false, pid) }) else { return true };
    let done = unsafe { WaitForSingleObject(process, limit.as_millis() as u32) } == WAIT_OBJECT_0;
    unsafe {
      let _ = CloseHandle(process);
    }
    done
  }

  fn image_of(pid: u32) -> Option<String> {
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
    let mut buf = [0u16; 520];
    let mut len = buf.len() as u32;
    let ok = unsafe { QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len) }.is_ok();
    unsafe {
      let _ = CloseHandle(process);
    }
    ok.then(|| String::from_utf16_lossy(&buf[..len as usize]))
  }

  struct Search {
    exe: String,
    found: bool,
  }

  unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let search = unsafe { &mut *(lparam.0 as *mut Search) };
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    if image_of(pid).is_some_and(|path| path.eq_ignore_ascii_case(&search.exe)) {
      search.found = true;
    }
    (!search.found).into()
  }

  /// Whether a process started from `exe` has a window, shown or not yet (it runs or is starting).
  pub fn running(exe: &str) -> bool {
    let mut s = Search { exe: exe.to_string(), found: false };
    unsafe {
      let _ = EnumWindows(Some(each), LPARAM(&mut s as *mut Search as isize));
    }
    s.found
  }
}

#[cfg(not(windows))]
mod os {
  use std::time::Duration;
  pub fn wait_for_exit(_pid: u32, _limit: Duration) -> bool {
    true
  }
  pub fn running(_exe: &str) -> bool {
    false
  }
}

#[cfg(windows)]
mod ui {
  //! The window (owner's pick, 2026-12-25; .impeccable/mocks/decision/updater):
  //! Windows' own title bar in Girovo's green, and on it a sheet with the icon
  //! on its turning shape, title, version and the four steps as one bar. A
  //! failure turns its step red, says why and makes room for the way on.
  //! card.rs draws it, motion.rs times it; here are the window, its messages
  //! and its two buttons (real ones, for the keyboard and screen readers, drawn
  //! as Girovo's). Light or dark as Windows is set, sharp at any scaling, and
  //! only fades where Windows' animation effects are off.

  use std::cell::RefCell;
  use std::sync::Mutex;
  use std::time::Instant;

  use windows::Win32::Foundation::{COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
  use windows::Win32::Graphics::Dwm::{DWMWA_CAPTION_COLOR, DWMWA_TEXT_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE, DwmSetWindowAttribute};
  use windows::Win32::Graphics::Gdi::*;
  use windows::Win32::Graphics::GdiPlus::{GdiplusShutdown, GdiplusStartup, GdiplusStartupInput};
  use windows::Win32::System::LibraryLoader::GetModuleHandleW;
  use windows::Win32::System::Registry::{HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RegGetValueW};
  use windows::Win32::UI::Controls::{DRAWITEMSTRUCT, ICC_STANDARD_CLASSES, INITCOMMONCONTROLSEX, InitCommonControlsEx, ODS_FOCUS, ODS_NOFOCUSRECT, ODS_SELECTED};
  use windows::Win32::UI::HiDpi::{AdjustWindowRectExForDpi, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForWindow, SetProcessDpiAwarenessContext};
  use windows::Win32::UI::Input::KeyboardAndMouse::{GetFocus, SetFocus};
  use windows::Win32::UI::Shell::ShellExecuteW;
  use windows::Win32::UI::WindowsAndMessaging::*;
  use windows::core::{BOOL, HSTRING, PCWSTR, w};

  use super::card::{Canvas, Card, Fonts, ICON, Icon, Place, RING, Say, Touch, WIDTH, colors};
  use super::motion::{FADE, Timeline, part, spring};
  use super::{Failure, ID_CLOSE, ID_DETAILS, ID_ENTER, ID_PRIMARY, Plan, Pressed, Stage, WayOn, plate_of};

  const WM_STAGE: u32 = WM_APP + 1;
  const WM_DONE: u32 = WM_APP + 2;
  const WM_FAILED: u32 = WM_APP + 3;
  const TIMER: usize = 1;
  const STYLE: WINDOW_STYLE = WINDOW_STYLE(WS_CAPTION.0 | WS_SYSMENU.0 | WS_MINIMIZEBOX.0 | WS_CLIPCHILDREN.0);
  /// A pill's height with the room for its focus ring.
  const BUTTON: f32 = 36.0 + 2.0 * RING;
  /// When the drawn buttons have come to rest and the real ones take their place.
  const RISEN: f32 = 0.85;
  /// "Details" stands at the sheet's left edge, where the bar begins.
  const DETAILS_X: f32 = 28.0;

  /// 0xRRGGBB as GDI's COLORREF (0x00BBGGRR).
  fn cref(rgb: u32) -> COLORREF {
    COLORREF(((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff))
  }

  struct Ui {
    plan: Plan,
    say: Say,
    line: Timeline,
    fonts: Fonts,
    icon: Option<Icon>,
    dark: bool,
    calm: bool,
    dpi: u32,
    started: Instant,
    /// The client area's height now, in pixels.
    height: i32,
    primary: isize,
    close: isize,
    details: isize,
    /// The card's words with "Details" for its plain button: how that third pill is measured and drawn.
    details_say: Say,
    /// The installer takes long: the window may be closed while it goes on.
    slow: bool,
    /// The real buttons are there.
    ready: bool,
    /// The button the pointer is over.
    over: isize,
  }

  thread_local! {
    /// Only the window's thread draws and moves it. Never borrowed across a call
    /// that sends the window a message (it would come back in here).
    static UI: RefCell<Option<Ui>> = const { RefCell::new(None) };
  }

  /// Why the update stopped, from the thread that ran it.
  static FAILURE: Mutex<Option<Failure>> = Mutex::new(None);

  fn with<T>(f: impl FnOnce(&mut Ui) -> T) -> Option<T> {
    UI.with(|ui| ui.try_borrow_mut().ok().and_then(|mut ui| ui.as_mut().map(f)))
  }

  impl Ui {
    fn now(&self) -> f32 {
      self.started.elapsed().as_secs_f32()
    }

    /// Whether the failure is in view, and with it the way on.
    fn failed(&self) -> bool {
      self.now() >= self.line.failed
    }

    fn scale(&self) -> f32 {
      self.dpi as f32 / 96.0
    }

    fn card(&self) -> Card<'_> {
      Card { line: &self.line, say: &self.say, icon: self.icon.as_ref(), plate: plate_of(&self.plan.name), dark: self.dark, calm: self.calm }
    }

    /// The card's measures, on a canvas nothing is drawn to.
    fn measure<T>(&self, f: impl FnOnce(&Card, &Canvas) -> T) -> T {
      unsafe {
        let dc = CreateCompatibleDC(None);
        let canvas = Canvas::new(dc, &self.fonts, self.scale());
        let measured = f(&self.card(), &canvas);
        drop(canvas);
        let _ = DeleteDC(dc);
        measured
      }
    }

    /// Where "Details" stands: none without a log, nor where the other two leave no room.
    fn details_place(&self, cv: &Canvas) -> Option<Place> {
      self.plan.log_there()?;
      let (close, _) = self.card().buttons(cv);
      let own = Card { say: &self.details_say, ..self.card() }.buttons(cv).0;
      (DETAILS_X + own.w + 8.0 <= close.x).then_some(Place { x: DETAILS_X, y: close.y, w: own.w })
    }

    /// The whole client area at `t`: the card, and "Details" rising with its two buttons.
    fn draw(&self, cv: &Canvas, t: f32) {
      self.card().draw(cv, t);
      if t < self.line.failed {
        return;
      }
      if let Some(at) = self.details_place(cv) {
        let from = self.line.failed + 0.26;
        let y = at.y + if self.calm { 0.0 } else { (1.0 - spring(t, from, 0.45)) * 12.0 };
        Card { say: &self.details_say, ..self.card() }.pill(cv, false, at.x, y, at.w, Touch::default(), part(t, from, 0.19));
      }
    }

    fn height_at(&self, t: f32) -> i32 {
      (self.measure(|card, cv| card.height(cv, t)) * self.scale()).round() as i32
    }
  }

  fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut _)
  }

  /// Whether Windows shows apps dark.
  fn system_dark() -> bool {
    let mut value: u32 = 1;
    let mut size = std::mem::size_of::<u32>() as u32;
    let ok = unsafe {
      RegGetValueW(
        HKEY_CURRENT_USER,
        w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
        w!("AppsUseLightTheme"),
        RRF_RT_REG_DWORD,
        None,
        Some(&mut value as *mut u32 as *mut _),
        Some(&mut size),
      )
    }
    .is_ok();
    ok && value == 0
  }

  /// Whether Windows' "Animation effects" are off.
  fn system_calm() -> bool {
    let mut on = BOOL(1);
    let asked = unsafe { SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some(&mut on as *mut BOOL as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0)) };
    asked.is_ok() && !on.as_bool()
  }

  /// The app's own icon at `size` pixels, from the program the update is for.
  fn app_icon(plan: &Plan, size: i32) -> Option<HICON> {
    let app = plan.app_exe.as_ref().filter(|p| p.exists())?;
    use std::os::windows::ffi::OsStrExt;
    let mut wide: Vec<u16> = app.as_os_str().encode_wide().collect();
    wide.resize(260, 0);
    let mut icon = HICON::default();
    let got = unsafe {
      PrivateExtractIconsW(&wide.try_into().unwrap_or([0u16; 260]), 0, size, size, Some(std::slice::from_mut(&mut icon)), None, 0)
    };
    (got >= 1 && !icon.is_invalid()).then_some(icon)
  }

  fn bitmap_info(w: i32, h: i32) -> BITMAPINFO {
    let mut info = BITMAPINFO::default();
    info.bmiHeader.biSize = std::mem::size_of::<BITMAPINFOHEADER>() as u32;
    info.bmiHeader.biWidth = w;
    info.bmiHeader.biHeight = -h;
    info.bmiHeader.biPlanes = 1;
    info.bmiHeader.biBitCount = 32;
    info
  }

  /// The same icon as a picture with its transparency, for the card.
  fn icon_picture(plan: &Plan, dpi: u32) -> Option<Icon> {
    let side = (ICON * dpi as f32 / 96.0).round() as i32;
    let icon = app_icon(plan, side)?;
    let mut pixels = vec![0u32; (side * side) as usize];
    unsafe {
      let mut parts = ICONINFO::default();
      let read = GetIconInfo(icon, &mut parts).is_ok();
      if read {
        let screen = GetDC(None);
        GetDIBits(screen, parts.hbmColor, 0, side as u32, Some(pixels.as_mut_ptr() as *mut _), &mut bitmap_info(side, side), DIB_RGB_COLORS);
        ReleaseDC(None, screen);
        let _ = DeleteObject(parts.hbmColor.into());
        let _ = DeleteObject(parts.hbmMask.into());
      }
      let _ = DestroyIcon(icon);
    }
    // An icon without transparency of its own would come out invisible.
    if pixels.iter().all(|p| p >> 24 == 0) {
      return None;
    }
    Icon::new(pixels, side)
  }

  /// The window's outer size for a client area of `height` pixels.
  fn fit(window: HWND, dpi: u32, height: i32) {
    let mut rect = RECT { left: 0, top: 0, right: (WIDTH * dpi as f32 / 96.0).round() as i32, bottom: height };
    unsafe {
      let _ = AdjustWindowRectExForDpi(&mut rect, STYLE, false, WINDOW_EX_STYLE(0), dpi);
      let _ = SetWindowPos(window, None, 0, 0, rect.right - rect.left, rect.bottom - rect.top, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
  }

  /// Puts the real buttons exactly where the card has drawn them.
  fn place_buttons() {
    let Some((scale, [close, primary, details], places, third)) =
      with(|ui| (ui.scale(), [ui.close, ui.primary, ui.details], ui.measure(|card, cv| card.buttons(cv)), ui.measure(|_, cv| ui.details_place(cv))))
    else {
      return;
    };
    let put = |button: isize, at: Place| unsafe {
      let p = |v: f32| (v * scale).round() as i32;
      let _ = MoveWindow(hwnd(button), p(at.x - RING), p(at.y - RING), p(at.w + 2.0 * RING), p(BUTTON), true);
      let _ = ShowWindow(hwnd(button), SW_SHOW);
    };
    put(close, places.0);
    if let Some(at) = places.1 {
      put(primary, at);
    }
    if let Some(at) = third {
      put(details, at);
    }
  }

  fn tint_caption(window: HWND, dark: bool) {
    let c = colors(dark);
    let on: i32 = dark as i32;
    unsafe {
      let _ = DwmSetWindowAttribute(window, DWMWA_USE_IMMERSIVE_DARK_MODE, &on as *const i32 as *const _, 4);
      let caption = cref(c.frame);
      let _ = DwmSetWindowAttribute(window, DWMWA_CAPTION_COLOR, &caption as *const COLORREF as *const _, 4);
      let text = cref(c.ink);
      let _ = DwmSetWindowAttribute(window, DWMWA_TEXT_COLOR, &text as *const COLORREF as *const _, 4);
    }
  }

  fn say(plan: &Plan) -> Say {
    let words = plan.words();
    let primary = match super::way_on(plan) {
      WayOn::Open(_) => Some(words.open),
      WayOn::Download(_) => Some(words.download),
      WayOn::None => None,
    };
    Say {
      title: plan.title(),
      version: plan.version_line(),
      steps: [plan.line(Stage::Waiting), plan.line(Stage::Checking), plan.line(Stage::Installing), plan.line(Stage::Starting), plan.opening()],
      count: words.count,
      done: plan.done(),
      failed: words.failed,
      why: String::new(),
      close: words.close,
      primary,
    }
  }

  fn details_say(plan: &Plan) -> Say {
    Say { close: plan.words().details, primary: None, ..say(plan) }
  }

  fn start_gdiplus() -> usize {
    let mut token = 0usize;
    let input = GdiplusStartupInput { GdiplusVersion: 1, ..Default::default() };
    unsafe {
      let _ = GdiplusStartup(&mut token, &input, std::ptr::null_mut());
    }
    token
  }

  pub fn show(plan: Plan) {
    unsafe {
      let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
      let _ = InitCommonControlsEx(&INITCOMMONCONTROLSEX {
        dwSize: std::mem::size_of::<INITCOMMONCONTROLSEX>() as u32,
        dwICC: ICC_STANDARD_CLASSES,
      });
    }
    let token = start_gdiplus();

    let instance: HINSTANCE = unsafe { GetModuleHandleW(None) }.map(Into::into).unwrap_or_default();
    let dark = system_dark();
    let class = w!("GirovoUpdate");
    unsafe {
      let wc = WNDCLASSW {
        lpfnWndProc: Some(proc_),
        hInstance: instance,
        lpszClassName: class,
        hCursor: LoadCursorW(None, IDC_ARROW).unwrap_or_default(),
        hbrBackground: CreateSolidBrush(cref(colors(dark).frame)),
        ..Default::default()
      };
      RegisterClassW(&wc);
    }
    let caption = HSTRING::from(plan.name.as_str());
    let Ok(main) = (unsafe {
      CreateWindowExW(WINDOW_EX_STYLE(0), class, PCWSTR(caption.as_ptr()), STYLE, CW_USEDEFAULT, CW_USEDEFAULT, 100, 100, None, None, Some(instance), None)
    }) else {
      if super::run(&plan, &|_| {}).is_ok() {
        super::start_app(&plan);
      }
      return;
    };
    let dpi = unsafe { GetDpiForWindow(main) }.max(96);
    tint_caption(main, dark);

    // The small icon in the title bar and the taskbar: the app's.
    for (kind, size) in [(ICON_SMALL, 16), (ICON_BIG, 32)] {
      if let Some(icon) = app_icon(&plan, size * dpi as i32 / 96) {
        unsafe {
          SendMessageW(main, WM_SETICON, Some(WPARAM(kind as usize)), Some(LPARAM(icon.0 as isize)));
        }
      }
    }

    let words = say(&plan);
    let button = |text: &str, id: usize| -> isize {
      let text = HSTRING::from(text);
      let style = WINDOW_STYLE(BS_OWNERDRAW as u32) | WS_CHILD | WS_TABSTOP;
      let made = unsafe {
        CreateWindowExW(WINDOW_EX_STYLE(0), w!("BUTTON"), PCWSTR(text.as_ptr()), style, 0, 0, 10, 10, Some(main), Some(HMENU(id as *mut _)), Some(instance), None)
      };
      made.map(|h| h.0 as isize).unwrap_or(0)
    };
    // In this order for Tab, as they stand from left to right.
    let details = button(plan.words().details, ID_DETAILS);
    let close = button(words.close, ID_CLOSE);
    let primary = button(words.primary.unwrap_or(""), ID_PRIMARY);

    let mut ui = Ui {
      say: words,
      line: Timeline::new(),
      fonts: Fonts::load(),
      icon: icon_picture(&plan, dpi),
      plan: plan.clone(),
      dark,
      calm: system_calm(),
      dpi,
      started: Instant::now(),
      height: 0,
      primary,
      close,
      details,
      details_say: details_say(&plan),
      slow: false,
      ready: false,
      over: 0,
    };
    ui.height = ui.height_at(0.0);
    fit(main, dpi, ui.height);
    // Centred on the screen the window is on.
    unsafe {
      let mut r = RECT::default();
      let _ = GetWindowRect(main, &mut r);
      let (w, h) = (r.right - r.left, r.bottom - r.top);
      let (sw, sh) = (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN));
      let _ = SetWindowPos(main, None, (sw - w) / 2, (sh - h) / 2, 0, 0, SWP_NOSIZE | SWP_NOZORDER);
    }
    ui.started = Instant::now();
    UI.set(Some(ui));
    unsafe {
      SetTimer(Some(main), TIMER, 15, None);
      let _ = ShowWindow(main, SW_SHOWNORMAL);
      let _ = UpdateWindow(main);
    }

    // The work beside the window; it reports through messages.
    let raw = main.0 as isize;
    let after = plan.clone();
    let finished = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let done = finished.clone();
    let work = std::thread::spawn(move || {
      let post = |msg: u32, w: usize| unsafe {
        let _ = PostMessageW(Some(hwnd(raw)), msg, WPARAM(w), LPARAM(0));
      };
      let report = |stage: Stage| post(WM_STAGE, stage as usize);
      match super::run(&plan, &report) {
        Ok(()) => {
          done.store(true, std::sync::atomic::Ordering::SeqCst);
          post(WM_DONE, 0);
        }
        Err(failure) => {
          *FAILURE.lock().unwrap() = Some(failure);
          post(WM_FAILED, 0);
        }
      }
    });

    let mut msg = MSG::default();
    unsafe {
      while GetMessageW(&mut msg, None, 0, 0).as_bool() {
        if !IsDialogMessageW(main, &msg).as_bool() {
          let _ = TranslateMessage(&msg);
          DispatchMessageW(&msg);
        }
      }
      // The icon is GDI+'s, so it goes first.
      drop(UI.take());
      GdiplusShutdown(token);
    }
    // Closed while a slow installer still runs: this waits on without a window.
    let _ = work.join();
    // Girovo only once the window has gone, never beside it (owner, 2026-11-07).
    if finished.load(std::sync::atomic::Ordering::SeqCst) {
      super::start_app(&after);
    }
  }

  /// Draws `w` × `h` pixels off screen and copies them to `screen` in one go.
  fn buffered(screen: HDC, w: i32, h: i32, draw: impl FnOnce(HDC)) {
    unsafe {
      let dc = CreateCompatibleDC(Some(screen));
      let bitmap = CreateCompatibleBitmap(screen, w, h);
      let old = SelectObject(dc, HGDIOBJ(bitmap.0));
      draw(dc);
      let _ = BitBlt(screen, 0, 0, w, h, Some(dc), 0, 0, SRCCOPY);
      SelectObject(dc, old);
      let _ = DeleteObject(HGDIOBJ(bitmap.0));
      let _ = DeleteDC(dc);
    }
  }

  fn paint(window: HWND) {
    let mut client = RECT::default();
    let mut ps = PAINTSTRUCT::default();
    unsafe {
      let _ = GetClientRect(window, &mut client);
      let screen = BeginPaint(window, &mut ps);
      with(|ui| {
        buffered(screen, client.right, client.bottom, |dc| ui.draw(&Canvas::new(dc, &ui.fonts, ui.scale()), ui.now()));
      });
      let _ = EndPaint(window, &ps);
    }
  }

  /// A button as Windows asks for it: at rest, under the pointer, held, or with the keyboard's focus.
  fn paint_button(item: &DRAWITEMSTRUCT) {
    with(|ui| {
      let state = item.itemState;
      let button = item.hwndItem.0 as isize;
      let touch = Touch {
        over: ui.over == button,
        down: state.0 & ODS_SELECTED.0 != 0,
        focus: state.0 & ODS_FOCUS.0 != 0 && state.0 & ODS_NOFOCUSRECT.0 == 0,
      };
      let (w, h) = (item.rcItem.right, item.rcItem.bottom);
      buffered(item.hDC, w, h, |dc| {
        let cv = Canvas::new(dc, &ui.fonts, ui.scale());
        let wide = w as f32 / ui.scale();
        cv.rect(-1.0, -1.0, wide + 2.0, BUTTON + 2.0, colors(ui.dark).sheet);
        let card = if button == ui.details { Card { say: &ui.details_say, ..ui.card() } } else { ui.card() };
        card.pill(&cv, button == ui.primary, RING, RING, wide - 2.0 * RING, touch, 1.0);
      });
    });
  }

  /// Every 15 ms: what is due now. The window is only touched after the state is let go.
  fn tick(window: HWND) {
    #[derive(Default)]
    struct Due {
      close: bool,
      fade: Option<f32>,
      height: Option<(u32, i32)>,
      buttons: bool,
      draw: bool,
    }
    let minimized = unsafe { IsIconic(window) }.as_bool();
    let Some(due) = with(|ui| {
      let t = ui.now();
      let closes = ui.line.closes();
      let mut due = Due { close: t >= closes, draw: ui.line.moving(t), ..Due::default() };
      if t >= closes - FADE {
        due.fade = Some(((closes - t) / FADE).clamp(0.0, 1.0));
      }
      if t >= ui.line.failed && !minimized {
        if !ui.ready {
          let height = ui.height_at(t);
          if height != ui.height {
            ui.height = height;
            due.height = Some((ui.dpi, height));
          }
        }
        if !ui.ready && t >= ui.line.failed + RISEN {
          ui.ready = true;
          due.buttons = true;
        }
      }
      due
    }) else {
      return;
    };
    if due.close {
      let _ = unsafe { DestroyWindow(window) };
      return;
    }
    unsafe {
      if let Some(alpha) = due.fade {
        let ex = GetWindowLongPtrW(window, GWL_EXSTYLE);
        SetWindowLongPtrW(window, GWL_EXSTYLE, ex | WS_EX_LAYERED.0 as isize);
        let _ = SetLayeredWindowAttributes(window, COLORREF(0), (alpha * 255.0) as u8, LWA_ALPHA);
      }
      if let Some((dpi, height)) = due.height {
        fit(window, dpi, height);
      }
      if due.buttons {
        // The focus ring waits for the first Tab, as everywhere in Windows.
        SendMessageW(window, WM_CHANGEUISTATE, Some(WPARAM((UIS_SET | (UISF_HIDEFOCUS << 16)) as usize)), Some(LPARAM(0)));
        place_buttons();
        if let Some(first) = with(|ui| if ui.say.primary.is_some() { ui.primary } else { ui.close }) {
          let _ = SetFocus(Some(hwnd(first)));
        }
      }
      hover();
      if due.draw && !minimized {
        let _ = InvalidateRect(Some(window), None, false);
      }
    }
  }

  /// The button under the pointer lights up.
  fn hover() {
    let mut at = POINT::default();
    let under = unsafe {
      let _ = GetCursorPos(&mut at);
      WindowFromPoint(at).0 as isize
    };
    let changed = with(|ui| {
      let over = if ui.ready && [ui.primary, ui.close, ui.details].contains(&under) { under } else { 0 };
      let was = std::mem::replace(&mut ui.over, over);
      if was == over { [0, 0] } else { [was, over] }
    });
    for button in changed.into_iter().flatten().filter(|b| *b != 0) {
      unsafe {
        let _ = InvalidateRect(Some(hwnd(button)), None, false);
      }
    }
  }

  /// A debug build's picture of the window, without showing one:
  /// `girovo-update --snapshot out.bmp --dark|--light [--failed] [--calm] [--at 6.0] [--dpi 144] <the usual arguments>`.
  /// The steps are timed as in the mock (.impeccable/mocks/decision/updater/c-bewegung.html), to compare the two.
  #[cfg(debug_assertions)]
  pub struct Shot {
    pub out: std::path::PathBuf,
    pub dark: bool,
    pub failed: bool,
    pub calm: bool,
    pub dpi: u32,
    pub at: f32,
  }

  #[cfg(debug_assertions)]
  pub fn snapshot(plan: Plan, shot: Shot) {
    let token = start_gdiplus();
    let mut line = Timeline { at: [0.0, 2.4, 4.2, 8.4], done: 10.8, failed: f32::INFINITY };
    let mut say = say(&plan);
    if shot.failed {
      line = Timeline { at: [0.0, 2.4, 4.2, f32::INFINITY], done: f32::INFINITY, failed: 6.4 };
      // With a --wait-pid the longest reason, else a short one.
      say.why = plan.why(&if plan.wait_pid != 0 { Failure::StillRunning } else { Failure::InstallerFailed(2) });
    }
    let ui = Ui {
      details: 0, details_say: details_say(&plan), slow: false,
      say, line, fonts: Fonts::load(), icon: icon_picture(&plan, shot.dpi), plan, dark: shot.dark, calm: shot.calm, dpi: shot.dpi,
      started: Instant::now(), height: 0, primary: 0, close: 0, ready: false, over: 0,
    };
    let (w, h) = ((WIDTH * ui.scale()).round() as i32, ui.height_at(shot.at));
    unsafe {
      let screen = GetDC(None);
      let dc = CreateCompatibleDC(Some(screen));
      let bitmap = CreateCompatibleBitmap(screen, w, h);
      let old = SelectObject(dc, HGDIOBJ(bitmap.0));
      ui.draw(&Canvas::new(dc, &ui.fonts, ui.scale()), shot.at);
      // Top-down 32-bit pixels out of the bitmap, into a .bmp file.
      let mut pixels = vec![0u8; (w * h * 4) as usize];
      GetDIBits(dc, bitmap, 0, h as u32, Some(pixels.as_mut_ptr() as *mut _), &mut bitmap_info(w, h), DIB_RGB_COLORS);
      // The alpha byte means nothing on screen; a picture viewer would read it.
      for px in pixels.chunks_exact_mut(4) {
        px[3] = 255;
      }
      SelectObject(dc, old);
      let _ = DeleteObject(HGDIOBJ(bitmap.0));
      let _ = DeleteDC(dc);
      ReleaseDC(None, screen);
      let mut file = Vec::with_capacity(54 + pixels.len());
      let size = (54 + pixels.len()) as u32;
      file.extend_from_slice(b"BM");
      file.extend_from_slice(&size.to_le_bytes());
      file.extend_from_slice(&0u32.to_le_bytes());
      file.extend_from_slice(&54u32.to_le_bytes());
      file.extend_from_slice(&40u32.to_le_bytes());
      file.extend_from_slice(&w.to_le_bytes());
      file.extend_from_slice(&(-h).to_le_bytes());
      file.extend_from_slice(&1u16.to_le_bytes());
      file.extend_from_slice(&32u16.to_le_bytes());
      file.extend_from_slice(&[0u8; 24]);
      file.extend_from_slice(&pixels);
      let _ = std::fs::write(shot.out, file);
      drop(ui);
      GdiplusShutdown(token);
    }
  }

  unsafe extern "system" fn proc_(window: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
      WM_PAINT => {
        paint(window);
        LRESULT(0)
      }
      WM_ERASEBKGND => LRESULT(1),
      WM_TIMER => {
        tick(window);
        LRESULT(0)
      }
      WM_STAGE => {
        with(|ui| {
          if wparam.0 == Stage::StillInstalling as usize {
            ui.slow = true;
            ui.say.steps[Stage::Installing as usize] = ui.plan.line(Stage::StillInstalling);
            return;
          }
          let now = ui.now();
          ui.line.stage(wparam.0, now);
        });
        LRESULT(0)
      }
      WM_DONE => {
        with(|ui| {
          let now = ui.now();
          ui.line.finish(now, super::MIN_SHOWN.as_secs_f32());
        });
        LRESULT(0)
      }
      WM_FAILED => {
        let why = FAILURE.lock().unwrap().take();
        // The way on as it is now: the installer may have taken Girovo away.
        let label = with(|ui| {
          let now = ui.now();
          ui.say = say(&ui.plan);
          ui.say.why = why.map(|f| ui.plan.why(&f)).unwrap_or_default();
          ui.line.fail(now);
          (ui.primary, ui.say.primary)
        });
        if let Some((primary, Some(label))) = label {
          let label = HSTRING::from(label);
          unsafe {
            let _ = SetWindowTextW(hwnd(primary), PCWSTR(label.as_ptr()));
          }
        }
        LRESULT(0)
      }
      WM_DRAWITEM => {
        paint_button(unsafe { &*(lparam.0 as *const DRAWITEMSTRUCT) });
        LRESULT(1)
      }
      WM_DPICHANGED => {
        let ready = with(|ui| {
          ui.dpi = ((wparam.0 & 0xffff) as u32).max(96);
          // The installer may be replacing the program just now: then the old picture, scaled.
          if let Some(icon) = icon_picture(&ui.plan, ui.dpi) {
            ui.icon = Some(icon);
          }
          ui.height = ui.height_at(ui.now());
          (ui.dpi, ui.height, ui.ready)
        });
        let suggested = unsafe { &*(lparam.0 as *const RECT) };
        unsafe {
          let _ = SetWindowPos(window, None, suggested.left, suggested.top, 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
        }
        if let Some((dpi, height, ready)) = ready {
          fit(window, dpi, height);
          if ready {
            place_buttons();
          }
          unsafe {
            let _ = InvalidateRect(Some(window), None, false);
          }
        }
        LRESULT(0)
      }
      WM_COMMAND => {
        // Only after a failure, like WM_CLOSE below: Enter and Esc arrive
        // here as commands at any time (super::pressed). The high word is the
        // kind of notice; only 0 is a press.
        if (wparam.0 >> 16) & 0xffff != 0 {
          return LRESULT(0);
        }
        let mut id = wparam.0 & 0xffff;
        let (failed, close, details) = with(|ui| (ui.failed(), ui.close, ui.details)).unwrap_or((false, 0, 0));
        // Enter presses the button that has the focus.
        if id == ID_ENTER {
          let focus = unsafe { GetFocus() };
          if close != 0 && focus == hwnd(close) {
            id = ID_CLOSE;
          } else if details != 0 && focus == hwnd(details) {
            id = ID_DETAILS;
          }
        }
        let Some(pressed) = super::pressed(id, failed) else { return LRESULT(0) };
        if pressed == Pressed::Details {
          if let Some(Some(log)) = with(|ui| ui.plan.log_there().map(|p| HSTRING::from(p.as_os_str()))) {
            unsafe { ShellExecuteW(None, w!("open"), PCWSTR(log.as_ptr()), None, None, SW_SHOWNORMAL) };
          }
          return LRESULT(0);
        }
        if pressed == Pressed::Primary
          && let Some(way) = with(|ui| super::way_on(&ui.plan))
        {
          match way {
            WayOn::Open(app) => {
              let _ = std::process::Command::new(app).spawn();
            }
            WayOn::Download(url) => {
              let url = HSTRING::from(url);
              unsafe { ShellExecuteW(None, w!("open"), PCWSTR(url.as_ptr()), None, None, SW_SHOWNORMAL) };
            }
            WayOn::None => {}
          }
        }
        let _ = unsafe { DestroyWindow(window) };
        LRESULT(0)
      }
      WM_CLOSE => {
        // While the installer works the window stays: closing it would only
        // hide what is happening. Not for ever, though: a slow one goes on
        // without it (show() waits for it either way).
        if with(|ui| ui.failed() || ui.slow).unwrap_or(false) {
          let _ = unsafe { DestroyWindow(window) };
        }
        LRESULT(0)
      }
      WM_DESTROY => {
        unsafe { PostQuitMessage(0) };
        LRESULT(0)
      }
      _ => unsafe { DefWindowProcW(window, msg, wparam, lparam) },
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn temp(name: &str, bytes: &[u8]) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("girovo-update-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join(name);
    std::fs::write(&path, bytes).unwrap();
    path
  }

  fn sha256_of(path: &Path) -> Option<String> {
    LockedFile::open(path).ok()?.sha256().ok()
  }

  fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
  }

  #[test]
  fn the_arguments_girovo_passes_are_read() {
    let sha = "AB".repeat(32);
    let plan = Plan::parse(&args(&[
      "--installer", "C:\\Temp\\Girovo-6.0.3-Setup.exe", "--sha256", &sha, "--version", "6.0.3", "--wait-pid", "4711",
      "--app-exe", "C:\\Apps\\Girovo\\Girovo.exe", "--releases-url", "https://github.com/elNino0916/Girovo/releases", "--lang", "en",
      "--name", "Girovo Nightly", "--", "/S", "/UPDATE", "/R", "/ARGS", "--updated", "--force-run",
    ]))
    .unwrap();
    assert_eq!(plan.installer, PathBuf::from("C:\\Temp\\Girovo-6.0.3-Setup.exe"));
    assert_eq!(plan.sha256, "ab".repeat(32), "lower case");
    assert_eq!(plan.wait_pid, 4711);
    assert!(plan.english);
    assert_eq!(plan.name, "Girovo Nightly");
    assert_eq!(plan.installer_args, ["/S", "/UPDATE", "/R", "/ARGS", "--updated", "--force-run"]);
    assert_eq!(plan.line(Stage::Installing), "Installing the update …");
    assert_eq!(plan.version_line(), "Version 6.0.3");
  }

  #[test]
  fn girovo_is_started_by_this_not_by_the_installer() {
    let tauri = Plan {
      app_exe: Some(PathBuf::from("C:\\Apps\\Girovo\\Girovo.exe")),
      installer_args: args(&["/S", "/UPDATE", "/R", "/ARGS", "--updated", "--force-run"]),
      ..Plan::default()
    };
    assert_eq!(tauri.install_args(), ["/S", "/UPDATE", "/ARGS", "--updated"]);
    assert_eq!(tauri.app_args(), ["--updated"]);
    // 5.x's electron-builder installer, on the way back.
    let electron = Plan { installer_args: args(&["/S", "--updated", "--force-run"]), ..tauri.clone() };
    assert_eq!(electron.install_args(), ["/S", "--updated"]);
    assert_eq!(electron.app_args(), ["--updated"]);
    // Without an app to start, the installer still starts it.
    let alone = Plan { app_exe: None, ..tauri.clone() };
    assert_eq!(alone.install_args(), tauri.installer_args);
  }

  #[test]
  fn arguments_without_an_installer_or_a_hash_are_refused() {
    assert!(Plan::parse(&args(&["--sha256", &"a".repeat(64)])).is_err());
    assert!(Plan::parse(&args(&["--installer", "x.exe", "--sha256", "nope"])).is_err());
    assert!(Plan::parse(&args(&["--installer", "x.exe", "--sha256", &"a".repeat(64), "--wait-pid"])).is_err());
    assert!(Plan::parse(&args(&["--installer", "--sha256", &"a".repeat(64)])).is_err());
  }

  /// What Girovo 7.1.0 starts this with, word for word (its helper.rs args(),
  /// mod.rs hand_over(), logic.rs install_args()). Never change this test:
  /// every 7.1 still installed depends on it.
  #[test]
  fn girovo_7_1_can_start_every_later_copy() {
    let sha = "ab".repeat(32);
    let list = args(&[
      "--installer", "C:\\Users\\me\\AppData\\Local\\sooskasse-fints-updater\\Girovo-7.2.0-Setup.exe", "--sha256", &sha,
      "--version", "7.2.0", "--wait-pid", "4711", "--app-exe", "C:\\Users\\me\\AppData\\Local\\Programs\\Girovo\\Girovo.exe",
      "--releases-url", "https://github.com/elNino0916/Girovo/releases", "--lang", "de", "--name", "Girovo",
      "--", "/S", "/UPDATE", "/R", "/ARGS", "--updated", "--force-run",
    ]);
    let plan = Plan::parse(&list).unwrap();
    assert_eq!(plan, Plan {
      installer: PathBuf::from("C:\\Users\\me\\AppData\\Local\\sooskasse-fints-updater\\Girovo-7.2.0-Setup.exe"),
      sha256: sha,
      version: "7.2.0".into(),
      wait_pid: 4711,
      app_exe: Some(PathBuf::from("C:\\Users\\me\\AppData\\Local\\Programs\\Girovo\\Girovo.exe")),
      releases_url: "https://github.com/elNino0916/Girovo/releases".into(),
      english: false,
      name: "Girovo".into(),
      quiet: false,
      log: None,
      installer_args: args(&["/S", "/UPDATE", "/R", "/ARGS", "--updated", "--force-run"]),
    });
  }

  #[test]
  fn arguments_of_a_later_girovo_are_passed_over() {
    let sha = "a".repeat(64);
    let plan = Plan::parse(&args(&["--later", "1", "--installer", "x.exe", "--flag", "--sha256", &sha, "--last", "--", "/S", "--later"])).unwrap();
    assert_eq!((plan.installer, plan.sha256), (PathBuf::from("x.exe"), sha));
    assert_eq!(plan.installer_args, ["/S", "--later"]);
  }

  #[test]
  fn the_hash_is_the_files() {
    let path = temp("hash.bin", b"girovo");
    assert_eq!(sha256_of(&path).unwrap(), "c3dad1f055a65a16fbe516c3c13f9d975719c8e66490dc623fcd147213fbbbbc");
    assert_eq!(sha256_of(Path::new("C:\\nowhere\\x.exe")), None);
  }

  #[cfg(windows)]
  fn cmd() -> PathBuf {
    PathBuf::from(std::env::var("ComSpec").unwrap_or_else(|_| "C:\\Windows\\System32\\cmd.exe".into()))
  }

  #[cfg(windows)]
  #[test]
  fn a_changed_file_is_never_run() {
    let plan = Plan { installer: cmd(), sha256: "0".repeat(64), installer_args: args(&["/c", "exit", "0"]), ..Plan::default() };
    let seen = std::cell::RefCell::new(Vec::new());
    assert_eq!(run(&plan, &|s| seen.borrow_mut().push(s)), Err(Failure::Changed));
    assert_eq!(*seen.borrow(), [Stage::Waiting, Stage::Checking], "stopped before installing");
  }

  #[cfg(windows)]
  #[test]
  fn the_installer_runs_and_its_exit_code_counts() {
    let installer = cmd();
    let sha256 = sha256_of(&installer).unwrap();
    let ok = Plan { installer: installer.clone(), sha256: sha256.clone(), installer_args: args(&["/c", "exit", "0"]), ..Plan::default() };
    let seen = std::cell::RefCell::new(Vec::new());
    assert_eq!(run(&ok, &|s| seen.borrow_mut().push(s)), Ok(()));
    assert_eq!(*seen.borrow(), [Stage::Waiting, Stage::Checking, Stage::Installing, Stage::Starting]);
    let failing = Plan { installer, sha256, installer_args: args(&["/c", "exit", "1223"]), ..Plan::default() };
    assert_eq!(run(&failing, &|_| {}), Err(Failure::InstallerFailed(1223)));
  }

  #[cfg(windows)]
  #[test]
  fn a_slow_installer_is_waited_for_and_said_once() {
    let installer = cmd();
    let log = temp("slow-log.txt", b"");
    let plan = Plan {
      sha256: sha256_of(&installer).unwrap(),
      installer,
      version: "7.3.0".into(),
      log: Some(log.clone()),
      installer_args: args(&["/c", "ping", "-n", "3", "127.0.0.1", ">", "nul"]),
      ..Plan::default()
    };
    let seen = std::cell::RefCell::new(Vec::new());
    assert_eq!(steps(&plan, &|s| seen.borrow_mut().push(s), Duration::from_millis(300)), Ok(()));
    assert_eq!(*seen.borrow(), [Stage::Waiting, Stage::Checking, Stage::Installing, Stage::StillInstalling, Stage::Starting]);
    let text = std::fs::read_to_string(log).unwrap();
    assert!(text.contains("7.3.0: the installer is still running") && text.contains("with code 0"), "{text}");
  }

  #[cfg(windows)]
  #[test]
  fn the_log_says_how_it_went() {
    let installer = cmd();
    let log = temp("log.txt", b"");
    let failing = Plan {
      sha256: sha256_of(&installer).unwrap(), installer, version: "7.3.0".into(), log: Some(log.clone()),
      installer_args: args(&["/c", "exit", "5"]), ..Plan::default()
    };
    assert_eq!(run(&failing, &|_| {}), Err(Failure::InstallerFailed(5)));
    let gone = Plan { installer: PathBuf::from("C:\\nowhere\\x.exe"), ..failing };
    assert_eq!(run(&gone, &|_| {}), Err(Failure::NoInstaller));
    let text = std::fs::read_to_string(log).unwrap();
    for line in ["update program started", "installer started", "with code 5", "failed: InstallerFailed(5)", "could not be started (Windows code", "failed: NoInstaller"] {
      assert!(text.contains(line), "{line} in {text}");
    }
    assert!(!text.contains("nowhere"), "no paths");
  }

  #[cfg(windows)]
  #[test]
  fn it_waits_for_girovo_to_end_first() {
    let mut girovo = std::process::Command::new(cmd()).args(["/c", "ping", "-n", "2", "127.0.0.1", ">", "nul"]).spawn().unwrap();
    let installer = cmd();
    let plan = Plan { sha256: sha256_of(&installer).unwrap(), installer, wait_pid: girovo.id(), installer_args: args(&["/c", "exit", "0"]), ..Plan::default() };
    let started = Instant::now();
    assert_eq!(run(&plan, &|_| {}), Ok(()));
    assert!(girovo.try_wait().unwrap().is_some(), "Girovo had ended before the installer ran");
    assert!(started.elapsed() >= Duration::from_millis(500));
  }

  #[test]
  fn after_a_failure_girovo_while_it_is_there_else_the_download_page() {
    let there = temp("Girovo.exe", b"x");
    let plan = Plan { app_exe: Some(there.clone()), releases_url: "https://github.com/elNino0916/Girovo/releases".into(), ..Plan::default() };
    assert!(matches!(way_on(&plan), WayOn::Open(p) if p == there));
    let gone = Plan { app_exe: Some(PathBuf::from("C:\\nowhere\\Girovo.exe")), ..plan.clone() };
    assert!(matches!(way_on(&gone), WayOn::Download(_)));
    let foreign = Plan { releases_url: "https://example.com/".into(), ..gone };
    assert!(matches!(way_on(&foreign), WayOn::None));
  }

  #[test]
  fn enter_esc_and_the_buttons_do_nothing_while_the_update_runs() {
    // 1 and 2 are what Windows sends for Enter and Esc (IDOK, IDCANCEL).
    for id in [1, 2, ID_PRIMARY, ID_CLOSE] {
      assert_eq!(pressed(id, false), None, "{id} while the installer works");
    }
    assert!(![1, 2].contains(&ID_PRIMARY) && ![1, 2].contains(&ID_CLOSE), "the buttons are not Enter and Esc");
    // After a failure the buttons are there, and the keys go with them.
    assert_eq!(pressed(ID_PRIMARY, true), Some(Pressed::Primary));
    assert_eq!(pressed(ID_CLOSE, true), Some(Pressed::Close));
    assert_eq!(pressed(1, true), Some(Pressed::Primary));
    assert_eq!(pressed(2, true), Some(Pressed::Close));
    assert_eq!(pressed(ID_DETAILS, true), Some(Pressed::Details));
    assert_eq!(pressed(ID_DETAILS, false), None);
    assert_eq!(pressed(7, true), None);
  }

  #[test]
  fn the_version_reads_as_a_person_says_it() {
    let at = |v: &str| Plan { version: v.into(), ..Plan::default() }.version_line();
    assert_eq!(at("6.0.2-nightly.202611072051.gf607061"), "Version 6.0.2 Nightly");
    assert_eq!(at("6.0.0-preview.202611071208.gef82cf6"), "Version 6.0.0 Nightly");
    assert_eq!(at("6.0.0-preview.3"), "Version 6.0.0 Preview 3");
    assert_eq!(at("7.0.0-next.202611111200.gabcdef0"), "Version 7.0.0 Next");
    assert_eq!(at("6.0.2"), "Version 6.0.2");
    let named = Plan { name: "Girovo Nightly".into(), version: "7.1.0-nightly.202612250914.g25cfb3e".into(), ..Plan::default() };
    assert_eq!(named.version_line(), "Version 7.1.0", "the title already says Nightly");
  }

  #[test]
  fn the_window_names_the_edition() {
    let de = Plan { name: "Girovo Nightly".into(), ..Plan::default() };
    let en = Plan { english: true, ..de.clone() };
    assert_eq!([de.title(), de.done(), de.opening()], ["Girovo Nightly wird aktualisiert", "Girovo Nightly ist aktuell", "Girovo Nightly wird geöffnet …"]);
    assert_eq!([en.title(), en.done(), en.opening()], ["Updating Girovo Nightly", "Girovo Nightly is up to date", "Opening Girovo Nightly …"]);
  }

  #[test]
  fn the_plate_is_the_edition_s_colour() {
    assert_eq!(plate_of("Girovo"), 0x0a2c5e);
    assert_eq!(plate_of("Girovo Nightly"), 0xf5a623);
    assert_eq!(plate_of("Girovo Next"), 0x7b4fe0);
  }

  #[test]
  fn every_failure_is_said_in_both_languages() {
    let de = Plan { name: "Girovo".into(), ..Plan::default() };
    let en = Plan { english: true, ..de.clone() };
    for f in [Failure::StillRunning, Failure::Changed, Failure::NoInstaller, Failure::InstallerFailed(2)] {
      assert!(!de.why(&f).is_empty() && !en.why(&f).is_empty());
      assert_ne!(de.why(&f), en.why(&f));
    }
  }
}
