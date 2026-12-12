// A Girovo that quit but never finished, and how this one avoids becoming one.
//
// Seen on the owner's PC (2026-11-06): a copy that had quit kept running with
// one thread left — Windows had begun ending it and was running the
// libraries' exit code, and that waited on the copy's own WebView2 browser
// process, which never answered. Its window already hidden by Tauri's
// cleanup, nothing showed. The next start then attached its page to that
// browser process (WebView2 shares one per data folder) and froze with it.
// The stuck copy only went once its browser process was ended.
//
// So the app ends itself once Tauri's cleanup is done (end_process), without
// the libraries' exit code: everything worth keeping is written by then —
// the files and preferences as they change, telemetry at RunEvent::Exit, the
// installer started by the updater's own exit hook. And a start that finds a
// copy of itself still there (end_stuck_copies) ends it first: a copy that
// were still alive would have taken this start over (the single-instance
// plugin), so any that is left can only be one stuck on its way out.

/// Ends this process with `code`. On Windows directly (TerminateProcess), past
/// the DLLs' exit code that a quitting copy once waited on for good.
pub fn end_process(code: i32) -> ! {
  // A file being written is finished first (files.rs): never cut in half.
  crate::files::settle(std::time::Duration::from_secs(2));
  #[cfg(windows)]
  unsafe {
    use windows::Win32::System::Threading::{GetCurrentProcess, TerminateProcess};
    let _ = TerminateProcess(GetCurrentProcess(), code as u32);
  }
  std::process::exit(code)
}

/// Ends any other process of this very exe, and the WebView2 browser processes
/// it started, before this one creates a window. Answers how many it found.
/// Never for a test run (GIROVO_DATA_DIR), which skips the single-instance
/// check and may run beside the installed app.
#[cfg(windows)]
pub fn end_stuck_copies() -> usize {
  use windows::Win32::Foundation::{CloseHandle, HANDLE};
  use windows::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS};
  use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE, QueryFullProcessImageNameW,
    TerminateProcess, WaitForSingleObject,
  };
  use windows::core::PWSTR;

  // A debug build can be made to look anyway (GIROVO_TEST_LEFTOVER=1), to try
  // this with two test copies of its own.
  let test_run = std::env::var_os("GIROVO_DATA_DIR").is_some_and(|d| !d.is_empty());
  let forced = cfg!(debug_assertions) && std::env::var("GIROVO_TEST_LEFTOVER").as_deref() == Ok("1");
  if test_run && !forced {
    return 0;
  }
  let Ok(me) = std::env::current_exe() else { return 0 };
  let my_name = me.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default();
  let my_path = me.to_string_lossy().to_string();
  let my_pid = std::process::id();

  // Every process: its id, its parent's, its exe's file name.
  let mut all: Vec<(u32, u32, String)> = Vec::new();
  unsafe {
    let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else { return 0 };
    let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
    let mut more = Process32FirstW(snapshot, &mut entry).is_ok();
    while more {
      let len = entry.szExeFile.iter().position(|&c| c == 0).unwrap_or(entry.szExeFile.len());
      all.push((entry.th32ProcessID, entry.th32ParentProcessID, String::from_utf16_lossy(&entry.szExeFile[..len]).to_lowercase()));
      more = Process32NextW(snapshot, &mut entry).is_ok();
    }
    let _ = CloseHandle(snapshot);
  }

  let path_of = |process: HANDLE| unsafe {
    let mut buf = [0u16; 1024];
    let mut len = buf.len() as u32;
    QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
      .ok()
      .map(|_| String::from_utf16_lossy(&buf[..len as usize]))
  };
  let end = |pid: u32| unsafe {
    if let Ok(process) = OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, false, pid) {
      let _ = TerminateProcess(process, 1);
      let _ = WaitForSingleObject(process, 3000);
      let _ = CloseHandle(process);
    }
  };

  let mut found = 0;
  for (pid, _, _) in all.iter().filter(|(pid, _, name)| *pid != my_pid && *name == my_name) {
    // Another exe of the same name (a development build, another install) is
    // left alone. A copy too far into its exit to say its path is ours: the
    // installed exe's name, a process that cannot even be asked any more.
    let ours = unsafe {
      match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, *pid) {
        Ok(process) => {
          let same = path_of(process).is_none_or(|p| p.eq_ignore_ascii_case(&my_path));
          let _ = CloseHandle(process);
          same
        }
        Err(_) => true,
      }
    };
    if !ours {
      continue;
    }
    found += 1;
    // Its WebView2 browser first: what the stuck copy waits on, and what this
    // start's page would attach to. Its renderers and helpers go with it.
    for (child, _, _) in all.iter().filter(|(_, parent, n)| parent == pid && n == "msedgewebview2.exe") {
      end(*child);
    }
    end(*pid);
  }
  found
}

