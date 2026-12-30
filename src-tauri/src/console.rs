// Core's console (docs/modules.md): the window that comes in the start
// window's place when a module Girovo cannot run without is missing or does
// not pass its check. While Girovo runs, the modules have their page in
// Einstellungen (components/settings/Updates.tsx); this window is for the
// start that cannot go on.
//
// It is the start window's card with the start's path kept (the owner's pick,
// 2026-12-29: "Startweg"): the modules in the order they start, each a
// station; the way on sits at the station where the start stopped, what comes
// after it waits, and what is not needed to start stands apart.
//
// Nothing of it needs the app's page or any module: the card is served from
// the binary (shell/console.html), the model is worked out here and drawn
// there, as the start window does it. It is the only window: the app's own
// is not made, nothing of the app runs, and a repair that helped starts
// Girovo again.

use std::sync::Mutex;
use std::time::Duration;

use girovo_core::store::{ModuleStatus, Status};
use serde_json::{Value, json};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::modules::{Modules, REQUIRED};
use crate::texts::{Console as Words, Lang};

pub const LABEL: &str = "console";
/// The 440px card and the margins its shadow needs, as the start window's.
const WIDTH: f64 = 440.0 + 2.0 * 28.0;
/// A card that has not said its height by then shows as it is: the start's console is all there is to see.
const SHOWN_AT_LATEST: Duration = Duration::from_secs(3);

struct View {
  lang: Lang,
  dark: bool,
  version: String,
  /// A repair or a way back is at work.
  busy: bool,
  /// A repair or a way back was tried and the modules still do not pass.
  failed: bool,
  shown: bool,
  /// Which opening this is, so that a late look at one window never acts on the next.
  opened: u64,
}

/// One console is made at a time: a window's label only counts once it is built.
static OPENING: Mutex<()> = Mutex::new(());
static OPENED: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// The console while it is open.
#[derive(Default)]
pub struct Console(Mutex<Option<View>>);

fn lang_key(lang: Lang) -> &'static str {
  match lang {
    Lang::De => "de",
    Lang::En => "en",
  }
}

/// A module's name: its package's own in this language, else the one built in for a needed module, else its id.
fn name_of(lang: Lang, module: &ModuleStatus) -> String {
  module
    .name
    .get(lang_key(lang))
    .or_else(|| module.name.get("de"))
    .cloned()
    .or_else(|| Words::module(lang, &module.id).map(str::to_owned))
    .unwrap_or_else(|| module.id.clone())
}

/// What the stop at a station says and offers.
fn stop(view: &View, status: &Status, module: &ModuleStatus) -> Value {
  let words = Words::of(view.lang);
  if view.busy {
    return json!({ "lead": Value::Null, "text": crate::edition::own(words.fixing), "actions": [] });
  }
  let mut actions = vec![json!({ "id": "repair", "label": if view.failed { words.again } else { words.repair }, "primary": true })];
  if status.previous.is_some() {
    actions.push(json!({ "id": "back", "label": words.back, "date": status.previous_created.unwrap_or(0) }));
  }
  json!({
    "lead": Words::lead(view.lang, module.problem.unwrap_or("missing")),
    "text": crate::edition::own(if view.failed { words.fix_failed } else { words.fix }),
    "actions": actions,
  })
}

