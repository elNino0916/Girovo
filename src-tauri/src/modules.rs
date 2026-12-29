// Core's module store in the app (core/, docs/modules.md).
//
// Girovo 8's parts are modules: packages with a version of their own, kept in
// <data folder>/modules and checked by Core before anything of them is used.
// The first is the bank directory, girovo-bankdata-de. It no longer comes
// inside the server's script: the installer brings it as a package
// (resources/modules/*.gvm, made by scripts/build-modules.mjs), this start
// takes it into the store, and the server asks for its file through
// module_read before it answers the first request (desktop/server/modules.ts).
//
// Which keys a build takes packages from follows its edition, as the updater's
// channels do: a release only the stable key, a nightly the nightly key too,
// a Next build the Next key too. Packages without a signature are taken by a
// build from source. An official build made by hand without a key takes its
// own unsigned packages and no other: build.rs gives it their manifests'
// hashes (GIROVO_SEED_PINS). Official builds from CI sign theirs
// (scripts/build-modules.mjs).
//
// A module changes without a new Girovo through its channel's module list
// (core/src/list.rs): modules_check fetches the list of this build's channel
// from girovo.de and says what is newer than the modules in use, and
// modules_install fetches one such package and takes it into use. Nothing is
// fetched but the list before the user asks for a package. A build from
// source has no channel and asks nobody.
//
// A module with code of its own (kind "service", docs/modules.md "Code
// modules") is not in the installer. The list names it, modules_check says
// it can be installed, and modules_install fetches it the first time the
// user asks for what it does. modules_remove takes such a module out again.
// Its script runs in a worker the page starts (lib/kernel); the shell only
// hands out its files through module_read, checked like any other.

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use girovo_core::package::Policy;
use girovo_core::sign::TrustedKey;
use girovo_core::store::{Available, Offer, Status, Store};
use tauri::Manager;

use crate::edition::{self, Edition};

/// The modules Girovo cannot run without.
pub const REQUIRED: [&str; 1] = ["girovo-bankdata-de"];
/// The packages the installer brought, under the resources.
const SEEDS_DIR: &str = "modules";
/// The manifests of the packages this build brought unsigned, by SHA-256 (build.rs reads modules/seeds.json). Empty when they are signed.
const SEED_PINS: &str = env!("GIROVO_SEED_PINS");
/// The serial of the module list this build was made with (build.rs): no older list is taken.
const LIST_FLOOR: &str = env!("GIROVO_LIST_FLOOR");

/// Where the channels' module lists lie: girovo.de hands out the lists of the modules' repository, each with its signatures (the website's src/modules.ts).
const LIST_BASE: &str = "https://girovo.de/modules/v1/";
/// Packages come from the releases of the modules' repository and from nowhere else.
const PACKAGE_BASE: &str = "https://github.com/elNino0916/GirovoModules/releases/download/";
/// A server that says nothing for this long is given up.
const STALL: Duration = Duration::from_secs(30);
/// The list is small: this long for all of it.
const LIST_WITHIN: Duration = Duration::from_secs(60);
/// The slowest download still waited for. A package gets its size at this rate on top of STALL, so a server that drips cannot hold an install open.
const SLOWEST_BYTES_PER_SECOND: u64 = 16 * 1024;

pub struct Modules {
  store: Option<Store>,
  seeds: Option<PathBuf>,
  /// What the last look at the list found newer than the modules in use.
  offers: Mutex<Vec<Offer>>,
  /// One look or install at a time, so a look never works out its offers around an install.
  network: tauri::async_runtime::Mutex<()>,
}

/// The channel whose module list a build follows: its own. A build from source follows none.
fn channel(edition: Edition) -> Option<&'static str> {
  match edition {
    Edition::Release => Some("stable"),
    Edition::Nightly => Some("nightly"),
    Edition::Next => Some("next"),
    Edition::Source => None,
  }
}

/// Whether a package may be fetched from `url`: only a release file of the modules' repository.
fn from_the_repository(url: &str) -> bool {
  url.strip_prefix(PACKAGE_BASE).is_some_and(|rest| {
    let mut parts = rest.split('/');
    let (tag, file) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let plain = |part: &str| !part.is_empty() && part != "." && part != ".." && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'));
    parts.next().is_none() && plain(tag) && plain(file) && file.ends_with(".gvm")
  })
}