#[cfg(not(windows))]
pub fn end_stuck_copies() -> usize {
  0
}

// Linux: the .deb (and its updates) never close a running Girovo. With "Neue
// Umsätze melden" on, closing only hides it in the tray, so a copy from before
// an update can live on for days. Every later start then hands itself over to
// that copy (the single-instance plugin) and the old version is what shows,
// "Update verfügbar" and all, however often the new one is installed
// (reported 2026-12-12: 6.3.2 installed, 6.3.1 on screen). The package
// replaced its file on the disk, so the kernel names such a copy's exe
// "<path> (deleted)": a start ends those before the plugin looks.

/// Whether a process whose exe link reads `link` runs an older file of the
/// exe at `me`: one an update replaced on the disk.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn replaced_copy(link: &str, me: &str) -> bool {
  link.strip_suffix(" (deleted)") == Some(me)
}

/// Whether a process's /proc/<pid>/stat says it is dead: a zombie (Z) or
/// past it (X). Its files, the D-Bus connection among them, are closed by then.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
fn dead_state(stat: &str) -> bool {
  // The name in parentheses may hold spaces and ')': the state follows the last one.
  matches!(stat.rsplit_once(')').and_then(|(_, rest)| rest.split_whitespace().next()), Some("Z" | "X"))
}

/// Ends this user's copies of this exe that run a replaced file: politely
/// first (SIGTERM, which a copy from this version on answers by quitting as
/// the tray's "Beenden" does), for good after 8 seconds: the page's writes
/// (3 s at most), telemetry's last word (1.5 s) and a file still being
/// written (2 s) fit in that. Then waits until
/// none of them holds the single-instance name on the session bus any more:
/// a name not yet let go would make the plugin hand this start to a copy
/// that is gone, and the start would fail. Answers how many it found.
/// Another user's processes cannot be read, so they are never touched.
#[cfg(target_os = "linux")]
pub fn end_replaced_copies() -> usize {
  use std::time::{Duration, Instant};
  let Ok(me) = std::env::current_exe() else { return 0 };
  let me = me.to_string_lossy().into_owned();
  let my_pid = std::process::id();
  let Ok(entries) = std::fs::read_dir("/proc") else { return 0 };
  let old: Vec<i32> = entries
    .flatten()
    .filter_map(|e| e.file_name().to_str().and_then(|n| n.parse::<i32>().ok()))
    .filter(|&pid| pid as u32 != my_pid)
    .filter(|&pid| {
      std::fs::read_link(format!("/proc/{pid}/exe")).is_ok_and(|link| replaced_copy(&link.to_string_lossy(), &me))
    })
    .collect();
  if old.is_empty() {
    return 0;
  }
  let gone = |pid: i32| std::fs::read_to_string(format!("/proc/{pid}/stat")).map_or(true, |stat| dead_state(&stat));
  let wait = |limit: Duration| {
    let deadline = Instant::now() + limit;
    while old.iter().any(|&p| !gone(p)) && Instant::now() < deadline {
      std::thread::sleep(Duration::from_millis(50));
    }
  };
  for &pid in &old {
    eprintln!("[start] ending pid {pid}: a copy from before an update");
    unsafe { libc::kill(pid, libc::SIGTERM) };
  }
  wait(Duration::from_secs(8));
  for &pid in old.iter().filter(|&&p| !gone(p)) {
    unsafe { libc::kill(pid, libc::SIGKILL) };
  }
  wait(Duration::from_secs(2));
  let _ = wait_for_bus_names(&old, Duration::from_secs(2));
  old.len()
}