/// What the card shows. `status` is None when the store itself did not open.
fn model(view: &View, status: Option<&Status>, required: &[&str]) -> Value {
  let words = Words::of(view.lang);
  // The core is the program itself: its version is the app's, a pre-release's with its stamp.
  let mut stations = vec![json!({ "name": words.core, "value": view.version, "state": "ok" })];
  let mut extras = Vec::new();
  let mut stopped = false;
  match status {
    None => {
      stations.push(json!({
        "name": words.folder,
        "value": "",
        "state": "bad",
        "stop": {
          "lead": Words::lead(view.lang, "io"),
          "text": crate::edition::own(words.folder_text),
          "actions": [{ "id": "restart", "label": words.again, "primary": true }],
        },
      }));
    }
    Some(status) => {
      // The needed ones in the order they start, then what stands apart.
      for id in required {
        let Some(module) = status.modules.iter().find(|m| m.id == *id) else { continue };
        let name = name_of(view.lang, module);
        let version = module.version.clone().unwrap_or_default();
        if stopped {
          stations.push(json!({ "name": name, "value": words.waiting, "state": "waiting" }));
        } else if module.state == "ok" {
          stations.push(json!({ "name": name, "value": version, "state": "ok" }));
        } else {
          stopped = true;
          let state = if view.busy { "busy" } else { "bad" };
          stations.push(json!({ "name": name, "value": version, "state": state, "stop": stop(view, status, module) }));
        }
      }
      for module in status.modules.iter().filter(|m| !required.contains(&m.id.as_str())) {
        let ok = module.state == "ok";
        let value = if ok { module.version.clone().unwrap_or_default() } else { Words::lead(view.lang, module.problem.unwrap_or("missing")).trim_end_matches('.').to_owned() };
        extras.push(json!({ "name": name_of(view.lang, module), "value": value, "state": if ok { "ok" } else { "bad" } }));
      }
    }
  }
  // The console is all there is of Girovo: leaving it ends the start.
  let actions = if view.busy { json!([]) } else { json!([{ "id": "quit", "label": words.quit, "push": true }]) };
  json!({
    "lang": lang_key(view.lang),
    "dark": view.dark,
    "edition": crate::edition::edition().id(),
    "title": crate::edition::named(words.title_stopped),
    "stations": stations,
    "extras": if extras.is_empty() { Value::Null } else { json!({ "label": words.extras, "rows": extras }) },
    "actions": actions,
  })
}

/// The custom protocol's address of the card, with its first model (as the start window's).
fn card_url(model: &Value) -> tauri::Url {
  let hash = crate::splash::urlencoding(&model.to_string());
  let base = if cfg!(windows) { "http://girovo-shell.localhost/console.html" } else { "girovo-shell://localhost/console.html" };
  tauri::Url::parse(&format!("{base}#{hash}")).expect("console url")
}

fn status(app: &AppHandle) -> Option<Status> {
  app.state::<Modules>().status().ok()
}

/// Opens the console (hidden until it has its height), or brings the open one forward.
pub fn open(app: &AppHandle, lang: Lang, dark: bool) -> tauri::Result<()> {
  let _opening = OPENING.lock().unwrap_or_else(|e| e.into_inner());
  if let Some(w) = app.get_webview_window(LABEL) {
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
    return Ok(());
  }
  let opened = OPENED.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
  let view = View { lang, dark, version: app.package_info().version.to_string(), busy: false, failed: false, shown: false, opened };
  let url = card_url(&model(&view, status(app).as_ref(), &REQUIRED));
  *app.state::<Console>().0.lock().unwrap() = Some(view);
  // Again while a copy that has just quit still holds WebView2's folder (shell.rs).
  let built = crate::shell::build_retrying(|| {
    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(url.clone()));
    if let Some(dir) = crate::shell::webview_dir() {
      builder = builder.data_directory(dir);
    }
    builder
      .title(crate::edition::name())
      .inner_size(WIDTH, 320.0)
      .resizable(false)
      .maximizable(false)
      .decorations(false)
      .transparent(true)
      .shadow(false)
      .center()
      .visible(false)
      // One WebView2 environment for every window of the app (splash.rs).
      .additional_browser_args(&crate::shell::browser_args())
      .build()
  });
  let window = match built {
    Ok(window) => window,
    Err(err) => {
      *app.state::<Console>().0.lock().unwrap() = None;
      return Err(err);
    }
  };
  let gone = app.clone();
  window.on_window_event(move |event| {
    if matches!(event, tauri::WindowEvent::Destroyed) {
      *gone.state::<Console>().0.lock().unwrap() = None;
    }
  });
  let late = app.clone();
  std::thread::spawn(move || {
    std::thread::sleep(SHOWN_AT_LATEST);
    let console = late.state::<Console>();
    let unseen = console.0.lock().unwrap().as_mut().filter(|view| view.opened == opened).is_some_and(|view| !std::mem::replace(&mut view.shown, true));
    if unseen && let Some(w) = late.get_webview_window(LABEL) {
      let _ = w.show();
      let _ = w.set_focus();
    }
  });
  Ok(())
}

