// The time, asked of the PTB's time servers (owner, 2026-12-29): Girovo does
// not go by the computer's clock alone. The Physikalisch-Technische
// Bundesanstalt keeps Germany's legal time and offers it over NTP at
// ptbtime1.ptb.de to ptbtime4.ptb.de.
//
// `clock_samples` asks all four at once (SNTP, RFC 4330: one 48-byte packet
// each way over UDP port 123) and answers with how far this computer's clock
// is off according to each, in milliseconds: positive when the computer is
// behind. The page decides what to make of them (lib/clock.ts): it wants two
// that agree. Nothing but the packet leaves the computer, and the packet
// holds nothing but the moment it was sent.
//
// The answers are kept for an hour, so the page and its server (two callers
// at every start) ask the servers once. A server that does not answer within
// two seconds is left out; with none, the page keeps the computer's clock.
//
// NTP carries no signature: someone on the same network can forge an answer.
// A reply must repeat the moment its request was sent, which an outsider who
// cannot read the request does not know, and the page's rule of two keeps one
// wrong server from deciding.
//
// The Rust side goes by the same time (owner, 2026-12-29: "use the PTB time
// everywhere"): `now_ms`, `now_secs` and `now_nanos` here are the only way
// to the present moment, and this file the only one that reads the system
// clock. It has to: an answer says how far that clock is off, not what time
// it is. `start` asks at the app's start and every six hours, whether or not
// a page asks; until the first answer, and without one, the system clock
// stands. Two things stay the system's and cannot be otherwise: the times
// the file system stamps on files, and the certificate checks of TLS.

use std::sync::Mutex;
use std::sync::atomic::{AtomicI64, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tokio::net::UdpSocket;

const SERVERS: [&str; 4] = ["ptbtime1.ptb.de", "ptbtime2.ptb.de", "ptbtime3.ptb.de", "ptbtime4.ptb.de"];
const PORT: u16 = 123;
const WAIT: Duration = Duration::from_secs(2);
const KEEP: Duration = Duration::from_secs(60 * 60);

/// Seconds from 1900 (NTP's start) to 1970 (Unix's).
const NTP_UNIX: u64 = 2_208_988_800;

/// Asked again this often while Girovo runs, and this soon after a try without an answer (lib/clock.ts).
const AGAIN: Duration = Duration::from_secs(6 * 60 * 60);
const RETRY: Duration = Duration::from_secs(10 * 60);
/// Answers further apart than this do not agree.
const AGREE_MS: f64 = 1000.0;

static KEPT: Mutex<Option<(Instant, Vec<f64>)>> = Mutex::new(None);

/// How far the system clock is off, in milliseconds; 0 until two servers have agreed.
static OFFSET_MS: AtomicI64 = AtomicI64::new(0);

/// The system clock as it is: only for measuring how far it is off.
fn unix_ms() -> f64 {
  SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64() * 1000.0).unwrap_or(0.0)
}

/// How far the system clock is off by the PTB's servers, in milliseconds (positive: it is behind).
pub fn offset_ms() -> i64 {
  OFFSET_MS.load(Ordering::Relaxed)
}

/// Now, in nanoseconds since 1970.
pub fn now_nanos() -> u128 {
  let system = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() as i128).unwrap_or(0);
  (system + offset_ms() as i128 * 1_000_000).max(0) as u128
}

/// Now, in milliseconds since 1970.
pub fn now_ms() -> u64 {
  (now_nanos() / 1_000_000) as u64
}

/// Now, in seconds since 1970.
pub fn now_secs() -> u64 {
  (now_nanos() / 1_000_000_000) as u64
}

/// The offset to use, from each server's answer: the middle one, when at least two answers lie
/// within a second of it (lib/clock.ts pickOffset, the same rule). None otherwise.
fn pick(samples: &[f64]) -> Option<i64> {
  let mut s: Vec<f64> = samples.iter().copied().filter(|n| n.is_finite()).collect();
  if s.len() < 2 {
    return None;
  }
  s.sort_by(|a, b| a.total_cmp(b));
  let mid = if s.len() % 2 == 1 { s[(s.len() - 1) / 2] } else { (s[s.len() / 2 - 1] + s[s.len() / 2]) / 2.0 };
  if s.iter().filter(|n| (**n - mid).abs() <= AGREE_MS).count() < 2 {
    return None;
  }
  Some(mid.round() as i64)
}

fn set_offset(ms: i64) {
  OFFSET_MS.store(ms, Ordering::Relaxed);
  crate::updater::set_clock_offset(ms);
}