/// The hosts GitHub serves a release's file from: github.com sends on to one of its own.
fn githubs(host: &str) -> bool {
  host == "github.com" || host.strip_suffix(".githubusercontent.com").is_some_and(|sub| !sub.is_empty())
}

/// The client for one request. The list is answered in place, so a
/// redirect from there is followed nowhere. A package's address leads on
/// within GitHub and is followed only there: whoever answers, no copy of
/// Girovo is sent to a host of their choosing.
fn client(app: &tauri::AppHandle, package: bool) -> Result<reqwest::Client, String> {
  let redirects = if package {
    reqwest::redirect::Policy::custom(|attempt| {
      if attempt.previous().len() < 4 && attempt.url().scheme() == "https" && attempt.url().host_str().is_some_and(githubs) { attempt.follow() } else { attempt.stop() }
    })
  } else {
    reqwest::redirect::Policy::none()
  };
  reqwest::Client::builder()
    .https_only(true)
    .redirect(redirects)
    .connect_timeout(STALL)
    // The User-Agent names the app and its version and nothing else about this machine, as the updater's does.
    .user_agent(format!("Girovo/{}", app.package_info().version))
    .build()
    .map_err(|_| "network".to_owned())
}

/// The file at `url`, refusing anything larger than `max` bytes and anything that takes longer than `within`. A refusal is "network".
async fn fetch(client: &reqwest::Client, url: &str, max: usize, within: Duration) -> Result<Vec<u8>, String> {
  let network = || "network".to_owned();
  let all = async {
    let mut res = tokio::time::timeout(STALL, client.get(url).send()).await.map_err(|_| network())?.map_err(|_| network())?;
    if !res.status().is_success() {
      return Err(network());
    }
    let mut out = Vec::new();
    while let Some(chunk) = tokio::time::timeout(STALL, res.chunk()).await.map_err(|_| network())?.map_err(|_| network())? {
      if out.len() + chunk.len() > max {
        return Err(network());
      }
      out.extend_from_slice(&chunk);
    }
    Ok(out)
  };
  tokio::time::timeout(within, all).await.map_err(|_| network())?
}

/// The roles whose packages an edition takes.
fn accepted(edition: Edition) -> &'static [&'static str] {
  match edition {
    Edition::Release => &["stable"],
    Edition::Nightly => &["stable", "nightly"],
    Edition::Next => &["stable", "next"],
    Edition::Source => &["stable", "nightly", "next"],
  }
}

fn policy() -> Policy {
  let edition = edition::edition();
  Policy {
    keys: crate::updater::signing_keys().into_iter().map(|(role, public)| TrustedKey { role: role.to_owned(), public }).collect(),
    accept: accepted(edition).iter().map(|r| (*r).to_owned()).collect(),
    unsigned: edition == Edition::Source,
    pinned: SEED_PINS.split(',').filter(|pin| !pin.is_empty()).map(str::to_owned).collect(),
  }
}

/// The installer's packages; in a debug build, else the ones scripts/build-modules.mjs left in the repository.
fn seeds(app: &tauri::AppHandle) -> Option<PathBuf> {
  let bundled = app.path().resource_dir().ok().map(|res| res.join(SEEDS_DIR));
  let repo = cfg!(debug_assertions).then(|| Path::new(env!("CARGO_MANIFEST_DIR")).join(SEEDS_DIR));
  [bundled, repo].into_iter().flatten().find(|dir| dir.is_dir())
}

/// Opens the store, counts this start, and takes in what the installer brought. Before any window.
pub fn start(app: &tauri::AppHandle) -> Modules {
  let seeds = seeds(app);
  let store = match Store::open(&crate::paths::data_root().join("modules"), policy()) {
    Ok(store) => Some(store),
    Err(err) => {
      eprintln!("[modules] the store did not open: {err}");
      None
    }
  };
  if let Some(store) = &store {
    if let Some(back) = store.begin_start() {
      eprintln!("[modules] generation {} was never confirmed: back to generation {}", back.from, back.to);
    }
    match &seeds {
      Some(dir) => report(&store.seed(dir)),
      None => eprintln!("[modules] this build brought no packages"),
    }
  }
  Modules { store, seeds, offers: Mutex::new(Vec::new()), network: tauri::async_runtime::Mutex::new(()) }
}