/// The console, brought forward: a second start of Girovo finds no other window. False when it is not up.
pub fn brought_forward(app: &AppHandle) -> bool {
  let Some(w) = app.get_webview_window(LABEL) else { return false };
  let _ = w.unminimize();
  let _ = w.show();
  let _ = w.set_focus();
  true
}

fn render(app: &AppHandle) {
  let status = status(app);
  let console = app.state::<Console>();
  let model = {
    let view = console.0.lock().unwrap();
    let Some(view) = view.as_ref() else { return };
    model(view, status.as_ref(), &REQUIRED)
  };
  if let Some(w) = app.get_webview_window(LABEL) {
    let _ = w.eval(format!("window.girovoConsole && window.girovoConsole.render({model})"));
  }
}

fn set(app: &AppHandle, change: impl FnOnce(&mut View)) {
  if let Some(view) = app.state::<Console>().0.lock().unwrap().as_mut() {
    change(view);
  }
}

/// The card says how tall it is (shell/console.html fit()): the window takes it, still centred where it was, and shows.
#[tauri::command]
pub fn console_fit(app: AppHandle, window: tauri::WebviewWindow, height: f64) {
  if window.label() != LABEL {
    return;
  }
  let height = height.clamp(160.0, 900.0);
  let scale = window.scale_factor().unwrap_or(1.0);
  let before = window.inner_size().map(|s| s.height as f64 / scale).unwrap_or(height);
  if (before - height).abs() >= 1.0 {
    if let Ok(pos) = window.outer_position() {
      let dy = ((height - before) / 2.0 * scale).round() as i32;
      let _ = window.set_position(tauri::PhysicalPosition::new(pos.x, pos.y - dy));
    }
    let _ = window.set_size(tauri::LogicalSize::new(WIDTH, height));
  }
  let console = app.state::<Console>();
  let first = console.0.lock().unwrap().as_mut().is_some_and(|view| !std::mem::replace(&mut view.shown, true));
  if first {
    let _ = window.show();
    let _ = window.set_focus();
  }
}