/// Asks at the app's start and every six hours from then on; sooner after a try without an answer.
pub fn start() {
  tauri::async_runtime::spawn(async {
    loop {
      let answered = pick(&samples().await).is_some();
      tokio::time::sleep(if answered { AGAIN } else { RETRY }).await;
    }
  });
}

/// A Unix time in milliseconds as NTP's 64-bit timestamp: seconds since 1900 (wrapping in 2036), then the fraction.
fn to_ntp(ms: f64) -> [u8; 8] {
  let secs = (ms / 1000.0).floor();
  let frac = ((ms / 1000.0 - secs) * 4_294_967_296.0) as u32;
  let secs = ((secs as u64).wrapping_add(NTP_UNIX) & 0xffff_ffff) as u32;
  let mut out = [0u8; 8];
  out[..4].copy_from_slice(&secs.to_be_bytes());
  out[4..].copy_from_slice(&frac.to_be_bytes());
  out
}

/// An NTP timestamp as Unix milliseconds. Seconds below 2^31 belong to the era after 2036: good until 2104.
fn from_ntp(b: &[u8]) -> f64 {
  let secs = u32::from_be_bytes([b[0], b[1], b[2], b[3]]) as u64;
  let frac = u32::from_be_bytes([b[4], b[5], b[6], b[7]]) as f64;
  let secs = if secs < 0x8000_0000 { secs + 0x1_0000_0000 } else { secs };
  (secs - NTP_UNIX) as f64 * 1000.0 + frac / 4_294_967_296.0 * 1000.0
}

/// The request: a client's packet (version 4, mode 3) that names the moment it is sent.
fn request(sent_ms: f64) -> [u8; 48] {
  let mut p = [0u8; 48];
  p[0] = 0x23;
  p[40..48].copy_from_slice(&to_ntp(sent_ms));
  p
}

/// How far the clock is off by one reply: ((T2 - T1) + (T3 - T4)) / 2. None for a reply that is not
/// a server's answer to this very request, or that says the server has no time to give.
fn reply_offset(reply: &[u8], request: &[u8; 48], sent_ms: f64, received_ms: f64) -> Option<f64> {
  if reply.len() < 48 {
    return None;
  }
  let leap = reply[0] >> 6;
  let mode = reply[0] & 0x07;
  let stratum = reply[1];
  // Leap 3: not synchronised. Stratum 0: a "kiss of death", 16 and up: no source.
  if mode != 4 || leap == 3 || stratum == 0 || stratum > 15 {
    return None;
  }
  // The reply repeats our transmit time as its originate time.
  if reply[24..32] != request[40..48] {
    return None;
  }
  if reply[32..48].iter().all(|b| *b == 0) {
    return None;
  }
  let t2 = from_ntp(&reply[32..40]);
  let t3 = from_ntp(&reply[40..48]);
  Some(((t2 - sent_ms) + (t3 - received_ms)) / 2.0)
}

async fn ask(host: &str) -> Option<f64> {
  let addr = tokio::net::lookup_host((host, PORT)).await.ok()?.next()?;
  let socket = UdpSocket::bind(if addr.is_ipv6() { "[::]:0" } else { "0.0.0.0:0" }).await.ok()?;
  socket.connect(addr).await.ok()?;
  let sent = unix_ms();
  let packet = request(sent);
  socket.send(&packet).await.ok()?;
  let mut reply = [0u8; 96];
  let n = socket.recv(&mut reply).await.ok()?;
  reply_offset(&reply[..n], &packet, sent, unix_ms())
}

/// How far this computer's clock is off, by each PTB server that answered (milliseconds, positive: the computer is behind).
#[tauri::command]
pub async fn clock_samples() -> Vec<f64> {
  samples().await
}

async fn samples() -> Vec<f64> {
  if let Some((at, kept)) = KEPT.lock().unwrap().as_ref() {
    if at.elapsed() < KEEP {
      return kept.clone();
    }
  }
  let asked = SERVERS.map(|host| tokio::spawn(async move { tokio::time::timeout(WAIT, ask(host)).await.ok().flatten() }));
  let mut samples = Vec::new();
  for one in asked {
    if let Ok(Some(ms)) = one.await {
      samples.push(ms);
    }
  }
  // One answer decides nothing (lib/clock.ts): not kept, so the next call asks again.
  if samples.len() >= 2 {
    *KEPT.lock().unwrap() = Some((Instant::now(), samples.clone()));
  }
  if let Some(ms) = pick(&samples) {
    set_offset(ms);
  }
  samples
}

