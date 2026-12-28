// What Girovo and girovo-update.exe both do with an update, in one place:
// src-tauri/update-helper/src/main.rs includes this very file. Only std and
// sha2, since the update program has little else.
//
//   LockedFile  a program held open from its check to its start, so nobody
//               can put another one there in between
//   note()      the update log: what an update did and when, for the day one
//               does not work. Versions, steps, times and codes; no paths, no
//               addresses, nothing of the user's.
#![allow(dead_code)]

use std::fs::{File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use sha2::{Digest, Sha256};

/// The log's name in the updater's folder. A .txt opens with a click everywhere.
pub const LOG_NAME: &str = "update-log.txt";
/// The log is cut to its newer half once it is longer than this.
const LOG_MAX: u64 = 64 * 1024;

/// A file others can read but not change, replace or delete while this is held.
pub struct LockedFile(File);

impl LockedFile {
  /// Opens `path` and keeps it as it is. A virus scanner looks at every new
  /// .exe, so a busy file is asked for again, for five seconds at most.
  pub fn open(path: &Path) -> io::Result<LockedFile> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
      const FILE_SHARE_READ: u32 = 1;
      std::os::windows::fs::OpenOptionsExt::share_mode(&mut options, FILE_SHARE_READ);
    }
    let mut tries = 0;
    loop {
      match options.open(path) {
        Ok(file) => return Ok(LockedFile(file)),
        // ERROR_SHARING_VIOLATION, ERROR_LOCK_VIOLATION
        Err(e) if tries < 25 && cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33)) => {
          tries += 1;
          std::thread::sleep(Duration::from_millis(200));
        }
        Err(e) => return Err(e),
      }
    }
  }

  /// The SHA-256 of what is held, lower-case hex.
  pub fn sha256(&mut self) -> io::Result<String> {
    self.0.seek(SeekFrom::Start(0))?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
      match self.0.read(&mut buf) {
        Ok(0) => break,
        Ok(n) => hasher.update(&buf[..n]),
        Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
        Err(e) => return Err(e),
      }
    }
    Ok(hasher.finalize().iter().map(|b| format!("{b:02x}")).collect())
  }
}

/// Adds one line to the log `file`. A log that cannot be written never stops an update.
pub fn note(file: &Path, line: &str) {
  let _ = write_note(file, line, now());
}

/// The name the app gives the update program how far this computer's clock is off (milliseconds; src/clock.rs).
pub const CLOCK_OFFSET_ENV: &str = "GIROVO_CLOCK_OFFSET_MS";

/// How far the clock is off, in milliseconds: the app sets it (src/clock.rs), the update program
/// reads what the app handed it at its start. i64::MIN: not looked up yet.
static CLOCK_OFFSET_MS: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(i64::MIN);

#[allow(dead_code)] // The app's; the update program only reads the variable.
pub fn set_clock_offset(ms: i64) {
  CLOCK_OFFSET_MS.store(ms, std::sync::atomic::Ordering::Relaxed);
}

/// The time by the PTB's servers where the app knew it: this file is also the update
/// program's (update-helper), which asks no server itself.
fn now() -> u64 {
  use std::sync::atomic::Ordering::Relaxed;
  let mut offset = CLOCK_OFFSET_MS.load(Relaxed);
  if offset == i64::MIN {
    offset = std::env::var(CLOCK_OFFSET_ENV).ok().and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
    CLOCK_OFFSET_MS.store(offset, Relaxed);
  }
  let ms = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
  ((ms + offset).max(0) / 1000) as u64
}

fn write_note(file: &Path, line: &str, at: u64) -> io::Result<()> {
  if std::fs::metadata(file).is_ok_and(|m| m.len() > LOG_MAX) {
    let old = std::fs::read(file)?;
    let half = &old[old.len() - (LOG_MAX / 2) as usize..];
    let from = half.iter().position(|b| *b == b'\n').map_or(0, |i| i + 1);
    std::fs::write(file, &half[from..])?;
  }
  let mut options = OpenOptions::new();
  options.create(true).append(true);
  #[cfg(unix)]
  std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
  // One line is one entry, whatever a message holds; and one write, since two programs write here.
  let line: String = line.chars().map(|c| if c.is_control() { ' ' } else { c }).take(400).collect();
  options.open(file)?.write_all(format!("{}  {line}\r\n", stamp(at)).as_bytes())
}

/// "2026-12-26 16:03:21 UTC" for seconds since 1970.
fn stamp(secs: u64) -> String {
  // Days to a date of the Gregorian calendar, counted in years that begin in March.
  let days = secs / 86_400 + 719_468;
  let era = days / 146_097;
  let doe = days % 146_097;
  let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
  let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  let mp = (5 * doy + 2) / 153;
  let day = doy - (153 * mp + 2) / 5 + 1;
  let month = if mp < 10 { mp + 3 } else { mp - 9 };
  let year = yoe + era * 400 + u64::from(month <= 2);
  let s = secs % 86_400;
  format!("{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02} UTC", s / 3600, s / 60 % 60, s % 60)
}

#[cfg(test)]
mod tests {
  use super::*;

  fn temp(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("girovo-shared-test-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join(name);
    let _ = std::fs::remove_file(&file);
    file
  }

  #[test]
  fn a_stamp_is_the_date_and_time() {
    assert_eq!(stamp(0), "1970-01-01 00:00:00 UTC");
    assert_eq!(stamp(951_782_400), "2000-02-29 00:00:00 UTC");
    assert_eq!(stamp(1_798_300_801), "2026-12-26 16:00:01 UTC");
    assert_eq!(stamp(1_798_761_599), "2026-12-31 23:59:59 UTC");
  }

  #[test]
  fn the_log_takes_one_line_per_entry_and_stays_small() {
    let file = temp("log.txt");
    write_note(&file, "a\r\nb", 0).unwrap();
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "1970-01-01 00:00:00 UTC  a  b\r\n");
    for i in 0..3000 {
      write_note(&file, &format!("entry {i} {}", "x".repeat(60)), 0).unwrap();
    }
    let text = std::fs::read_to_string(&file).unwrap();
    assert!((text.len() as u64) < LOG_MAX + 1000, "{}", text.len());
    assert!(text.contains("entry 2999 ") && !text.contains("entry 0 "), "the newer half stays");
    assert!(text.lines().all(|l| l.starts_with("1970-")), "whole lines only");
    // Nowhere to write: nothing happens.
    note(Path::new("/nowhere/at/all/log.txt"), "x");
  }

  #[test]
  fn a_held_file_reads_but_does_not_change() {
    let file = temp("held.bin");
    std::fs::write(&file, b"girovo").unwrap();
    let mut held = LockedFile::open(&file).unwrap();
    let digest = "c3dad1f055a65a16fbe516c3c13f9d975719c8e66490dc623fcd147213fbbbbc";
    assert_eq!(held.sha256().unwrap(), digest);
    assert_eq!(std::fs::read(&file).unwrap(), b"girovo");
    if cfg!(windows) {
      assert!(std::fs::write(&file, b"other").is_err(), "not written to");
      assert!(std::fs::remove_file(&file).is_err(), "not deleted");
      assert!(std::fs::rename(&file, file.with_extension("old")).is_err(), "not moved away");
    }
    assert_eq!(held.sha256().unwrap(), digest);
    drop(held);
    assert!(std::fs::write(&file, b"other").is_ok());
  }
}
