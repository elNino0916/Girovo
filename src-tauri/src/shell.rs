// The window's small services: the initialization script with the bridges
// and the preferences in it, the WebView's flags, links to the browser, the
// taskbar flash.

use std::collections::BTreeMap;

use tauri::{Emitter, Manager};

/// The page's bridges (window.electron*), the same shape the Electron shell's preload.cjs gave them.
const BRIDGE: &str = include_str!("bridge.js");

/// WebView2's flags: Tauri's own defaults, and no timer throttling while the
/// window is hidden or covered — the approval poll and the six-hourly check
/// run in the page now, and must not slow to a crawl behind another window.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection \
  --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows";

/// The flags; a debug build also opens the page to DevTools on port 9350 (local
/// only), or on GIROVO_DEVTOOLS_PORT when several debug builds run at once.
pub fn browser_args() -> String {
  if cfg!(debug_assertions) {
    let port = std::env::var("GIROVO_DEVTOOLS_PORT").ok().and_then(|p| p.parse::<u16>().ok()).unwrap_or(9350);
    format!("{BROWSER_ARGS} --remote-debugging-port={port}")
  } else {
    BROWSER_ARGS.to_string()
  }
}

/// How long a window waits for a WebView2 folder still held (build_retrying).
const BUSY_WAIT: std::time::Duration = std::time::Duration::from_secs(6);

/// Builds a window, again for a few seconds while WebView2 says its folder is
/// still taken: a copy that has just quit — the restart into an update, a
/// reset — may hold it for a moment, and the start then died in its setup
/// ("failed to create webview", HRESULT 0x800700AA, the resource in use; or
/// 0x8007139F while that copy's browser runs with other flags). A label is
/// only Tauri's once its window is made, so the same one can be tried again.
pub fn build_retrying<T>(mut build: impl FnMut() -> tauri::Result<T>) -> tauri::Result<T> {
  let start = std::time::Instant::now();
  loop {
    match build() {
      Err(err) if webview_busy(&err) && start.elapsed() < BUSY_WAIT => {
        eprintln!("[shell] WebView2 folder busy, trying again: {err}");
        std::thread::sleep(std::time::Duration::from_millis(500));
      }
      other => return other,
    }
  }
}

fn webview_busy(err: &tauri::Error) -> bool {
  let text = err.to_string().to_ascii_uppercase();
  text.contains("0X800700AA") || text.contains("0X8007139F")
}

/// WebView2's own folder. A test run (GIROVO_DATA_DIR) keeps it inside its
/// data folder: every process on one WebView2 folder must start it with the
/// same flags, so two debug builds side by side (each with its DevTools port)
/// would refuse each other otherwise (0x8007139F). A real install keeps Tauri's.
pub fn webview_dir() -> Option<std::path::PathBuf> {
  std::env::var_os("GIROVO_DATA_DIR").filter(|d| !d.is_empty()).map(|d| std::path::PathBuf::from(d).join("webview2"))
}

/// What the page needs before its first script runs: the preferences (read
/// synchronously, the theme before the first frame), the platform, then the bridges.
pub fn boot_script(prefs: &BTreeMap<String, String>, version: &str) -> String {
  let boot = serde_json::json!({
    "prefs": prefs,
    "platform": std::env::consts::OS,
    // A source build has no updates, no reports and no publisher certificate: bridge.js leaves their bridges out.
    "official": crate::edition::OFFICIAL,
    // The app's version as package.json has it — a nightly's with its stamp — not Cargo's.
    "version": version,
  });
  format!("window.__GIROVO_BOOT__ = {boot};\n{BRIDGE}")
}

/// The shell's own pages (girovo-shell:), served from the binary: the start
/// window's card, Core's console and their font. Nothing else is there.
pub fn serve_shell(path: &str) -> tauri::http::Response<Vec<u8>> {
  let (body, kind): (&[u8], &str) = match path {
    "/splash.html" => (include_bytes!("../shell/splash.html"), "text/html; charset=utf-8"),
    "/console.html" => (include_bytes!("../shell/console.html"), "text/html; charset=utf-8"),
    "/fonts/google-sans-flex-latin.woff2" => (include_bytes!("../shell/fonts/google-sans-flex-latin.woff2"), "font/woff2"),
    _ => {
      return tauri::http::Response::builder().status(404).body(Vec::new()).unwrap();
    }
  };
  tauri::http::Response::builder()
    .header("Content-Type", kind)
    .header("Cache-Control", "no-store")
    .body(body.to_vec())
    .unwrap()
}

/// Opens a link outside the app: http(s) and mailto only.
pub fn open_external(url: &str) {
  let allowed = url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:");
  if allowed {
    let _ = open::that_detached(url);
  }
}

#[tauri::command]
pub fn open_url(url: String) {
  open_external(&url);
}

/// The frame's colours follow the page's theme (the Electron shell's main.cjs barColors). Native frame for now: nothing to colour.
#[tauri::command]
pub fn titlebar_set_theme(_dark: bool, _dim: u32) {}

/// The window's zoom level (the Electron shell's zoom.cjs): 1.2^level, in half steps from
/// −4 (≈ 48 %) to 4 (≈ 207 %), every start at 100 %.
#[derive(Default)]
pub struct Zoom(std::sync::Mutex<f64>);

/// Strg++ / Strg+- / Strg+0 (src/bridge.js reads the keys by the character they type).
#[tauri::command]
pub fn zoom_step(app: tauri::AppHandle, state: tauri::State<'_, Zoom>, command: String) -> f64 {
  let mut level = state.0.lock().unwrap();
  *level = match command.as_str() {
    "in" => (*level + 0.5).min(4.0),
    "out" => (*level - 0.5).max(-4.0),
    _ => 0.0,
  };
  if let Some(w) = app.get_webview_window("main") {
    let _ = w.set_zoom(1.2f64.powf(*level));
  }
  *level
}

/// The page hears whether its window is on screen (components/shell/useWindowInFront.ts):
/// WebView2 reports a page in a hidden window as visible, and even focused for
/// a moment, so the page would ask for Windows Hello from behind the start
/// window — through a whole update at start.
pub const SHOWN_EVENT: &str = "window:shown";

/// Called wherever the shell shows or hides the app's window.
pub fn tell_shown(app: &tauri::AppHandle, shown: bool) {
  let _ = app.emit_to("main", SHOWN_EVENT, shown);
}

/// Whether the app's window is on screen right now (a page loaded again asks).
#[tauri::command]
pub fn window_shown(app: tauri::AppHandle) -> bool {
  app.get_webview_window("main").and_then(|w| w.is_visible().ok()).unwrap_or(false)
}

/// SessionGuard's last minute: the taskbar button flashes until the window is in front again.
#[tauri::command]
pub fn window_attention(app: tauri::AppHandle, on: bool) {
  if let Some(w) = app.get_webview_window("main") {
    let kind = if on { Some(tauri::UserAttentionType::Informational) } else { None };
    let _ = w.request_user_attention(kind);
  }
}