/// A button of the card. Only the console's own page may press one.
#[tauri::command(async)]
pub fn console_action(app: AppHandle, window: tauri::WebviewWindow, id: String) {
  if window.label() != LABEL {
    return;
  }
  let console = app.state::<Console>();
  let busy = console.0.lock().unwrap().as_ref().map(|view| view.busy);
  if busy != Some(false) {
    return;
  }
  match id.as_str() {
    "quit" => app.exit(0),
    "restart" => crate::updater::relaunch(&app),
    "repair" | "back" => {
      set(&app, |view| view.busy = true);
      render(&app);
      let modules = app.state::<Modules>();
      let after = if id == "repair" { modules.repair() } else { modules.rollback() };
      let usable = after.is_ok_and(|status| status.usable) || modules.usable();
      if usable {
        // The start goes on from the beginning, on modules that pass.
        crate::updater::relaunch(&app);
        return;
      }
      set(&app, |view| {
        view.busy = false;
        view.failed = true;
      });
      render(&app);
    }
    _ => {}
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  fn view() -> View {
    View { lang: Lang::De, dark: false, version: "8.0.0-next.202612291200.g8471380".into(), busy: false, failed: false, shown: false, opened: 0 }
  }

  fn module(id: &str, version: Option<&str>, problem: Option<&'static str>, required: bool) -> ModuleStatus {
    let ok = problem.is_none();
    ModuleStatus {
      id: id.into(),
      version: version.map(str::to_owned),
      name: if ok { [("de".to_owned(), format!("Modul {id}")), ("en".to_owned(), format!("Module {id}"))].into() } else { Default::default() },
      summary: Default::default(),
      kind: ok.then(|| "data".to_owned()),
      state: match problem {
        None => "ok",
        Some("missing") => "missing",
        Some(_) => "broken",
      },
      problem,
      detail: None,
      signed_by: None,
      required,
      bytes: 0,
      files: 0,
      publisher: None,
      dir: None,
      provides: Default::default(),
      script: None,
      uses: std::collections::BTreeMap::new(),
      icon: None,
      data: Vec::new(),
      withdrawn: None,
      stopped: false,
    }
  }

  fn status(modules: Vec<ModuleStatus>, previous: Option<u64>) -> Status {
    let usable = modules.iter().all(|m| !m.required || m.state == "ok");
    Status { core: "1.0.0", generation: Some(2), confirmed: true, previous, previous_created: previous.map(|_| 1_798_400_000), rolled_back: None, usable, modules }
  }

  fn states(model: &Value) -> Vec<(String, String, String)> {
    let text = |v: &Value| v.as_str().unwrap_or("").to_owned();
    model["stations"].as_array().unwrap().iter().map(|s| (text(&s["name"]), text(&s["value"]), text(&s["state"]))).collect()
  }

  fn ids(actions: &Value) -> Vec<&str> {
    actions.as_array().unwrap().iter().map(|a| a["id"].as_str().unwrap()).collect()
  }

  #[test]
  fn the_start_stops_at_the_broken_module_and_the_rest_waits() {
    let status = status(
      vec![module("a", Some("1.0.0"), None, true), module("girovo-bankdata-de", Some("1.0.1"), Some("content"), true), module("c", Some("2.0.0"), None, true), module("x", Some("1.1.0"), None, false)],
      Some(1),
    );
    let m = model(&view(), Some(&status), &["a", "girovo-bankdata-de", "c"]);
    assert_eq!(m["title"], crate::edition::named("Girovo startet nicht"));
    assert_eq!(
      states(&m),
      [
        ("Kern".into(), "8.0.0-next.202612291200.g8471380".into(), "ok".into()),
        ("Modul a".into(), "1.0.0".into(), "ok".into()),
        ("Bankenverzeichnis Deutschland".into(), "1.0.1".into(), "bad".into()),
        ("Modul c".into(), "wartet".into(), "waiting".into()),
      ]
    );
    let stop = &m["stations"][2]["stop"];
    assert_eq!(stop["lead"], "Beschädigt.");
    assert_eq!(ids(&stop["actions"]), ["repair", "back"]);
    assert_eq!(stop["actions"][1]["date"], 1_798_400_000u64);
    assert_eq!(m["extras"]["rows"][0]["name"], "Modul x");
    assert_eq!(ids(&m["actions"]), ["quit"]);
  }

  #[test]
  fn without_an_earlier_state_only_the_repair_is_offered() {
    let status = status(vec![module("girovo-bankdata-de", None, Some("missing"), true)], None);
    let mut v = view();
    let m = model(&v, Some(&status), &REQUIRED);
    assert_eq!(m["stations"][1]["stop"]["lead"], "Fehlt.");
    assert_eq!(ids(&m["stations"][1]["stop"]["actions"]), ["repair"]);
    // A repair that did not help says so, and can be tried again.
    v.failed = true;
    let m = model(&v, Some(&status), &REQUIRED);
    assert_eq!(m["stations"][1]["stop"]["actions"][0]["label"], "Erneut versuchen");
    assert!(m["stations"][1]["stop"]["text"].as_str().unwrap().contains("neu"));
    // At work: no button anywhere.
    v.busy = true;
    let m = model(&v, Some(&status), &REQUIRED);
    assert_eq!(m["stations"][1]["state"], "busy");
    assert!(ids(&m["stations"][1]["stop"]["actions"]).is_empty() && ids(&m["actions"]).is_empty());
  }

  #[test]
  fn a_store_that_did_not_open_offers_another_start() {
    let mut v = view();
    v.lang = Lang::En;
    assert_eq!(states(&model(&v, None, &REQUIRED))[..1], [("Core".into(), "8.0.0-next.202612291200.g8471380".into(), "ok".into())]);
    let m = model(&view(), None, &REQUIRED);
    assert_eq!(states(&m)[1], ("Modulordner".into(), String::new(), "bad".into()));
    assert_eq!(ids(&m["stations"][1]["stop"]["actions"]), ["restart"]);
    assert_eq!(ids(&m["actions"]), ["quit"]);
  }
}