fn report(seeded: &girovo_core::store::Seeded) {
  for (id, version) in &seeded.changed {
    eprintln!("[modules] {id} {version} is in use");
  }
  for (file, problem) in &seeded.problems {
    eprintln!("[modules] {file} was not taken: {problem}");
  }
}

impl Modules {
  fn store(&self) -> Result<&Store, String> {
    self.store.as_ref().ok_or_else(|| "io".to_owned())
  }

  /// What is in use and how it fares. An error when the store itself did not open.
  pub fn status(&self) -> Result<Status, String> {
    Ok(self.store()?.status(&REQUIRED))
  }

  /// Whether every module Girovo cannot run without is there and passes its check.
  pub fn usable(&self) -> bool {
    self.status().is_ok_and(|status| status.usable)
  }

  /// Takes the installer's packages again, also versions a way back had left behind.
  pub fn repair(&self) -> Result<Status, String> {
    let store = self.store()?;
    if let Some(dir) = &self.seeds {
      report(&store.repair(dir));
    }
    self.status()
  }

  /// Back to the modules that were in use before the last change.
  pub fn rollback(&self) -> Result<Status, String> {
    self.store()?.rollback().map_err(|problem| problem.code.name().to_owned())?;
    self.status()
  }
}

/// What is in use and how it fares: the console's list.
#[tauri::command(async)]
pub fn modules_status(state: tauri::State<'_, Modules>) -> Result<Status, String> {
  state.status()
}

/// One file of a module in use, checked against its signed manifest on the
/// way out. A refusal is its reason's name ("missing", "content", "signature", …).
/// A version its publisher took back for security hands out nothing ("withdrawn").
#[tauri::command(async)]
pub fn module_read(state: tauri::State<'_, Modules>, id: String, path: String) -> Result<tauri::ipc::Response, String> {
  let store = state.store()?;
  if store.stopped(&id, &REQUIRED) {
    eprintln!("[modules] {id}/{path}: this version was taken back for security");
    return Err("withdrawn".into());
  }
  match store.read(&id, &path) {
    Ok(bytes) => Ok(tauri::ipc::Response::new(bytes)),
    Err(problem) => {
      eprintln!("[modules] {id}/{path}: {problem}");
      Err(problem.code.name().to_owned())
    }
  }
}

/// The app's word that it runs on the modules in use; then what they no longer need goes.
#[tauri::command(async)]
pub fn modules_confirm(state: tauri::State<'_, Modules>) -> Result<(), String> {
  let store = state.store()?;
  if let Err(err) = store.confirm() {
    // The next start counts this one as unconfirmed again; said, so that a way back has its reason.
    eprintln!("[modules] the start could not be written down as good: {err}");
  }
  store.tidy();
  Ok(())
}

/// Takes the installer's packages again, also versions a way back had left behind.
#[tauri::command(async)]
pub fn modules_repair(state: tauri::State<'_, Modules>) -> Result<Status, String> {
  state.repair()
}

/// Back to the modules that were in use before the last change.
#[tauri::command(async)]
pub fn modules_rollback(state: tauri::State<'_, Modules>) -> Result<Status, String> {
  state.rollback()
}

/// A module as the channel's list names it.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
pub struct Listed {
  pub id: String,
  pub version: String,
}

/// What a look at the channel's module list found.
#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Look {
  /// The channel that was asked; None in a build that follows none (a source build).
  pub channel: Option<&'static str>,
  /// Every module the list names, with its version there: the newest the channel has, in use or not.
  pub listed: Vec<Listed>,
  /// Those of them this copy can take: newer than the module in use, and fitting this Core.
  pub offers: Vec<Offer>,
  /// Those that are not in use here and fit this Core: modules to install on request.
  pub available: Vec<Available>,
}

