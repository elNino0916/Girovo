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

use std::path::{Path, PathBuf};

use girovo_core::package::Policy;
use girovo_core::sign::TrustedKey;
use girovo_core::store::{Status, Store};
use tauri::Manager;

use crate::edition::{self, Edition};

/// The modules Girovo cannot run without.
pub const REQUIRED: [&str; 1] = ["girovo-bankdata-de"];
/// The packages the installer brought, under the resources.
const SEEDS_DIR: &str = "modules";
/// The manifests of the packages this build brought unsigned, by SHA-256 (build.rs reads modules/seeds.json). Empty when they are signed.
const SEED_PINS: &str = env!("GIROVO_SEED_PINS");

pub struct Modules {
  store: Option<Store>,
  seeds: Option<PathBuf>,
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
  Modules { store, seeds }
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
#[tauri::command(async)]
pub fn module_read(state: tauri::State<'_, Modules>, id: String, path: String) -> Result<tauri::ipc::Response, String> {
  match state.store()?.read(&id, &path) {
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
