// Girovo's desktop shell on Tauri (6.0): a window onto the page, exported
// ahead of time like the Android app's (scripts/build-desktop.mjs), with the
// route handlers running inside it (desktop/server) and this process doing
// what a page cannot — reaching the bank past CORS, keeping files, secrets
// and preferences, the tray, the notifications, the updates.
//
// It replaces the Electron shell: every bridge the page knew there (window.electron*)
// is offered again by src/bridge.js with the same shape, so the page itself
// does not know which shell it runs in.
//
// A start: the start window first (splash.rs) — on the first start after the
// Electron app, the migration screen in it (migrate.rs) — while the app's
// window loads hidden; that one shows once its page has loaded and the start
// window has been in view long enough, and the start window goes. A start
// with Windows for "Neue Umsätze melden" (`--background`) shows neither: Girovo
// waits in the notification area (background.rs).

mod api;
mod background;
mod clock;
mod closing;
mod edition;
mod files;
mod frame;
mod gemma;
mod hello;
mod http;
pub mod install_window;
mod leftover;
mod mcp_path;
mod migrate;
mod model;
mod modules;
mod paths;
mod pdf;
mod prefs;
mod publisher_cert;
mod reset;
mod save;
mod secret;
mod secret_migration;
mod security_key;
mod shell;
mod console;
mod splash;
mod store;
mod sync_lan;
mod telemetry;
mod telemetry_scrub;
mod texts;
mod updater;

use std::sync::Arc;
use std::sync::mpsc;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// Off the main thread, like the file commands (files.rs): a write the disk or a
/// virus scanner holds up must never stall the window.
#[tauri::command(async)]
fn prefs_set(state: tauri::State<'_, prefs::Prefs>, key: String, value: Option<String>) -> bool {
  // The consent and the install id are the telemetry hub's (telemetry::hub_key).
  if telemetry::hub_key(&key) {
    return false;
  }
  state.set(&key, value.as_deref())
}