/// Asks girovo.de for this channel's module list and keeps what it offers:
/// one small request, answered with the list and its signatures. No package
/// is fetched. A refusal is its reason's name ("network", "signature", …).
async fn look(app: &tauri::AppHandle) -> Result<Look, String> {
  let Some(channel) = channel(edition::edition()) else { return Ok(Look::default()) };
  app.state::<Modules>().store()?;
  let answer = fetch(&client(app, false)?, &format!("{LIST_BASE}{channel}.json"), girovo_core::list::MAX_SIGNED_BYTES, LIST_WITHIN).await?;
  let app = app.clone();
  tauri::async_runtime::spawn_blocking(move || {
    let modules = app.state::<Modules>();
    let store = modules.store()?;
    let policy = policy();
    let read = girovo_core::list::unwrap(&answer).and_then(|(list, signatures)| girovo_core::list::verify(&list, &signatures, &policy.keys, &policy.accept, channel));
    let found = read.and_then(|(list, _)| {
      store.note_list(&list, LIST_FLOOR.parse().unwrap_or(0))?;
      Ok(Look {
        channel: Some(channel),
        listed: list.modules.iter().map(|entry| Listed { id: entry.id.clone(), version: entry.version.clone() }).collect(),
        offers: store.offers(&list),
        available: store.available(&list),
      })
    });
    let look = found.map_err(|problem| {
      eprintln!("[modules] the {channel} channel's list was not taken: {problem}");
      problem.code.name().to_owned()
    })?;
    *modules.offers.lock().unwrap_or_else(|e| e.into_inner()) = look.offers.clone();
    Ok::<_, String>(look)
  })
  .await
  .map_err(|_| "io".to_owned())?
}

/// Looks at this channel's module list: the version it names for each module,
/// and which of them are newer than the modules in use.
#[tauri::command]
pub async fn modules_check(app: tauri::AppHandle, window: tauri::WebviewWindow) -> Result<Look, String> {
  if window.label() != "main" {
    return Err("denied".into());
  }
  let modules = app.state::<Modules>();
  let _one = modules.network.lock().await;
  look(&app).await
}

/// Fetches `version` of the module `id` and takes it into use, as an update
/// of a module in use or as a module that was not in use before: only on the
/// user's word, only from the modules' repository, and only the very file
/// the signed list names. The list is asked again first, so what is
/// installed is what the channel offers now and not what it offered at the
/// last look: "changed" when that is another version than the user saw,
/// "missing" when it is none. Answers with the state afterwards.
#[tauri::command]
pub async fn modules_install(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String, version: String) -> Result<Status, String> {
  if window.label() != "main" {
    return Err("denied".into());
  }
  let modules = app.state::<Modules>();
  let _one = modules.network.lock().await;
  let found = look(&app).await?;
  // An update of a module in use, or a module that is not in use yet.
  let (entry, fresh) = match found.offers.into_iter().find(|offer| offer.id == id) {
    Some(offer) => (offer.entry, false),
    None => (found.available.into_iter().find(|available| available.id == id).ok_or_else(|| "missing".to_owned())?.entry, true),
  };
  if entry.version != version {
    return Err("changed".into());
  }
  let package = &entry.package;
  if !from_the_repository(&package.url) {
    eprintln!("[modules] {} {} lies outside the modules' repository", entry.id, entry.version);
    return Err("content".into());
  }
  let within = STALL + Duration::from_secs(package.size / SLOWEST_BYTES_PER_SECOND);
  let bytes = fetch(&client(&app, true)?, &package.url, usize::try_from(package.size).map_err(|_| "content".to_owned())?, within).await?;
  let app = app.clone();
  tauri::async_runtime::spawn_blocking(move || {
    let modules = app.state::<Modules>();
    let store = modules.store()?;
    let taken = if fresh { store.add(&entry, &bytes) } else { store.update(&entry, &bytes) };
    let generation = taken.map_err(|problem| {
      eprintln!("[modules] {} {} was not taken: {problem}", entry.id, entry.version);
      problem.code.name().to_owned()
    })?;
    eprintln!("[modules] {} {} is in use, generation {}", entry.id, entry.version, generation.n);
    modules.offers.lock().unwrap_or_else(|e| e.into_inner()).retain(|left| left.id != entry.id);
    modules.status()
  })
  .await
  .map_err(|_| "io".to_owned())?
}