#[cfg(test)]
mod tests {
  use super::*;

  /// A server's reply to `req`, received and sent at the given Unix milliseconds.
  fn reply(req: &[u8; 48], t2: f64, t3: f64) -> [u8; 48] {
    let mut r = [0u8; 48];
    r[0] = 0x24; // no leap warning, version 4, mode 4
    r[1] = 1;
    r[24..32].copy_from_slice(&req[40..48]);
    r[32..40].copy_from_slice(&to_ntp(t2));
    r[40..48].copy_from_slice(&to_ntp(t3));
    r
  }

  /// Asks the real servers: `cargo test --lib clock -- --ignored --nocapture`.
  #[tokio::test]
  #[ignore]
  async fn the_ptb_servers_answer() {
    let samples = clock_samples().await;
    println!("offsets in ms: {samples:?}");
    assert!(samples.len() >= 2, "{samples:?}");
  }

  /// The present moment is read here and nowhere else: a new `SystemTime::now()` elsewhere would
  /// go by the computer's clock again. (updater/shared.rs is also the update program's, which has
  /// no clock.rs: it adds the offset the app hands it.)
  #[test]
  fn no_other_file_reads_the_system_clock() {
    fn walk(dir: &std::path::Path, found: &mut Vec<String>) {
      for entry in std::fs::read_dir(dir).unwrap().flatten() {
        let path = entry.path();
        if path.is_dir() {
          walk(&path, found);
          continue;
        }
        let name = path.to_string_lossy().replace('\\', "/");
        if !name.ends_with(".rs") || name.ends_with("/clock.rs") || name.ends_with("/updater/shared.rs") || name.ends_with("tests.rs") {
          continue;
        }
        let text = std::fs::read_to_string(&path).unwrap();
        if text.contains(concat!("SystemTime", "::now")) || text.contains(concat!("Utc", "::now")) || text.contains(concat!("Local", "::now")) {
          found.push(name);
        }
      }
    }
    let mut found = Vec::new();
    walk(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut found);
    assert!(found.is_empty(), "these read the system clock, use crate::clock: {found:?}");
  }

  #[test]
  fn two_servers_that_agree_set_the_clock_one_alone_or_a_quarrel_does_not() {
    assert_eq!(pick(&[]), None);
    assert_eq!(pick(&[90_000.0]), None);
    assert_eq!(pick(&[90_010.0, 89_990.0]), Some(90_000));
    assert_eq!(pick(&[10.0, 12.0, 3_600_000.0]), Some(12));
    assert_eq!(pick(&[10.0, 12.0, 3_600_000.0, 3_600_004.0]), None);
    assert_eq!(pick(&[f64::NAN, 5.0, 7.0]), Some(6));
  }

  #[test]
  fn a_clock_that_is_behind_gets_a_positive_offset() {
    let sent = 1_798_500_000_000.0; // late December 2026
    let req = request(sent);
    // The server is 90 s ahead; 20 ms each way, 1 ms at the server.
    let r = reply(&req, sent + 90_000.0 + 20.0, sent + 90_000.0 + 21.0);
    let off = reply_offset(&r, &req, sent, sent + 41.0).unwrap();
    assert!((off - 90_000.0).abs() < 1.0, "{off}");
  }

  #[test]
  fn timestamps_survive_the_way_there_and_back_also_after_2036() {
    for ms in [1_798_500_000_123.0, 2_100_000_000_500.0] {
      assert!((from_ntp(&to_ntp(ms)) - ms).abs() < 0.01);
    }
  }

  #[test]
  fn a_reply_to_another_request_or_without_a_time_is_refused() {
    let sent = 1_798_500_000_000.0;
    let req = request(sent);
    let good = reply(&req, sent, sent);
    assert!(reply_offset(&good, &req, sent, sent).is_some());
    assert!(reply_offset(&reply(&request(sent + 1.0), sent, sent), &req, sent, sent).is_none(), "another request's");
    let mut unsynced = good;
    unsynced[0] = 0xe4;
    assert!(reply_offset(&unsynced, &req, sent, sent).is_none(), "leap 3");
    let mut kiss = good;
    kiss[1] = 0;
    assert!(reply_offset(&kiss, &req, sent, sent).is_none(), "stratum 0");
    let mut client = good;
    client[0] = 0x23;
    assert!(reply_offset(&client, &req, sent, sent).is_none(), "not a server's");
    assert!(reply_offset(&good[..40], &req, sent, sent).is_none(), "cut short");
  }
}