/// How long the app's page may take to load before its window shows anyway.
const PAGE_LOAD_LIMIT: Duration = Duration::from_secs(30);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  edition::keep_build_mark();
  let builder = tauri::Builder::default().runtime(tauri_runtime_wry::Wry::default());
  // First: a second start (the Start menu, a click on a notice) brings the
  // running window forward instead. Not for a test run (GIROVO_DATA_DIR): a
  // copy of its own, which must never hand itself over to the installed app.
  let test_run = std::env::var_os("GIROVO_DATA_DIR").is_some_and(|d| !d.is_empty());
  // Linux: a copy still running from before a package update is not handed
  // this start, it is ended (leftover.rs). It would show the old version.
  if !test_run {
    leftover::end_replaced_copies();
  }
  let builder =
    if test_run { builder } else { builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
      // A .girovoupdate double-clicked while Girovo runs.
      updater::open_bundle(app, argv);
      background::bring_forward(app);
    })) };
  let app = builder
    .plugin(tauri_plugin_notification::init())
    // The preferences — once a reset the last run could not finish is finished (reset.rs).
    .manage(reset::prefs_at_start())
    .manage(http::Requests::default())
    .manage(background::Background::default())
    .manage(closing::Closing::default())
    .manage(shell::Zoom::default())
    .plugin(updater::plugin())
    .manage(model::Model::default())
    .manage(Arc::new(sync_lan::LanShelf::default()))
    .manage(telemetry::Telemetry::default())
    .manage(api::Api::default())
    .manage(console::Console::default())
    .register_uri_scheme_protocol("girovo-shell", |_ctx, request| shell::serve_shell(request.uri().path()))
    .setup(|app| {
      // Before any window: a copy stuck on its way out would freeze this one's page (leftover.rs).
      leftover::end_stuck_copies();
      // The time by the PTB's servers, for this side too (clock.rs).
      clock::start();
      // Linux: a SIGTERM quits cleanly, the page's writes first.
      #[cfg(target_os = "linux")]
      leftover::quit_on_sigterm(app.handle().clone());
      // The deletes the last run could not finish (a kept PIN's file a scanner
      // held): before the page or anything here reads the saved files (files.rs).
      files::finish_owed_deletes();
      // Core's module store: what the installer brought is in place before the page asks for it (modules.rs).
      app.manage(modules::start(app.handle()));
      // First, so that a start that fails is reported too.
      app.state::<telemetry::Telemetry>().start(app.handle());
      // What the updater found before telemetry was up: this start being an update, say.
      updater::report_state(app.handle());
      // Girovo Next's local model: only what is on the disk is looked at here,
      // nothing starts before the first question (gemma.rs).
      app.manage(gemma::Gemma::new(app.handle()));
      let handle = app.handle().clone();
      let prefs = app.state::<prefs::Prefs>();
      let lang = texts::lang(&prefs);
      let hidden = background::started_hidden();
      // Started with Windows by an entry the checks no longer want: the entry
      // goes, and so does this start, which nobody asked to see. Preferences
      // that could not be read say nothing about the switch: then only this
      // start goes, and the entry stays for the next login.
      if hidden && !background::enabled(&handle) {
        if !prefs.unreadable() {
          background::set_login_item(false);
        }
        handle.exit(0);
        return Ok(());
      }
      // A module Girovo cannot run without is missing or does not pass its
      // check: Core's console comes in the start's place (console.rs). The
      // app's window is not made and nothing of the app runs; a repair that
      // helped starts Girovo again. A start with Windows that nobody asked
      // to see ends quietly: the next start by hand shows the console.
      if !app.state::<modules::Modules>().usable() {
        if hidden {
          handle.exit(0);
        } else {
          console::open(&handle, lang, splash::dark(prefs.get("fints.theme")), console::Mode::Start)?;
        }
        return Ok(());
      }
      let mut migration = migrate::needed(&prefs).then(migrate::steps);
      if hidden {
        if let Some(steps) = migration.take() {
          migrate::run_unseen(&prefs, &steps);
        }
      }
      let splash = if hidden {
        None
      } else {
        let s = splash::Splash::open(
          &handle,
          lang,
          splash::dark(prefs.get("fints.theme")),
          app.package_info().version.to_string(),
          false,
          migration.clone().map(|steps| splash::Migrating { steps, at: 0, secret_failed: false }),
        )?;
        app.manage(s.clone());
        Some(s)
      };

      // Updates (updater/): the install window takes over from the start
      // window once the app has quit for an installer, looking as it did; the
      // way back to 5.x takes the start with Windows away first, as Electron's
      // beforeInstall did (5.x would not know the entry's `--background`).
      let card = splash.clone();
      updater::set_install_window(&handle, move |started| {
        let (dark, lang, header, footer, steps) = match &card {
          Some(c) => c.install_view(),
          None => (false, texts::Lang::De, String::new(), String::new(), Vec::new()),
        };
        let options = install_window::Options {
          installer_pid: started.installer_pid,
          app_exe: started.app_exe.as_ref().map(|p| p.display().to_string()).unwrap_or_default(),
          version: started.version.clone(),
          releases_url: started.releases_url.clone(),
          dark,
          lang: Some(lang),
          header,
          footer,
          steps,
        };
        if let Err(err) = install_window::spawn(&options) {
          eprintln!("[updater] no install window: {err}");
        }
      });
      updater::get(&handle).on_before_install(|notice| {
        if notice.back {
          background::set_login_item(false);
        }
      });

      // The app's window, hidden until it is ready to be seen.
      let (loaded_tx, loaded) = mpsc::channel::<()>();
      let script = shell::boot_script(&prefs.snapshot(), &app.package_info().version.to_string());
      // Again while a copy that has just quit still holds WebView2's folder (shell.rs).
      shell::build_retrying(|| {
        let loaded_tx = loaded_tx.clone();
        let mut builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()));
        if let Some(dir) = shell::webview_dir() {
          builder = builder.data_directory(dir);
        }
        builder
          .title(edition::name())
          .inner_size(1280.0, 840.0)
          .min_inner_size(900.0, 600.0)
          .center()
          .visible(false)
          // Windows: the page draws the title bar and its caption buttons (frame.rs). Linux keeps its own.
          .decorations(cfg!(not(windows)))
          .initialization_script(script.clone())
          .additional_browser_args(&shell::browser_args())
          .on_page_load(move |window, payload| {
            if payload.event() == PageLoadEvent::Finished {
              let _ = loaded_tx.send(());
            }
            // The Girovo API holds calls until the new page is ready again (api/mod.rs).
            if payload.event() == PageLoadEvent::Started {
              api::page_loading(window.app_handle());
            }
          })
          .on_new_window(|url, _features| {
            // A link the page opens in a new window goes to the browser, never into the app.
            shell::open_external(url.as_str());
            tauri::webview::NewWindowResponse::Deny
          })
          .build()
      })?;
      frame::install(&handle);
      frame::watch_maximized(&handle);
      // With "Neue Umsätze melden" on, closing hides the window in the notification area.
      if let Some(w) = app.get_webview_window("main") {
        let closer = handle.clone();
        w.on_window_event(move |event| {
          // Core's console, opened from Einstellungen, goes with the app's window (console.rs).
          if let tauri::WindowEvent::Destroyed = event {
            console::close(&closer);
          }
          if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if background::hide_on_close(&closer) {
              api.prevent_close();
            } else if !closing::passed(&closer) {
              // The page's writes on the disk first (closing.rs), then the close again.
              api.prevent_close();
              closing::after_flush(&closer, |app| {
                closing::pass(app);
                if let Some(w) = app.get_webview_window("main") {
                  let _ = w.close();
                }
              });
            }
          }
        });
      }
      background::start(&handle);
      // The Girovo API listens from the start while its switch is on, logged in or not (api/mod.rs).
      api::start_if_on(&handle);
      // The LAN shelf as the last start left it.
      sync_lan::start_if_on(&app.state::<Arc<sync_lan::LanShelf>>(), &prefs);

      std::thread::spawn(move || start(handle, splash, migration, loaded));
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      prefs_set,
      files::fs_list,
      files::fs_read,
      files::fs_write,
      files::fs_delete,
      files::fs_rename,
      files::folder_get,
      files::folder_put,
      files::folder_remove,
      http::http_open,
      http::http_body,
      http::http_cancel,
      model::model_files,
      modules::modules_status,
      modules::module_read,
      modules::modules_confirm,
      modules::modules_repair,
      modules::modules_rollback,
      model::model_read,
      model::model_open,
      model::model_run,
      model::model_release,
      pdf::pdf_export,
      save::file_save,
      shell::titlebar_set_theme,
      frame::caption_minimize,
      frame::caption_toggle_maximize,
      frame::caption_close,
      frame::caption_is_maximized,
      frame::caption_rect,
      shell::window_attention,
      shell::window_shown,
      reset::app_reset,
      reset::lan_forget,
      shell::zoom_step,
      shell::open_url,
      splash::splash_fit,
      console::console_fit,
      console::console_action,
      console::console_open,
      background::background_set,
      background::background_result,
      background::background_notice,
      hello::hello_available,
      hello::hello_enroll,
      hello::hello_unlock,
      publisher_cert::publisher_cert_status,
      publisher_cert::publisher_cert_install,
      publisher_cert::publisher_cert_remove,
      security_key::security_key_available,
      security_key::security_key_register,
      security_key::security_key_open,
      clock::clock_samples,
      secret::linked_unlock_secret,
      secret::migrate_secret,
      secret::secret_state,
      secret::secret_renew,
      updater::updater_get,
      updater::updater_check,
      updater::updater_download,
      updater::updater_cancel,
      updater::updater_install,
      updater::updater_restart,
      closing::app_flush_ready,
      closing::app_flushed,
      updater::updater_set_auto,
      updater::updater_set_early,
      updater::updater_choose_file,
      updater::updater_install_file,
      updater::updater_dismiss_file,
      updater::updater_save_bundle,
      updater::updater_dismiss_saved,
      updater::updater_set_channel,
      updater::updater_open_release,
      sync_lan::sync_lan,
      sync_lan::sync_pick_folder,
      sync_lan::sync_device_name,
      telemetry::telemetry_shown,
      telemetry::telemetry_set_consent,
      telemetry::telemetry_event,
      telemetry::telemetry_error,
      telemetry::telemetry_relay,
      gemma::gemma_state,
      gemma::gemma_download,
      gemma::gemma_cancel,
      gemma::gemma_remove,
      gemma::gemma_prompt,
      api::api_set_enabled,
      api::api_page_ready,
      api::api_waiting,
      api::api_status,
      api::api_reply,
      api::api_client_icon,
      api::api_notify,
      api::api_focus_window,
      mcp_path::api_mcp_path,
    ])
    .build(tauri::generate_context!())
    .expect("error while running Girovo");
  let code = app.run_return(|app, event| {
    // Telemetry's last word, however the app ends: the last window closed,
    // the tray's "Beenden", an update (the Electron shell's main.cjs will-quit).
    if let tauri::RunEvent::Exit = event {
      app.state::<telemetry::Telemetry>().closing(app);
      // The local model's server ends with the app, a download stops (gemma.rs).
      gemma::on_exit(app);
      // The Girovo API's connections end, its socket file goes (api/mod.rs).
      api::on_exit(app);
    }
  });
  // Past Tauri's cleanup (the plugins' exit hooks, the updater's installer
  // among them, then the windows hidden): the end, without the DLLs' exit code
  // a quitting copy once hung in (leftover.rs).
  leftover::end_process(code);
}