/// Takes the module `id` out of use, on the user's word: never one Girovo
/// does not run without ("unsupported"). The state before stays as the way
/// back. Answers with the state afterwards.
#[tauri::command]
pub async fn modules_remove(app: tauri::AppHandle, window: tauri::WebviewWindow, id: String) -> Result<Status, String> {
  if window.label() != "main" {
    return Err("denied".into());
  }
  let modules = app.state::<Modules>();
  // Not around a look or an install: both work out what is in use.
  let _one = modules.network.lock().await;
  let app = app.clone();
  tauri::async_runtime::spawn_blocking(move || {
    let modules = app.state::<Modules>();
    let generation = modules.store()?.remove(&id, &REQUIRED).map_err(|problem| {
      eprintln!("[modules] {id} was not removed: {problem}");
      problem.code.name().to_owned()
    })?;
    eprintln!("[modules] {id} is out of use, generation {}", generation.n);
    modules.offers.lock().unwrap_or_else(|e| e.into_inner()).retain(|left| left.id != id);
    modules.status()
  })
  .await
  .map_err(|_| "io".to_owned())?
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn an_edition_takes_its_own_key_and_the_stable_one() {
    assert_eq!(accepted(Edition::Release), ["stable"]);
    assert_eq!(accepted(Edition::Next), ["stable", "next"]);
    assert_eq!(accepted(Edition::Nightly), ["stable", "nightly"]);
    assert!(!accepted(Edition::Nightly).contains(&"next") && !accepted(Edition::Next).contains(&"nightly"));
  }

  #[test]
  fn a_build_follows_its_own_channels_list_and_a_source_build_none() {
    assert_eq!(channel(Edition::Release), Some("stable"));
    assert_eq!(channel(Edition::Nightly), Some("nightly"));
    assert_eq!(channel(Edition::Next), Some("next"));
    assert_eq!(channel(Edition::Source), None);
    // Each channel's own key is among the roles its build takes.
    for edition in [Edition::Release, Edition::Nightly, Edition::Next] {
      assert!(accepted(edition).contains(&channel(edition).unwrap()));
    }
  }

  #[test]
  fn a_package_is_fetched_from_the_modules_repository_only() {
    assert!(from_the_repository("https://github.com/elNino0916/GirovoModules/releases/download/girovo-bankdata-de-1.0.1/girovo-bankdata-de-1.0.1.gvm"));
    for url in [
      "https://github.com/elNino0916/Girovo/releases/download/v8.0.0/a.gvm",
      "https://github.com/elNino0916/GirovoModules/releases/download/../../../evil/x/releases/download/a/a.gvm",
      "https://github.com/elNino0916/GirovoModules/releases/download/a/b/c.gvm",
      "https://github.com/elNino0916/GirovoModules/releases/download/a/a.exe",
      "https://github.com/elNino0916/GirovoModules/releases/download/a/a.gvm?x=1",
      "https://github.com/elNino0916/GirovoModules/releases/download//a.gvm",
      "https://github.com.evil.example/elNino0916/GirovoModules/releases/download/a/a.gvm",
      "http://github.com/elNino0916/GirovoModules/releases/download/a/a.gvm",
    ] {
      assert!(!from_the_repository(url), "{url}");
    }
  }

  #[test]
  fn a_packages_address_leads_on_within_github_only() {
    for host in ["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"] {
      assert!(githubs(host), "{host}");
    }
    for host in ["girovo.de", "evilgithub.com", "github.com.evil.example", "githubusercontent.com", ".githubusercontent.com", "githubusercontent.com.evil.example", "raw.githubusercontent.com.evil.example"] {
      assert!(!githubs(host), "{host}");
    }
  }

  #[test]
  fn the_built_in_keys_come_with_their_roles() {
    let policy = policy();
    for role in ["stable", "nightly", "next"] {
      assert!(policy.keys.iter().any(|k| k.role == role && k.public.len() == 32), "{role}");
    }
    assert!(REQUIRED.iter().all(|id| girovo_core::manifest::valid_id(id)));
  }

  /// The packages scripts/build-modules.mjs left for this build, taken as a first start takes them.
  #[test]
  fn this_builds_own_packages_are_taken_and_read() {
    let seeds = Path::new(env!("CARGO_MANIFEST_DIR")).join(SEEDS_DIR);
    if !seeds.join("seeds.json").exists() {
      // Not packed in this checkout yet.
      return;
    }
    let root = std::env::temp_dir().join(format!("girovo-modules-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&root);
    let store = Store::open(&root, policy()).unwrap();
    let seeded = store.seed(&seeds);
    assert!(seeded.problems.is_empty(), "{:?}", seeded.problems);
    let status = store.status(&REQUIRED);
    assert!(status.usable, "{status:?}");
    let banks: Vec<serde_json::Value> = serde_json::from_slice(&store.read("girovo-bankdata-de", "banks.json").unwrap()).unwrap();
    assert!(banks.len() > 2000 && banks.iter().all(|b| b["blz"].is_string() && b["url"].as_str().is_some_and(|u| u.starts_with("https://"))));
    let _ = std::fs::remove_dir_all(&root);
  }
}