/// Waits until no name ending in ".SingleInstance" on the session bus
/// belongs to one of `pids`, up to `limit`. No session bus: nothing to wait for.
#[cfg(target_os = "linux")]
fn wait_for_bus_names(pids: &[i32], limit: std::time::Duration) -> zbus::Result<()> {
  use std::time::Instant;
  use zbus::names::BusName;
  let connection = zbus::blocking::Connection::session()?;
  let bus = zbus::blocking::fdo::DBusProxy::new(&connection)?;
  let deadline = Instant::now() + limit;
  loop {
    let held = bus.list_names()?.iter().filter(|n| n.as_str().ends_with(".SingleInstance")).any(|n| {
      BusName::try_from(n.as_str())
        .ok()
        .and_then(|name| bus.get_connection_unix_process_id(name).ok())
        .is_some_and(|pid| pids.contains(&(pid as i32)))
    });
    if !held || Instant::now() >= deadline {
      return Ok(());
    }
    std::thread::sleep(std::time::Duration::from_millis(50));
  }
}

/// Linux: a SIGTERM (a newer start ending this copy, the session logging out)
/// quits as the tray's "Beenden" does, the page's writes first, instead of
/// ending on the spot. The signal handler only writes a byte into a pipe; a
/// thread waiting on it does the rest on the main thread.
#[cfg(target_os = "linux")]
pub fn quit_on_sigterm(app: tauri::AppHandle) {
  use std::sync::atomic::{AtomicI32, Ordering};
  use tauri::Manager;
  static PIPE_WRITE: AtomicI32 = AtomicI32::new(-1);
  extern "C" fn on_term(_: libc::c_int) {
    // write() may set errno: the interrupted thread's is put back.
    let errno = unsafe { *libc::__errno_location() };
    let fd = PIPE_WRITE.load(Ordering::Relaxed);
    if fd >= 0 {
      unsafe { libc::write(fd, [1u8].as_ptr().cast(), 1) };
    }
    unsafe { *libc::__errno_location() = errno };
  }
  let mut fds = [0 as libc::c_int; 2];
  if unsafe { libc::pipe2(fds.as_mut_ptr(), libc::O_CLOEXEC) } != 0 {
    return;
  }
  // The handler never waits on a full pipe.
  unsafe { libc::fcntl(fds[1], libc::F_SETFL, libc::O_NONBLOCK) };
  PIPE_WRITE.store(fds[1], Ordering::Relaxed);
  unsafe { libc::signal(libc::SIGTERM, on_term as *const () as libc::sighandler_t) };
  std::thread::spawn(move || {
    let mut byte = 0u8;
    loop {
      let n = unsafe { libc::read(fds[0], (&mut byte as *mut u8).cast(), 1) };
      if n == 1 {
        break;
      }
      if n < 0 && std::io::Error::last_os_error().kind() == std::io::ErrorKind::Interrupted {
        continue;
      }
      return;
    }
    eprintln!("[shell] SIGTERM: quitting");
    // A second one, should this quit hang, ends the process on the spot.
    unsafe { libc::signal(libc::SIGTERM, libc::SIG_DFL) };
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || crate::background::quit(&handle));
  });
}

#[cfg(not(target_os = "linux"))]
pub fn end_replaced_copies() -> usize {
  0
}

#[cfg(test)]
mod replaced_tests {
  use super::{dead_state, replaced_copy};

  #[test]
  fn the_state_follows_the_last_parenthesis() {
    assert!(dead_state("4242 (Girovo) Z 1 4242 4242 0 -1"));
    assert!(dead_state("4242 (a (b) c) X 1"));
    assert!(!dead_state("4242 (Girovo) S 1 4242 4242 0 -1"));
    assert!(!dead_state("4242 (we) Z (ird) S 1"));
    assert!(!dead_state(""));
  }

  #[test]
  fn only_a_replaced_file_of_this_very_exe_counts() {
    assert!(replaced_copy("/usr/bin/Girovo (deleted)", "/usr/bin/Girovo"));
    // Still the file on the disk: the same version, handed over as before.
    assert!(!replaced_copy("/usr/bin/Girovo", "/usr/bin/Girovo"));
    // Another exe, or a copy from an AppImage's own mount.
    assert!(!replaced_copy("/usr/bin/Other (deleted)", "/usr/bin/Girovo"));
    assert!(!replaced_copy("/tmp/.mount_GirovoX/usr/bin/Girovo (deleted)", "/usr/bin/Girovo"));
    // This copy's own file was replaced too: nothing to compare with.
    assert!(!replaced_copy("/usr/bin/Girovo (deleted)", "/usr/bin/Girovo (deleted)"));
  }
}