/// The start, off the main thread: the migration if this is the first start
/// after the Electron app, then the app's window once its page has loaded.
/// Without a start window (a start with Windows) the window stays hidden.
fn start(app: tauri::AppHandle, splash: Option<Arc<splash::Splash>>, migration: Option<Vec<&'static str>>, loaded: mpsc::Receiver<()>) {
  let Some(splash) = splash else { return };
  // An update at start (the Electron shell's main.cjs updateAtStart): its check runs
  // beside the rest of the start; what it found is installed before the app's
  // window opens — the app then quits for the installer.
  let updater = updater::get(&app);
  // Started by double-clicking a .girovoupdate: that file is what this start
  // is for, not whichever update is newest.
  let opened = updater::open_bundle(&app, std::env::args());
  let check = updater.start_check(&*splash);
  if let Some(steps) = migration {
    migrate::run(&app, &splash, &app.state::<prefs::Prefs>(), steps);
  }
  let _ = loaded.recv_timeout(PAGE_LOAD_LIMIT);
  if !opened && updater.update_at_start_blocking(check, &*splash) {
    return;
  }
  splash.step("opening");
  splash.wait_held();
  let shown = splash.clone();
  let _ = app.clone().run_on_main_thread(move || {
    if let Some(w) = app.get_webview_window("main") {
      let _ = w.show();
      let _ = w.set_focus();
    }
    shell::tell_shown(&app, true);
    shown.close();
  });
}
