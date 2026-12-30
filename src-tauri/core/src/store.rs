//! The module store on this computer.
//!
//!   <root>/packages/<id>/<version>/    an installed package, laid out (package.rs)
//!   <root>/generations/<n>.json        which version of each module is in use
//!   <root>/current.json                the generation in use, and how its starts went
//!   <root>/staging/                    packages on their way in
//!
//! Installing a package changes nothing that runs: it only puts a checked
//! copy beside the others. Using it is a new generation, written whole and
//! then pointed at, so modules change together or not at all. A generation
//! counts as good once the app says so (confirm); one that is started a few
//! times without that is left for the one before it, and the versions it
//! brought are not taken from a seed again until a repair asks for them.
//!
//! Nothing is believed because it lies in the store. Every use reads the
//! package's manifest again, checks its signature by the build's policy, and
//! checks each file's bytes against the manifest before handing them out.
//! The generation files themselves are plain local state: someone who can
//! write here can pick among installed packages, never add an unsigned one.
//!
//! The store's folders are folders of its own. A link or junction in the
//! place of one is taken away before anything is read, written or removed
//! through it, so a change in here never reaches a folder outside.

use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Cursor, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use crate::list::{Entry, List, Withdrawn};
use crate::manifest::{self, Kind, Manifest, Texts};
use crate::package::{self, Package, Policy, Trust};
use crate::version::{Range, Version};
use crate::{CORE_API, Code, Problem, Result, hex};

/// How often a generation may start without the app calling it good before the one before it comes back.
pub const UNCONFIRMED_STARTS: u32 = 3;
/// The kinds this Core can put to use: files a module reads, and script the
/// app's kernel runs in a worker. The others install once Core can run them.
const USABLE_KINDS: [Kind; 2] = [Kind::Data, Kind::Service];
const GENERATIONS_KEPT: usize = 10;
/// No generation Core writes comes near it; a file numbered higher is not counted.
const MAX_GENERATION: u64 = 1 << 53;

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
pub struct Generation {
  pub format: String,
  pub v: u64,
  pub n: u64,
  /// Seconds since 1970.
  pub created: u64,
  /// "seed", "install", "repair": what made it.
  pub reason: String,
  /// Module → version.
  pub modules: BTreeMap<String, String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RolledBack {
  pub from: u64,
  pub to: u64,
  pub at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct State {
  format: String,
  v: u64,
  generation: u64,
  confirmed: bool,
  starts: u32,
  #[serde(default)]
  previous: Option<u64>,
  /// Module → the versions a rollback left behind: a seed does not bring them back by itself.
  #[serde(default)]
  refused: BTreeMap<String, Vec<String>>,
  #[serde(default)]
  rolled_back: Option<RolledBack>,
  /// Modules the user took out: a seed does not bring one back by itself.
  #[serde(default)]
  removed: Vec<String>,
}

/// The highest serial of each channel's module list seen so far (lists.json).
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
struct Lists {
  format: String,
  v: u64,
  serials: BTreeMap<String, u64>,
  /// The versions each channel's newest list takes back.
  #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
  withdrawn: BTreeMap<String, Vec<Withdrawn>>,
}

/// A newer version of a module in use, as its channel's list offers it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Offer {
  pub id: String,
  pub version: String,
  /// The version in use now.
  pub current: String,
  /// The package's size.
  pub bytes: u64,
  /// The kinds of data the newer version asks to be let near.
  pub data: Vec<String>,
  /// The list's entry: what the package fetched has to be.
  #[serde(skip)]
  pub entry: Entry,
}

/// A module the channel's list has that is not in use here: one to install on request.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Available {
  pub id: String,
  pub version: String,
  /// Its name and what it is, as the list says them.
  pub name: Texts,
  pub summary: Texts,
  /// Contract → version it offers, as the list says.
  pub provides: BTreeMap<String, String>,
  /// The package's size.
  pub bytes: u64,
  /// Its icon, an SVG's text, as the list brings it.
  pub icon: Option<String>,
  /// The kinds of data it asks to be let near.
  pub data: Vec<String>,
  #[serde(skip)]
  pub entry: Entry,
}

/// An installed package that passed its checks.
#[derive(Clone, Debug)]
pub struct Installed {
  pub manifest: Manifest,
  pub trust: Trust,
  dir: PathBuf,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Seeded {
  /// What a seed put in use: module and version.
  pub changed: Vec<(String, String)>,
  /// Seed files that were refused, by file name.
  pub problems: Vec<(String, Problem)>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleStatus {
  pub id: String,
  pub version: Option<String>,
  pub name: Texts,
  /// What it is, in a line, by language; empty when the package cannot be read.
  pub summary: Texts,
  pub kind: Option<String>,
  /// "ok", "missing" or "broken".
  pub state: &'static str,
  /// Why it is broken: a Code's name.
  pub problem: Option<&'static str>,
  pub detail: Option<String>,
  /// The role of the key that signed it; None for an unsigned package.
  pub signed_by: Option<String>,
  /// Whether Girovo cannot run without it.
  pub required: bool,
  pub bytes: u64,
  /// How many files it holds.
  pub files: u64,
  /// Who made it, by its manifest; None when the package cannot be read.
  pub publisher: Option<String>,
  /// The folder its files lie in; None when no version of it is in use.
  pub dir: Option<String>,
  /// Contract → the version of it this module offers.
  pub provides: BTreeMap<String, String>,
  /// The script a service module runs, a path among its files.
  pub script: Option<String>,
  /// What it asks of Girovo itself: contract → the range it works with.
  pub uses: BTreeMap<String, String>,
  /// Its icon, an SVG's text.
  pub icon: Option<String>,
  /// The kinds of data it asked to be let near.
  pub data: Vec<String>,
  /// Set when its publisher took this version back: "security" or "fault".
  pub withdrawn: Option<&'static str>,
  /// Taken back for security, and Girovo runs without it: its files are handed to nothing.
  pub stopped: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
  pub core: &'static str,
  pub generation: Option<u64>,
  pub confirmed: bool,
  /// The generation a way back leads to, if there is one.
  pub previous: Option<u64>,
  /// When that generation was made, in seconds since 1970.
  pub previous_created: Option<u64>,
  pub rolled_back: Option<RolledBack>,
  /// Every required module is there and whole.
  pub usable: bool,
  pub modules: Vec<ModuleStatus>,
}

pub struct Store {
  root: PathBuf,
  policy: Policy,
  platform: &'static str,
  /// One change at a time.
  changing: Mutex<()>,
}

static STAGED: AtomicU32 = AtomicU32::new(0);

fn now() -> u64 {
  SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn missing(detail: impl Into<String>) -> Problem {
  Problem::new(Code::Missing, detail)
}

/// Whether `path` is a folder of its own: a link or junction to one is not.
fn plain_dir(path: &Path) -> bool {
  fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_dir())
}

/// A folder of the store, made if it is missing. A link or a file in its
/// place goes first: the link itself, never what it points to.
fn own_dir(path: &Path) -> io::Result<()> {
  if fs::symlink_metadata(path).is_ok() && !plain_dir(path) {
    // remove_dir takes a junction or a folder link, remove_file a file or a link to one.
    fs::remove_dir(path).or_else(|_| fs::remove_file(path))?;
  }
  fs::create_dir_all(path)?;
  if plain_dir(path) { Ok(()) } else { Err(io::Error::new(io::ErrorKind::InvalidInput, "a folder of the store is a link")) }
}

/// `bytes` at `path`, whole or not at all: written beside it, on the disk, then moved over it.
fn replace(path: &Path, bytes: &[u8]) -> io::Result<()> {
  let mut beside = path.as_os_str().to_owned();
  beside.push(".new");
  let beside = PathBuf::from(beside);
  // A new file each time: what a start left there, or a link or folder put there, is not written through.
  if fs::symlink_metadata(&beside).is_ok() {
    let _ = fs::remove_file(&beside).or_else(|_| fs::remove_dir_all(&beside));
  }
  let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&beside)?;
  file.write_all(bytes)?;
  file.sync_all()?;
  drop(file);
  // Windows does not move a file over one marked read-only. Only a file of the store's own is unmarked, never through a link.
  #[cfg(windows)]
  if let Ok(meta) = fs::symlink_metadata(path)
    && meta.file_type().is_file()
    && meta.permissions().readonly()
  {
    let mut permissions = meta.permissions();
    // Windows only: there the mark is one attribute of the file, with no rights for others behind it.
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    let _ = fs::set_permissions(path, permissions);
  }
  fs::rename(&beside, path)
}

/// `from` moved to `to` in the same folder tree, over whatever lies there:
/// a folder or a link in a file's place goes first, the link itself and never
/// what it points to.
fn move_over(from: &Path, to: &Path) -> io::Result<()> {
  if let Ok(meta) = fs::symlink_metadata(to) {
    if plain_dir(to) {
      fs::remove_dir_all(to)?;
    } else if !meta.file_type().is_file() {
      fs::remove_dir(to).or_else(|_| fs::remove_file(to))?;
    } else if cfg!(windows) && meta.permissions().readonly() {
      // Windows does not move a file over one marked read-only (replace).
      let mut permissions = meta.permissions();
      #[allow(clippy::permissions_set_readonly_false)]
      permissions.set_readonly(false);
      let _ = fs::set_permissions(to, permissions);
    }
  }
  fs::rename(from, to)
}

/// Whether the file at `path` is a file of its own with exactly these bytes' size and hash.
fn is_file_of(path: &Path, size: u64, sha256: &str) -> bool {
  if !fs::symlink_metadata(path).is_ok_and(|meta| meta.file_type().is_file() && meta.len() == size) {
    return false;
  }
  let Ok(file) = File::open(path) else { return false };
  let mut sha = Sha256::new();
  io::copy(&mut file.take(size.saturating_add(1)), &mut sha).is_ok_and(|read| read == size) && hex(&sha.finalize()) == sha256
}

/// A broken copy in `target` put right from the fresh one in `staging`, file
/// by file, for when the folder itself cannot be moved away. Every folder on
/// the way is one of the store's own, never a link. The manifest comes last:
/// until then the copy does not pass and nothing of it is used.
fn mend(staging: &Path, target: &Path, manifest: &Manifest) -> io::Result<()> {
  if !plain_dir(target) {
    return Err(io::Error::new(io::ErrorKind::InvalidInput, "a package's folder is a link"));
  }
  for file in &manifest.files {
    let to = package::file_path(target, &file.path);
    let mut dir = target.join(package::FILES_DIR);
    own_dir(&dir)?;
    let mut parts: Vec<&str> = file.path.split('/').collect();
    parts.pop();
    for part in parts {
      dir.push(part);
      own_dir(&dir)?;
    }
    if !is_file_of(&to, file.size, &file.sha256) {
      move_over(&package::file_path(staging, &file.path), &to)?;
    }
  }
  for name in [package::SIGNATURES_NAME, package::MANIFEST_NAME] {
    let (from, to) = (staging.join(name), target.join(name));
    if fs::symlink_metadata(&from).is_ok() {
      move_over(&from, &to)?;
    } else if fs::symlink_metadata(&to).is_ok() {
      // An unsigned package: signatures left by another content are not its own.
      fs::remove_file(&to).or_else(|_| fs::remove_dir(&to))?;
    }
  }
  Ok(())
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
  let mut text = String::new();
  File::open(path).ok()?.take(1024 * 1024).read_to_string(&mut text).ok()?;
  serde_json::from_str(&text).ok()
}

impl Store {
  /// The store in `root`, made if it is not there yet.
  pub fn open(root: &Path, policy: Policy) -> io::Result<Store> {
    let store = Store { root: root.to_path_buf(), policy, platform: manifest::this_platform(), changing: Mutex::new(()) };
    store.own_dirs()?;
    // Whatever a start that ended early left on its way in.
    store.clear_staging();
    Ok(store)
  }

  /// The store's folders, each one its own, the store's own folder first
  /// (`modules` as a link would put all of it somewhere else): checked at the start and again
  /// before anything is laid out, written or removed through them, since a
  /// link can be put in a folder's place while Girovo runs.
  fn own_dirs(&self) -> io::Result<()> {
    own_dir(&self.root)?;
    for dir in ["packages", "generations", "staging"] {
      own_dir(&self.root.join(dir))?;
    }
    Ok(())
  }

  fn clear_staging(&self) {
    if let Ok(entries) = fs::read_dir(self.root.join("staging")) {
      for entry in entries.flatten() {
        // Of a link only the link goes (remove_dir_all does not follow one).
        let _ = fs::remove_dir_all(entry.path()).or_else(|_| fs::remove_file(entry.path()));
      }
    }
  }

  fn package_dir(&self, id: &str, version: &str) -> PathBuf {
    self.root.join("packages").join(id).join(version)
  }

  fn generation_path(&self, n: u64) -> PathBuf {
    self.root.join("generations").join(format!("{n}.json"))
  }

  fn state_path(&self) -> PathBuf {
    self.root.join("current.json")
  }

  fn state(&self) -> Option<State> {
    read_json::<State>(&self.state_path()).filter(|s| s.format == "girovo-store" && s.v == 1)
  }

  fn write_state(&self, state: &State) -> io::Result<()> {
    replace(&self.state_path(), serde_json::to_string_pretty(state).unwrap_or_default().as_bytes())
  }

  pub fn generation(&self, n: u64) -> Option<Generation> {
    read_json::<Generation>(&self.generation_path(n))
      .filter(|g| g.format == "girovo-generation" && g.v == 1 && g.n == n)
      .filter(|g| g.modules.iter().all(|(id, version)| manifest::valid_id(id) && Version::parse(version).is_some()))
  }

  /// The generation in use.
  pub fn current(&self) -> Option<Generation> {
    self.generation(self.state()?.generation)
  }

  /// Whether this Core, on this computer, can put the package to use.
  fn usable(&self, manifest: &Manifest) -> Result<()> {
    let unsupported = |detail: String| Err(Problem::new(Code::Unsupported, detail));
    if !USABLE_KINDS.contains(&manifest.kind) {
      return unsupported(format!("a package of kind \"{}\", which this Core does not run yet", manifest.kind.name()));
    }
    if manifest.platform != "any" && manifest.platform != self.platform {
      return unsupported(format!("a package for {}", manifest.platform));
    }
    if let Some(range) = &manifest.requires.core {
      let core = Version::parse(CORE_API).unwrap_or_else(|| Version::new(0, 0, 0));
      if !Range::parse(range).is_some_and(|r| r.holds(&core)) {
        return unsupported(format!("a package for Core {range}; this is Core {CORE_API}"));
      }
    }
    Ok(())
  }

  /// The installed package's manifest, once its signature and its name are checked. Its files are not read.
  pub fn load(&self, id: &str, version: &str) -> Result<Installed> {
    if !manifest::valid_id(id) || Version::parse(version).is_none() {
      return Err(missing(format!("\"{id}\" {version} is no module")));
    }
    let dir = self.package_dir(id, version);
    let manifest_bytes = read_small(&dir.join(package::MANIFEST_NAME), manifest::MAX_BYTES).map_err(|_| missing(format!("{id} {version} is not installed")))?;
    let signatures = read_small(&dir.join(package::SIGNATURES_NAME), crate::sign::MAX_BYTES).ok();
    let trust = package::trust(&manifest_bytes, signatures.as_deref(), &self.policy)?;
    let manifest = Manifest::parse(&manifest_bytes)?;
    if manifest.id != id || manifest.version != version {
      return Err(Problem::new(Code::Content, format!("the folder of {id} {version} holds {} {}", manifest.id, manifest.version)));
    }
    self.usable(&manifest)?;
    Ok(Installed { manifest, trust, dir })
  }

  /// One file of an installed package held to its manifest, read through without being kept.
  fn check_installed(&self, installed: &Installed, path: &str) -> Result<()> {
    let listed = installed.manifest.file(path).ok_or_else(|| missing(format!("{} has no file \"{path}\"", installed.manifest.id)))?;
    let content = |what: &str| Problem::new(Code::Content, format!("\"{path}\" of {} {} {what}", installed.manifest.id, installed.manifest.version));
    let file = File::open(package::file_path(&installed.dir, path)).map_err(|_| content("is gone"))?;
    let mut sha = Sha256::new();
    let size = io::copy(&mut file.take(listed.size.saturating_add(1)), &mut sha)?;
    if size != listed.size || hex(&sha.finalize()) != listed.sha256 {
      return Err(content("is not the file its manifest names"));
    }
    Ok(())
  }

  /// One file of an installed package, checked against its manifest.
  fn read_installed(&self, installed: &Installed, path: &str) -> Result<Vec<u8>> {
    let listed = installed.manifest.file(path).ok_or_else(|| missing(format!("{} has no file \"{path}\"", installed.manifest.id)))?;
    let content = |what: &str| Problem::new(Code::Content, format!("\"{path}\" of {} {} {what}", installed.manifest.id, installed.manifest.version));
    let mut file = File::open(package::file_path(&installed.dir, path)).map_err(|_| content("is gone"))?;
    // One byte more than the manifest gives would already be too many.
    let mut bytes = Vec::with_capacity(usize::try_from(listed.size).unwrap_or(0).min(64 * 1024 * 1024));
    Read::by_ref(&mut file).take(listed.size.saturating_add(1)).read_to_end(&mut bytes)?;
    if bytes.len() as u64 != listed.size || hex(&Sha256::digest(&bytes)) != listed.sha256 {
      return Err(content("is not the file its manifest names"));
    }
    Ok(bytes)
  }

  /// The installed package with every file read through and checked.
  pub fn verify(&self, id: &str, version: &str) -> Result<Installed> {
    let installed = self.load(id, version)?;
    for file in &installed.manifest.files {
      self.check_installed(&installed, &file.path)?;
    }
    Ok(installed)
  }

  /// A file of the module in use, checked on its way out.
  /// Whether a list took the version `id` is in use at back, and whether for security.
  fn taken_back(&self, id: &str, version: &str) -> Option<bool> {
    let lists = read_json::<Lists>(&self.lists_path()).filter(|l| l.format == "girovo-lists" && l.v == 1)?;
    let mut found = None;
    for taken in lists.withdrawn.values().flatten().filter(|taken| taken.id == id && taken.version == version) {
      found = Some(found.unwrap_or(false) || taken.security);
    }
    found
  }

  /// Whether `id` is in use at a version taken back for security and is
  /// not one of `required`. Such a module is not run. A module Girovo cannot
  /// start without is never stopped this way: a list is not a switch that
  /// turns Girovo off.
  pub fn stopped(&self, id: &str, required: &[&str]) -> bool {
    if required.contains(&id) {
      return false;
    }
    let version = self.current().and_then(|generation| generation.modules.get(id).cloned());
    version.is_some_and(|version| self.taken_back(id, &version) == Some(true))
  }

  pub fn read(&self, id: &str, path: &str) -> Result<Vec<u8>> {
    let generation = self.current().ok_or_else(|| missing("no modules are in use yet"))?;
    let version = generation.modules.get(id).ok_or_else(|| missing(format!("{id} is not in use")))?;
    let installed = self.load(id, version)?;
    self.read_installed(&installed, path)
  }

  /// Puts an opened package into the store, beside what is there. Nothing uses it until a generation names it.
  pub fn install<F: Read + io::Seek>(&self, package: &mut Package<F>) -> Result<(String, String)> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    self.install_locked(package)
  }

  fn install_locked<F: Read + io::Seek>(&self, package: &mut Package<F>) -> Result<(String, String)> {
    self.usable(&package.manifest)?;
    let (id, version) = (package.manifest.id.clone(), package.manifest.version.clone());
    let target = self.package_dir(&id, &version);
    self.own_dirs()?;
    if self.verify(&id, &version).is_ok() {
      // The same package, whole: nothing to do.
      if fs::read(target.join(package::MANIFEST_NAME)).is_ok_and(|bytes| bytes == package.manifest_bytes) {
        return Ok((id, version));
      }
      // One version is one content: a whole package is never changed where
      // it lies while the generation in use or the way back names it. A copy
      // nothing names makes way, or a repair could never get past it.
      let state = self.state();
      let named = state.iter().flat_map(|s| [Some(s.generation), s.previous]).flatten().filter_map(|n| self.generation(n)).any(|g| g.modules.get(&id) == Some(&version));
      if named {
        return Err(Problem::new(Code::Content, format!("{id} {version} is installed with other content")));
      }
    }
    own_dir(&self.root.join("packages").join(&id))?;
    let staging = self.root.join("staging").join(format!("{id}-{version}-{}-{}", std::process::id(), STAGED.fetch_add(1, Ordering::Relaxed)));
    let _ = fs::remove_dir_all(&staging);
    if let Err(problem) = package.extract(&staging) {
      let _ = fs::remove_dir_all(&staging);
      return Err(problem);
    }
    // A broken copy under this version makes way.
    let placed = (|| {
      if fs::symlink_metadata(&target).is_ok() {
        let aside = self.root.join("staging").join(format!("old-{id}-{version}-{}-{}", std::process::id(), STAGED.fetch_add(1, Ordering::Relaxed)));
        if fs::rename(&target, &aside).is_err() {
          // Windows moves no folder that a window or a program has open
          // inside it. The copy is broken, so it is mended where it lies.
          return mend(&staging, &target, &package.manifest);
        }
        let _ = fs::remove_dir_all(&aside);
      }
      fs::rename(&staging, &target)
    })();
    let _ = fs::remove_dir_all(&staging);
    placed?;
    // What lies there now is held to its manifest once more, whichever way it came.
    self.verify(&id, &version)?;
    Ok((id, version))
  }

  fn highest_generation(&self) -> u64 {
    fs::read_dir(self.root.join("generations"))
      .map(|entries| entries.flatten().filter_map(|e| e.file_name().to_str()?.strip_suffix(".json")?.parse::<u64>().ok()).filter(|n| *n < MAX_GENERATION).max().unwrap_or(0))
      .unwrap_or(0)
  }

  /// A new generation: the one in use with `changes` applied (a version to
  /// use, or None to take the module out). Every package it names is checked
  /// whole first. It starts unconfirmed, with the old one as the way back.
  pub fn activate(&self, changes: &[(String, Option<String>)], reason: &str) -> Result<Generation> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    self.activate_locked(changes, reason)
  }

  fn activate_locked(&self, changes: &[(String, Option<String>)], reason: &str) -> Result<Generation> {
    self.change_locked(changes, reason, &|_| {})
  }

  /// `activate`, with `mark` having its say on what is written down beside the new generation.
  fn change_locked(&self, changes: &[(String, Option<String>)], reason: &str, mark: &dyn Fn(&mut State)) -> Result<Generation> {
    let state = self.state();
    let before = state.as_ref().and_then(|s| self.generation(s.generation));
    let mut modules = before.as_ref().map(|g| g.modules.clone()).unwrap_or_default();
    for (id, version) in changes {
      match version {
        Some(version) => {
          self.verify(id, version)?;
          modules.insert(id.clone(), version.clone());
        }
        None => {
          modules.remove(id);
        }
      }
    }
    self.own_dirs()?;
    let mut n = self.highest_generation() + 1;
    if n >= MAX_GENERATION {
      // A file numbered up there that nothing names is not a generation of
      // Core's: it goes, or no change could ever be made again.
      let named = state.iter().flat_map(|s| [Some(s.generation), s.previous]).flatten().max().unwrap_or(0);
      if let Ok(entries) = fs::read_dir(self.root.join("generations")) {
        for entry in entries.flatten() {
          if entry.file_name().to_str().and_then(|name| name.strip_suffix(".json")?.parse::<u64>().ok()).is_some_and(|number| number > named) {
            let _ = fs::remove_file(entry.path());
          }
        }
      }
      n = self.highest_generation() + 1;
    }
    if n >= MAX_GENERATION {
      return Err(Problem::new(Code::Io, "the store's generations are numbered out"));
    }
    // The way back is the last generation the app called good: one that never ran well is not kept as it.
    let previous = match &state {
      Some(state) if !state.confirmed => state.previous,
      _ => before.as_ref().map(|g| g.n),
    };
    let generation = Generation { format: "girovo-generation".to_owned(), v: 1, n, created: now(), reason: reason.to_owned(), modules };
    replace(&self.generation_path(generation.n), serde_json::to_string_pretty(&generation).unwrap_or_default().as_bytes())?;
    let (refused, mut removed) = state.map(|s| (s.refused, s.removed)).unwrap_or_default();
    // A module put to use is no longer one the user took out.
    removed.retain(|id| !generation.modules.contains_key(id));
    let mut next = State { format: "girovo-store".to_owned(), v: 1, generation: generation.n, confirmed: false, starts: 0, previous, refused, rolled_back: None, removed };
    mark(&mut next);
    self.write_state(&next)?;
    Ok(generation)
  }

  /// Back to the generation before, with what the left one brought marked as
  /// refused. A way back the user `asked` for undoes a removal too. One Core
  /// takes by itself leaves out what the user took out: a module removed on
  /// purpose does not come back because another change did not start.
  fn roll_back(&self, state: &State, asked: bool) -> Option<RolledBack> {
    let to = state.previous?;
    let (left, back) = (self.generation(state.generation), self.generation(to)?);
    // The way back has to work itself. A module the user took out is left out again below, so its copy is not asked.
    let stays_out = |id: &String| !asked && state.removed.contains(id);
    if back.modules.iter().any(|(id, version)| !stays_out(id) && self.verify(id, version).is_err()) {
      return None;
    }
    let mut refused = state.refused.clone();
    // What the left generation brought, and what the ones under it brought that never ran well either.
    let between: Vec<Generation> = (to.saturating_add(1)..state.generation).rev().take(GENERATIONS_KEPT).filter_map(|n| self.generation(n)).collect();
    for (id, version) in left.iter().chain(between.iter()).flat_map(|g| &g.modules) {
      if back.modules.get(id) != Some(version) {
        let versions = refused.entry(id.clone()).or_default();
        if !versions.contains(version) {
          versions.push(version.clone());
        }
      }
    }
    let rolled_back = RolledBack { from: state.generation, to, at: now() };
    let again: Vec<String> = if asked { Vec::new() } else { state.removed.iter().filter(|id| back.modules.contains_key(*id)).cloned().collect() };
    let removed = state.removed.iter().filter(|id| !back.modules.contains_key(*id) || again.contains(id)).cloned().collect();
    let next = State { generation: to, confirmed: true, starts: 0, previous: None, refused, rolled_back: Some(rolled_back.clone()), removed, ..state.clone() };
    self.write_state(&next).ok()?;
    if !again.is_empty() {
      let changes: Vec<(String, Option<String>)> = again.into_iter().map(|id| (id, None)).collect();
      let told = rolled_back.clone();
      // When this cannot be written the module is in use again, and Einstellungen → Updates shows it.
      let _ = self.change_locked(&changes, "remove", &|state| {
        state.confirmed = true;
        state.rolled_back = Some(told.clone());
      });
    }
    Some(rolled_back)
  }

  /// Counts this start. A generation started more than UNCONFIRMED_STARTS
  /// times without a confirm is left for the one before it; what is returned
  /// then says so.
  pub fn begin_start(&self) -> Option<RolledBack> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    let mut state = self.state()?;
    if state.confirmed {
      return None;
    }
    state.starts = state.starts.saturating_add(1);
    if state.starts > UNCONFIRMED_STARTS
      && let Some(rolled_back) = self.roll_back(&state, false)
    {
      return Some(rolled_back);
    }
    let _ = self.write_state(&state);
    None
  }

  /// The app's word that the generation in use works. An error when it could not be written down.
  pub fn confirm(&self) -> io::Result<()> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(mut state) = self.state().filter(|s| !s.confirmed) {
      state.confirmed = true;
      state.starts = 0;
      self.write_state(&state)?;
    }
    Ok(())
  }

  /// The way back, asked for: the generation before, if there is one that works.
  pub fn rollback(&self) -> Result<RolledBack> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    let state = self.state().ok_or_else(|| missing("no modules are in use yet"))?;
    self.roll_back(&state, true).ok_or_else(|| missing("there is no earlier state to go back to"))
  }

  /// Takes the packages in `dir` (the ones the installer brought) into use
  /// where they are newer than what is in use, or where what is in use is
  /// missing or broken. Never steps a working module back, and leaves a
  /// version a rollback refused alone while the module works without it.
  pub fn seed(&self, dir: &Path) -> Seeded {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    self.seed_locked(dir)
  }

  fn seed_locked(&self, dir: &Path) -> Seeded {
    let mut seeded = Seeded::default();
    let mut files: Vec<PathBuf> = fs::read_dir(dir)
      .map(|entries| entries.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case(package::EXTENSION))).collect())
      .unwrap_or_default();
    files.sort();
    let state = self.state();
    let in_use = state.as_ref().and_then(|s| self.generation(s.generation)).map(|g| g.modules).unwrap_or_default();
    let mut changes: Vec<(String, Option<String>)> = Vec::new();
    for file in files {
      let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
      let mut package = match package::open(&file, &self.policy) {
        Ok(package) => package,
        Err(problem) => {
          seeded.problems.push((name, problem));
          continue;
        }
      };
      let (id, version) = (package.manifest.id.clone(), package.manifest.parsed_version());
      let used = in_use.get(&id);
      let works = used.is_some_and(|v| self.verify(&id, v).is_ok());
      let newer = used.and_then(|v| Version::parse(v)).is_none_or(|v| version > v);
      let refused = state.as_ref().is_some_and(|s| s.refused.get(&id).is_some_and(|versions| versions.contains(&package.manifest.version)));
      // A second seed of the same module: the higher version wins.
      let planned = changes.iter().find(|(planned, _)| *planned == id).and_then(|(_, v)| v.as_deref()).and_then(Version::parse);
      // A refused version stays out while the module works without it, and
      // while the module is not in use at all: the way back took it out.
      // A module the user took out stays out until they install it again.
      let taken_out = used.is_none() && state.as_ref().is_some_and(|s| s.removed.contains(&id));
      if planned.is_some_and(|p| p >= version) || (works && !newer) || (refused && (works || used.is_none())) || taken_out {
        continue;
      }
      match self.install_locked(&mut package) {
        Ok((id, version)) => {
          changes.retain(|(planned, _)| *planned != id);
          if used != Some(&version) {
            changes.push((id, Some(version)));
          }
        }
        Err(problem) => seeded.problems.push((name, problem)),
      }
    }
    if !changes.is_empty() {
      match self.activate_locked(&changes, "seed") {
        Ok(_) => seeded.changed = changes.into_iter().filter_map(|(id, version)| Some((id, version?))).collect(),
        Err(problem) => seeded.problems.push(("generation".to_owned(), problem)),
      }
    }
    seeded
  }

  fn lists_path(&self) -> PathBuf {
    self.root.join("lists.json")
  }

  fn refuses(&self, state: Option<&State>, id: &str, version: &str) -> bool {
    state.is_some_and(|s| s.refused.get(id).is_some_and(|versions| versions.iter().any(|v| v == version)))
  }

  /// Remembers a verified list's serial. A list older than one seen before
  /// is refused: someone between Girovo and the server cannot hand out last
  /// month's list again.
  ///
  /// `floor` is the serial this build was made with: a copy that has seen
  /// no list yet takes none from before its own build either.
  pub fn note_list(&self, list: &List, floor: u64) -> Result<()> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    if list.serial < floor {
      return Err(Problem::new(Code::Signature, format!("list {} of the {} channel is from before this build, which was made with list {floor}", list.serial, list.channel)));
    }
    // A file that cannot be read right now is not an empty one: the look
    // fails and the next one asks again, so a locked file does not let an
    // older list in. Only a file that is not there, or holds nothing this
    // Core reads, starts the memory anew.
    let known = match fs::metadata(self.lists_path()) {
      Err(e) if e.kind() == io::ErrorKind::NotFound => Lists::default(),
      Err(e) => return Err(e.into()),
      Ok(_) => {
        fs::read(self.lists_path())?;
        read_json::<Lists>(&self.lists_path()).filter(|l| l.format == "girovo-lists" && l.v == 1).unwrap_or_default()
      }
    };
    let (mut serials, mut withdrawn) = (known.serials, known.withdrawn);
    let seen = serials.get(&list.channel).copied();
    match seen {
      Some(seen) if list.serial < seen => Err(Problem::new(Code::Signature, format!("list {} of the {} channel comes after list {seen}", list.serial, list.channel))),
      _ => {
        // The newest list says what is taken back: one it no longer names is
        // given back. Under the number seen before, nothing is given back:
        // two lists of one number are not told apart by age, so what either
        // takes back stays taken back until a later list. A copy that saw
        // the number under a Core from before versions were taken back has
        // only the number, and notes what the list takes back now.
        let mut taken = list.withdrawn.clone();
        if seen == Some(list.serial) {
          for old in withdrawn.get(&list.channel).into_iter().flatten() {
            match taken.iter_mut().find(|t| t.id == old.id && t.version == old.version) {
              Some(known) => known.security |= old.security,
              None => taken.push(old.clone()),
            }
          }
        }
        // It is the word of the channel this copy is on now: what another
        // channel's list took back before is not kept beside it, or a copy
        // that left that channel would never hear it was given back.
        let kept = withdrawn.get(&list.channel).map(Vec::as_slice).unwrap_or_default();
        if seen == Some(list.serial) && kept == taken.as_slice() && withdrawn.len() == usize::from(!taken.is_empty()) {
          return Ok(());
        }
        serials.insert(list.channel.clone(), list.serial);
        withdrawn.clear();
        if !taken.is_empty() {
          withdrawn.insert(list.channel.clone(), taken);
        }
        self.own_dirs()?;
        let lists = Lists { format: "girovo-lists".to_owned(), v: 1, serials, withdrawn };
        replace(&self.lists_path(), serde_json::to_string_pretty(&lists).unwrap_or_default().as_bytes())?;
        Ok(())
      }
    }
  }

  /// Whether a change made now could be taken back: the generation in use
  /// has run, or one that has is kept behind it. A first generation that
  /// never ran has nothing behind it, so nothing is put on top of it.
  fn has_way_back(state: Option<&State>) -> bool {
    state.is_some_and(|s| s.confirmed || s.previous.is_some())
  }

  /// What `list` has that is newer than a module in use. A module not in
  /// use is not offered, nor a version a way back left behind, nor one for
  /// another Core, nor one the list itself takes back, and nothing while a
  /// change could not be taken back.
  pub fn offers(&self, list: &List) -> Vec<Offer> {
    let state = self.state();
    if !Self::has_way_back(state.as_ref()) {
      return Vec::new();
    }
    let in_use = state.as_ref().and_then(|s| self.generation(s.generation)).map(|g| g.modules).unwrap_or_default();
    let core = Version::parse(CORE_API).unwrap_or_else(|| Version::new(0, 0, 0));
    list
      .modules
      .iter()
      .filter_map(|entry| {
        let current = in_use.get(&entry.id)?;
        let newer = Version::parse(&entry.version)? > Version::parse(current)?;
        let fits = entry.core.as_deref().is_none_or(|range| Range::parse(range).is_some_and(|r| r.holds(&core)));
        (newer && fits && !list.takes_back(&entry.id, &entry.version) && !self.refuses(state.as_ref(), &entry.id, &entry.version)).then(|| Offer {
          id: entry.id.clone(),
          version: entry.version.clone(),
          current: current.clone(),
          bytes: entry.package.size,
          data: entry.permissions.kinds(),
          entry: entry.clone(),
        })
      })
      .collect()
  }

  /// What `list` has that is not in use here and fits this Core: the
  /// modules to install on request. One that is in use and no longer passes
  /// its check is among them, since installing it anew is its repair where
  /// no installer brings it. Nothing while a change could not be taken back.
  pub fn available(&self, list: &List) -> Vec<Available> {
    let state = self.state();
    if !Self::has_way_back(state.as_ref()) {
      return Vec::new();
    }
    let in_use = state.as_ref().and_then(|s| self.generation(s.generation)).map(|g| g.modules).unwrap_or_default();
    let core = Version::parse(CORE_API).unwrap_or_else(|| Version::new(0, 0, 0));
    list
      .modules
      .iter()
      .filter(|entry| in_use.get(&entry.id).is_none_or(|version| self.verify(&entry.id, version).is_err()))
      .filter(|entry| entry.core.as_deref().is_none_or(|range| Range::parse(range).is_some_and(|r| r.holds(&core))))
      // A version the list takes back is not put into anyone's hands, whatever the reason.
      .filter(|entry| !list.takes_back(&entry.id, &entry.version))
      .map(|entry| Available {
        id: entry.id.clone(),
        version: entry.version.clone(),
        name: entry.name.clone(),
        summary: entry.summary.clone(),
        provides: entry.provides.clone(),
        bytes: entry.package.size,
        icon: entry.icon.clone(),
        data: entry.permissions.kinds(),
        entry: entry.clone(),
      })
      .collect()
  }

  /// The package fetched for `entry`, opened: it has to be the file the list
  /// names and a package this build accepts in its own right.
  fn fetched<'a>(&self, entry: &Entry, bytes: &'a [u8]) -> Result<Package<Cursor<&'a [u8]>>> {
    let other = |detail: &str| Problem::new(Code::Content, format!("{} {}: {detail}", entry.id, entry.version));
    if bytes.len() as u64 != entry.package.size || hex(&Sha256::digest(bytes)) != entry.package.sha256 {
      return Err(other("the file fetched is not the package the list names"));
    }
    let package = Package::open(Cursor::new(bytes), &self.policy)?;
    if package.manifest.id != entry.id || package.manifest.version != entry.version || hex(&Sha256::digest(&package.manifest_bytes)) != entry.manifest_sha256 {
      return Err(other("the package is another than the list names"));
    }
    // What the list said the module offers is what the user was shown: the package has to offer just that.
    if !entry.provides.is_empty() && entry.provides != package.manifest.provides {
      return Err(other("the package offers something else than the list names"));
    }
    // And what it asks to be let near is what the user agreed to by installing.
    if entry.permissions.kinds() != package.manifest.data() {
      return Err(other("the package asks for other data than the list names"));
    }
    Ok(package)
  }

  /// Takes the package fetched for `entry` into use as a module that was
  /// not in use before, or whose copy in use no longer passes its check: what
  /// "Installieren" at a feature does. The user asked for it by name, so a
  /// version a way back left behind is taken again. The new generation
  /// starts unconfirmed, with the one before as the way back.
  pub fn add(&self, entry: &Entry, bytes: &[u8]) -> Result<Generation> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    let mut package = self.fetched(entry, bytes)?;
    let state = self.state();
    if !Self::has_way_back(state.as_ref()) {
      return Err(Problem::new(Code::Unsupported, "the modules in use have not run yet: a module added now could not be taken out again"));
    }
    // Without the generation in use, the new one would name this module alone.
    let Some(current) = state.as_ref().and_then(|s| self.generation(s.generation)) else {
      return Err(missing("the modules in use cannot be read"));
    };
    if current.modules.get(&entry.id).is_some_and(|version| self.verify(&entry.id, version).is_ok()) {
      return Err(Problem::new(Code::Unsupported, format!("{} is in use already", entry.id)));
    }
    let (id, version) = self.install_locked(&mut package)?;
    self.change_locked(&[(id.clone(), Some(version.clone()))], "add", &|state| {
      if let Some(versions) = state.refused.get_mut(&id) {
        versions.retain(|refused| *refused != version);
      }
      state.refused.retain(|_, versions| !versions.is_empty());
    })
  }

  /// Takes a module out of use: what "Entfernen" does. Never one of
  /// `required`, which Girovo does not run without. The generation before
  /// stays as the way back, and its files stay as long as that names them.
  /// A seed does not bring the module back; installing it again does.
  /// Girovo starts without the module as well as with it, so a state that
  /// ran well still counts as one: Core never goes back from a removal by
  /// itself.
  pub fn remove(&self, id: &str, required: &[&str]) -> Result<Generation> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    if required.contains(&id) {
      return Err(Problem::new(Code::Unsupported, format!("Girovo does not run without {id}")));
    }
    if !self.current().is_some_and(|g| g.modules.contains_key(id)) {
      return Err(missing(format!("{id} is not in use")));
    }
    let ran_well = self.state().is_some_and(|state| state.confirmed);
    self.change_locked(&[(id.to_owned(), None)], "remove", &|state| {
      if !state.removed.iter().any(|removed| removed == id) {
        state.removed.push(id.to_owned());
      }
      state.confirmed = ran_well;
    })
  }

  /// Takes the package fetched for `entry` into use: it has to be the file
  /// the list names, a package this build accepts in its own right, and newer
  /// than what is in use. The new generation starts unconfirmed, with the
  /// one before as the way back.
  pub fn update(&self, entry: &Entry, bytes: &[u8]) -> Result<Generation> {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    let mut package = self.fetched(entry, bytes)?;
    let state = self.state();
    if !Self::has_way_back(state.as_ref()) {
      return Err(Problem::new(Code::Unsupported, "the modules in use have not run yet: an update now could not be taken back"));
    }
    let in_use = state.as_ref().and_then(|s| self.generation(s.generation)).map(|g| g.modules).unwrap_or_default();
    let current = in_use.get(&entry.id).ok_or_else(|| missing(format!("{} is not in use", entry.id)))?;
    if Version::parse(current).is_none_or(|current| package.manifest.parsed_version() <= current) {
      return Err(Problem::new(Code::Unsupported, format!("{} {} is not newer than {current}", entry.id, entry.version)));
    }
    if self.refuses(state.as_ref(), &entry.id, &entry.version) {
      return Err(Problem::new(Code::Unsupported, format!("{} {} was left behind by a way back", entry.id, entry.version)));
    }
    let (id, version) = self.install_locked(&mut package)?;
    self.activate_locked(&[(id, Some(version))], "update")
  }

  /// Seeds again with nothing refused: what "Reparieren" does.
  pub fn repair(&self, dir: &Path) -> Seeded {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    let mut unwritten = None;
    if let Some(mut state) = self.state().filter(|s| !s.refused.is_empty()) {
      state.refused.clear();
      unwritten = self.write_state(&state).err();
    }
    let mut seeded = self.seed_locked(dir);
    if let Some(err) = unwritten {
      seeded.problems.push(("current.json".to_owned(), err.into()));
    }
    seeded
  }

  /// What is in use and how it fares, with `required` modules listed even when they are missing.
  pub fn status(&self, required: &[&str]) -> Status {
    let state = self.state();
    let generation = state.as_ref().and_then(|s| self.generation(s.generation));
    let in_use = generation.as_ref().map(|g| g.modules.clone()).unwrap_or_default();
    let mut ids: Vec<String> = in_use.keys().cloned().collect();
    for id in required {
      if !in_use.contains_key(*id) {
        ids.push((*id).to_owned());
      }
    }
    ids.sort();
    let modules: Vec<ModuleStatus> = ids
      .into_iter()
      .map(|id| {
        let required = required.contains(&id.as_str());
        let Some(version) = in_use.get(&id) else {
          return ModuleStatus {
            id,
            version: None,
            name: Texts::new(),
            summary: Texts::new(),
            kind: None,
            state: "missing",
            problem: Some(Code::Missing.name()),
            detail: None,
            signed_by: None,
            required,
            bytes: 0,
            files: 0,
            publisher: None,
            dir: None,
            provides: BTreeMap::new(),
            script: None,
            uses: BTreeMap::new(),
            icon: None,
            data: Vec::new(),
            withdrawn: None,
            stopped: false,
          };
        };
        match self.verify(&id, version) {
          Ok(installed) => ModuleStatus {
            version: Some(version.clone()),
            name: installed.manifest.name.clone(),
            summary: installed.manifest.summary.clone(),
            kind: Some(installed.manifest.kind.name().to_owned()),
            state: "ok",
            problem: None,
            detail: None,
            signed_by: match &installed.trust {
              Trust::Signed(signer) => Some(signer.role.clone()),
              Trust::Unsigned => None,
            },
            required,
            bytes: installed.manifest.files.iter().map(|f| f.size).sum(),
            files: installed.manifest.files.len() as u64,
            publisher: Some(installed.manifest.publisher.name.clone()),
            dir: Some(installed.dir.display().to_string()),
            provides: installed.manifest.provides.clone(),
            script: installed.manifest.script(),
            uses: installed.manifest.uses(),
            icon: installed.manifest.icon.as_ref().and_then(|path| self.read_installed(&installed, path).ok()).and_then(|bytes| String::from_utf8(bytes).ok()),
            data: installed.manifest.data(),
            withdrawn: self.taken_back(&id, version).map(|security| if security { "security" } else { "fault" }),
            stopped: !required && self.taken_back(&id, version) == Some(true),
            id,
          },
          Err(problem) => ModuleStatus {
            // Where it should lie: the place to look when it does not pass.
            dir: Some(self.package_dir(&id, version).display().to_string()),
            id,
            version: Some(version.clone()),
            name: Texts::new(),
            summary: Texts::new(),
            kind: None,
            state: if problem.code == Code::Missing { "missing" } else { "broken" },
            problem: Some(problem.code.name()),
            detail: Some(problem.detail),
            signed_by: None,
            required,
            bytes: 0,
            files: 0,
            publisher: None,
            provides: BTreeMap::new(),
            script: None,
            uses: BTreeMap::new(),
            icon: None,
            data: Vec::new(),
            withdrawn: None,
            stopped: false,
          },
        }
      })
      .collect();
    let previous = state.as_ref().and_then(|s| s.previous).and_then(|n| self.generation(n));
    Status {
      core: CORE_API,
      generation: generation.as_ref().map(|g| g.n),
      confirmed: state.as_ref().is_some_and(|s| s.confirmed),
      previous: previous.as_ref().map(|g| g.n),
      previous_created: previous.as_ref().map(|g| g.created),
      rolled_back: state.and_then(|s| s.rolled_back),
      usable: required.iter().all(|id| modules.iter().any(|m| m.id == *id && m.state == "ok")),
      modules,
    }
  }

  /// Removes packages neither the generation in use nor the way back names, and old generation files.
  pub fn tidy(&self) {
    let _changing = self.changing.lock().unwrap_or_else(|e| e.into_inner());
    let Some(state) = self.state() else { return };
    let kept: Vec<Generation> = [Some(state.generation), state.previous].into_iter().flatten().filter_map(|n| self.generation(n)).collect();
    if kept.is_empty() || self.own_dirs().is_err() {
      return;
    }
    if let Ok(ids) = fs::read_dir(self.root.join("packages")) {
      for id_dir in ids.flatten() {
        let id = id_dir.file_name().to_string_lossy().into_owned();
        // Only a module's own folder is looked into: never through a link, never a stray name.
        if !manifest::valid_id(&id) || !plain_dir(&id_dir.path()) {
          continue;
        }
        let Ok(versions) = fs::read_dir(id_dir.path()) else { continue };
        for version_dir in versions.flatten() {
          let version = version_dir.file_name().to_string_lossy().into_owned();
          if !kept.iter().any(|g| g.modules.get(&id) == Some(&version)) {
            let _ = fs::remove_dir_all(version_dir.path());
          }
        }
        // Empty once its last version went.
        let _ = fs::remove_dir(id_dir.path());
      }
    }
    let mut numbers: Vec<u64> = fs::read_dir(self.root.join("generations"))
      .map(|entries| entries.flatten().filter_map(|e| e.file_name().to_str()?.strip_suffix(".json")?.parse::<u64>().ok()).collect())
      .unwrap_or_default();
    numbers.sort_unstable();
    // A file numbered beyond what Core writes is not a generation.
    for n in numbers.iter().filter(|n| **n >= MAX_GENERATION) {
      let _ = fs::remove_file(self.generation_path(*n));
    }
    numbers.retain(|n| *n < MAX_GENERATION);
    let old = numbers.len().saturating_sub(GENERATIONS_KEPT);
    for n in numbers.into_iter().take(old).filter(|n| !kept.iter().any(|g| g.n == *n)) {
      let _ = fs::remove_file(self.generation_path(n));
    }
  }
}

fn read_small(path: &Path, max_bytes: usize) -> io::Result<Vec<u8>> {
  let mut bytes = Vec::new();
  File::open(path)?.take(max_bytes as u64 + 1).read_to_end(&mut bytes)?;
  if bytes.len() > max_bytes {
    return Err(io::Error::new(io::ErrorKind::InvalidData, "too large"));
  }
  Ok(bytes)
}

#[cfg(test)]
mod tests {
  use std::io::Cursor;

  use super::*;
  use crate::package::tests::{bank_package, build, next_policy};
  use crate::sign::SecretKey;
  use crate::sign::tests::key;
  use crate::testing::Folder;

  const BANKS: &str = "girovo-bankdata-de";

  struct Fixture {
    folder: Folder,
    next: SecretKey,
  }

  impl Fixture {
    fn new() -> Fixture {
      Fixture { folder: Folder::new("store"), next: key(1) }
    }

    fn store(&self) -> Store {
      Store::open(&self.folder.0.join("modules"), next_policy(&self.next)).unwrap()
    }

    /// A seed folder holding the bank directory at `version`.
    fn seeds(&self, name: &str, version: &str, banks: &[u8]) -> PathBuf {
      let dir = self.folder.0.join(name);
      fs::create_dir_all(&dir).unwrap();
      fs::write(dir.join(format!("{BANKS}-{version}.gvm")), bank_package(version, banks, Some(&self.next))).unwrap();
      dir
    }
  }

  fn changed(seeded: &Seeded) -> Vec<(&str, &str)> {
    seeded.changed.iter().map(|(id, version)| (id.as_str(), version.as_str())).collect()
  }

  #[test]
  fn a_first_start_takes_the_seed_into_use() {
    let f = Fixture::new();
    let store = f.store();
    assert!(store.current().is_none());
    assert_eq!(store.read(BANKS, "banks.json").err().map(|p| p.code), Some(Code::Missing));
    assert!(!store.status(&[BANKS]).usable);

    let seeded = store.seed(&f.seeds("seeds", "1.0.0", b"[1]"));
    assert_eq!((changed(&seeded), seeded.problems.len()), (vec![(BANKS, "1.0.0")], 0));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    let status = store.status(&[BANKS]);
    assert!(status.usable && !status.confirmed);
    assert_eq!((status.generation, status.previous), (Some(1), None));
    assert_eq!((status.modules[0].state, status.modules[0].signed_by.as_deref(), status.modules[0].required), ("ok", Some("next"), true));

    // The same seed again changes nothing.
    assert_eq!(store.seed(&f.folder.0.join("seeds")), Seeded::default());
    assert_eq!(store.current().unwrap().n, 1);
  }

  #[test]
  fn a_newer_seed_is_a_new_generation_and_an_older_one_is_left() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let seeded = store.seed(&f.seeds("b", "1.1.0", b"[1,2]"));
    assert_eq!(changed(&seeded), [(BANKS, "1.1.0")]);
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2]");
    let status = store.status(&[BANKS]);
    assert_eq!((status.generation, status.previous, status.confirmed), (Some(2), Some(1), false));
    // An installer older than what is in use steps nothing back.
    assert_eq!(store.seed(&f.folder.0.join("a")), Seeded::default());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2]");
  }

  #[test]
  fn a_file_changed_in_the_store_is_never_handed_out() {
    let f = Fixture::new();
    let store = f.store();
    let seeds = f.seeds("seeds", "1.0.0", b"[1]");
    store.seed(&seeds);
    let file = package::file_path(&store.package_dir(BANKS, "1.0.0"), "banks.json");
    fs::write(&file, b"[9]").unwrap();
    assert_eq!(store.read(BANKS, "banks.json").err().map(|p| p.code), Some(Code::Content));
    fs::write(&file, b"[1] and more").unwrap();
    assert_eq!(store.read(BANKS, "banks.json").err().map(|p| p.code), Some(Code::Content));
    let status = store.status(&[BANKS]);
    assert_eq!((status.usable, status.modules[0].state, status.modules[0].problem), (false, "broken", Some("content")));
    // The seed puts it right, under the same generation: the version did not change.
    assert_eq!(store.seed(&seeds), Seeded::default());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert_eq!(store.current().unwrap().n, 1);

    // A manifest rewritten to fit changed files no longer carries its signature.
    let dir = store.package_dir(BANKS, "1.0.0");
    let forged = String::from_utf8(fs::read(dir.join(package::MANIFEST_NAME)).unwrap()).unwrap().replace(&hex(&Sha256::digest(b"[1]")), &hex(&Sha256::digest(b"[9]")));
    fs::write(dir.join(package::MANIFEST_NAME), forged).unwrap();
    fs::write(&file, b"[9]").unwrap();
    assert_eq!(store.read(BANKS, "banks.json").err().map(|p| p.code), Some(Code::Signature));
    fs::remove_file(dir.join(package::SIGNATURES_NAME)).unwrap();
    assert_eq!(store.read(BANKS, "banks.json").err().map(|p| p.code), Some(Code::Signature));
  }

  #[test]
  fn a_generation_nobody_confirms_gives_way_to_the_one_before() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    assert_eq!(store.begin_start(), None);
    store.confirm().unwrap();
    let newer = f.seeds("b", "1.1.0", b"[1,2]");
    store.seed(&newer);
    for _ in 0..UNCONFIRMED_STARTS {
      assert_eq!(store.begin_start(), None);
      assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2]");
    }
    let rolled_back = store.begin_start().expect("the start after the last allowed one");
    assert_eq!((rolled_back.from, rolled_back.to), (2, 1));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    let status = store.status(&[BANKS]);
    assert_eq!((status.generation, status.confirmed, status.previous, status.rolled_back.is_some()), (Some(1), true, None, true));
    // The seed that brought the refused version does not bring it back by itself…
    assert_eq!(store.seed(&newer), Seeded::default());
    assert_eq!(store.begin_start(), None);
    // …a repair does.
    assert_eq!(changed(&store.repair(&newer)), [(BANKS, "1.1.0")]);
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2]");
    assert!(store.status(&[BANKS]).rolled_back.is_none());
  }

  #[test]
  fn a_first_generation_has_nowhere_to_go_back_to() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    for _ in 0..UNCONFIRMED_STARTS + 3 {
      assert_eq!(store.begin_start(), None);
    }
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert_eq!(store.rollback().err().map(|p| p.code), Some(Code::Missing));
  }

  #[test]
  fn the_way_back_can_be_asked_for() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    store.seed(&f.seeds("b", "1.1.0", b"[1,2]"));
    store.confirm().unwrap();
    let rolled_back = store.rollback().unwrap();
    assert_eq!((rolled_back.from, rolled_back.to), (2, 1));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert!(store.rollback().is_err(), "one step back, not two");
  }

  #[test]
  fn a_broken_module_takes_an_older_seed_over_nothing() {
    let f = Fixture::new();
    let store = f.store();
    let older = f.seeds("a", "1.0.0", b"[1]");
    store.seed(&older);
    store.confirm().unwrap();
    store.seed(&f.seeds("b", "1.1.0", b"[1,2]"));
    store.confirm().unwrap();
    fs::remove_dir_all(store.package_dir(BANKS, "1.1.0")).unwrap();
    assert_eq!(store.status(&[BANKS]).modules[0].state, "missing");
    assert_eq!(changed(&store.seed(&older)), [(BANKS, "1.0.0")]);
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
  }

  #[test]
  fn seeds_that_do_not_pass_are_reported_and_left_out() {
    let f = Fixture::new();
    let store = f.store();
    let dir = f.folder.0.join("seeds");
    fs::create_dir_all(&dir).unwrap();
    fs::write(dir.join("a-unsigned.gvm"), bank_package("3.0.0", b"[3]", None)).unwrap();
    fs::write(dir.join("b-foreign.gvm"), bank_package("4.0.0", b"[4]", Some(&key(8)))).unwrap();
    fs::write(dir.join("c-garbage.gvm"), b"not an archive").unwrap();
    fs::write(dir.join("d-good.gvm"), bank_package("1.0.0", b"[1]", Some(&f.next))).unwrap();
    fs::write(dir.join("readme.txt"), b"not a package").unwrap();
    // A kind this Core does not run yet.
    let interface = crate::package::tests::MODULE.replace("\"data\"", "\"interface\"").replace(BANKS, "girovo-interface");
    fs::write(dir.join("e-interface.gvm"), build(&interface, &[("index.html", b"x")], Some(&f.next))).unwrap();
    let future = crate::package::tests::MODULE.replace("^1.0", "^2.0").replace(BANKS, "girovo-later");
    fs::write(dir.join("f-future.gvm"), build(&future, &[("a.json", b"x")], Some(&f.next))).unwrap();

    let seeded = store.seed(&dir);
    assert_eq!(changed(&seeded), [(BANKS, "1.0.0")]);
    let codes: Vec<(&str, Code)> = seeded.problems.iter().map(|(name, problem)| (name.as_str(), problem.code)).collect();
    assert_eq!(codes, [("a-unsigned.gvm", Code::Signature), ("b-foreign.gvm", Code::Signature), ("c-garbage.gvm", Code::Archive), ("e-interface.gvm", Code::Unsupported), ("f-future.gvm", Code::Unsupported)]);
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert!(store.current().unwrap().modules.keys().eq([BANKS]));
  }

  #[test]
  fn the_higher_of_two_seeds_of_one_module_wins() {
    let f = Fixture::new();
    let store = f.store();
    f.seeds("seeds", "1.0.0", b"[1]");
    let dir = f.seeds("seeds", "1.2.0", b"[1,2]");
    assert_eq!(changed(&store.seed(&dir)), [(BANKS, "1.2.0")]);
    assert_eq!(store.current().unwrap().n, 1);
  }

  #[test]
  fn a_package_file_installs_beside_and_is_used_when_activated() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let mut package = Package::open(Cursor::new(bank_package("2.0.0", b"[2]", Some(&f.next))), &next_policy(&f.next)).unwrap();
    assert_eq!(store.install(&mut package).unwrap(), (BANKS.to_owned(), "2.0.0".to_owned()));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]", "installed, not in use");
    store.activate(&[(BANKS.to_owned(), Some("2.0.0".to_owned()))], "install").unwrap();
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[2]");
    // A version that is not installed cannot be named.
    assert_eq!(store.activate(&[(BANKS.to_owned(), Some("9.9.9".to_owned()))], "install").err().map(|p| p.code), Some(Code::Missing));
    assert_eq!(store.activate(&[("../x".to_owned(), Some("1.0.0".to_owned()))], "install").err().map(|p| p.code), Some(Code::Missing));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[2]");
  }

  #[test]
  fn tidying_keeps_what_is_in_use_and_the_way_back() {
    let f = Fixture::new();
    let store = f.store();
    for (name, version) in [("a", "1.0.0"), ("b", "1.1.0"), ("c", "1.2.0")] {
      store.seed(&f.seeds(name, version, version.as_bytes()));
      store.confirm().unwrap();
    }
    store.tidy();
    assert!(!store.package_dir(BANKS, "1.0.0").exists());
    assert!(store.package_dir(BANKS, "1.1.0").exists() && store.package_dir(BANKS, "1.2.0").exists());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"1.2.0");
    assert_eq!(store.rollback().map(|r| r.to).ok(), Some(2));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"1.1.0");
  }

  #[test]
  fn a_store_that_lost_its_pointer_starts_over_from_the_seed() {
    let f = Fixture::new();
    let store = f.store();
    let seeds = f.seeds("a", "1.0.0", b"[1]");
    store.seed(&seeds);
    fs::write(store.state_path(), b"{ not json").unwrap();
    assert!(store.current().is_none());
    assert_eq!(changed(&store.seed(&seeds)), [(BANKS, "1.0.0")]);
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    // A start that ended while a package was on its way in leaves nothing behind.
    fs::create_dir_all(f.folder.0.join("modules").join("staging").join("half")).unwrap();
    let again = f.store();
    assert_eq!(fs::read_dir(f.folder.0.join("modules").join("staging")).unwrap().count(), 0);
    assert_eq!(again.read(BANKS, "banks.json").unwrap(), b"[1]");
  }

  /// A link at `link` to the folder `to`: a junction on Windows, which needs no right, a symlink elsewhere.
  fn link_dir(to: &Path, link: &Path) -> bool {
    #[cfg(windows)]
    return std::process::Command::new("cmd").args(["/c", "mklink", "/J"]).arg(link).arg(to).output().is_ok_and(|made| made.status.success());
    #[cfg(not(windows))]
    return std::os::unix::fs::symlink(to, link).is_ok();
  }

  /// A folder outside the store with something in it that must still be there afterwards.
  fn outside(f: &Fixture, name: &str) -> PathBuf {
    let dir = f.folder.0.join(name);
    fs::create_dir_all(dir.join("documents")).unwrap();
    fs::write(dir.join("documents").join("letter.txt"), b"kept").unwrap();
    dir
  }

  #[test]
  fn a_link_in_place_of_a_store_folder_is_not_followed() {
    let f = Fixture::new();
    let root = f.folder.0.join("modules");
    let seeds = f.seeds("a", "1.0.0", b"[1]");
    f.store().seed(&seeds);
    for name in ["staging", "packages", "generations"] {
      let victim = outside(&f, &format!("outside-{name}"));
      fs::remove_dir_all(root.join(name)).unwrap();
      assert!(link_dir(&victim, &root.join(name)), "no link could be made here");
      let store = f.store();
      assert!(plain_dir(&root.join(name)), "{name} is the store's own folder again");
      store.seed(&seeds);
      store.confirm().unwrap();
      store.tidy();
      assert_eq!(fs::read(victim.join("documents").join("letter.txt")).unwrap(), b"kept", "{name}");
      assert_eq!(fs::read_dir(&victim).unwrap().count(), 1, "nothing was put there through {name}");
      assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]", "{name}");
    }
  }

  #[test]
  fn tidying_does_not_look_through_a_linked_module_folder() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let victim = outside(&f, "outside");
    assert!(link_dir(&victim, &f.folder.0.join("modules").join("packages").join("evil")), "no link could be made here");
    // A stray name is left alone as well.
    fs::create_dir_all(f.folder.0.join("modules").join("packages").join("Not A Module").join("x")).unwrap();
    store.tidy();
    assert_eq!(fs::read(victim.join("documents").join("letter.txt")).unwrap(), b"kept");
    // A package is not laid out through a module folder that is a link either.
    let other = build(&crate::package::tests::MODULE.replace(BANKS, "evil"), &[("banks.json", b"[3]")], Some(&f.next));
    let mut package = Package::open(Cursor::new(other), &next_policy(&f.next)).unwrap();
    store.install(&mut package).unwrap();
    assert_eq!(fs::read_dir(&victim).unwrap().count(), 1);
    assert!(store.verify("evil", "1.0.0").is_ok());
  }

  #[test]
  fn the_pointer_is_not_written_through_a_link() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    let victim = f.folder.0.join("victim.txt");
    fs::write(&victim, b"kept").unwrap();
    let beside = f.folder.0.join("modules").join("current.json.new");
    #[cfg(windows)]
    let linked = std::os::windows::fs::symlink_file(&victim, &beside).is_ok();
    #[cfg(not(windows))]
    let linked = std::os::unix::fs::symlink(&victim, &beside).is_ok();
    if !linked {
      // Windows gives the right to link files only to some accounts: a plain file stands in.
      fs::write(&beside, b"left by a start that ended early").unwrap();
    }
    store.confirm().unwrap();
    assert_eq!(fs::read(&victim).unwrap(), b"kept");
    assert!(store.status(&[BANKS]).confirmed);
  }

  #[test]
  fn a_module_the_way_back_took_out_stays_out_until_a_repair() {
    let f = Fixture::new();
    let store = f.store();
    let seeds = f.seeds("a", "1.0.0", b"[1]");
    store.seed(&seeds);
    store.confirm().unwrap();
    let other = crate::package::tests::MODULE.replace(BANKS, "girovo-other");
    fs::write(seeds.join("girovo-other-1.0.0.gvm"), build(&other, &[("data.json", b"{}")], Some(&f.next))).unwrap();
    assert_eq!(changed(&store.seed(&seeds)), [("girovo-other", "1.0.0")]);
    for _ in 0..UNCONFIRMED_STARTS {
      assert_eq!(store.begin_start(), None);
    }
    assert!(store.begin_start().is_some());
    // The same start's seed does not put it straight back.
    assert_eq!(store.seed(&seeds), Seeded::default());
    assert_eq!(store.read("girovo-other", "data.json").err().map(|p| p.code), Some(Code::Missing));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert_eq!(changed(&store.repair(&seeds)), [("girovo-other", "1.0.0")]);
  }

  #[test]
  fn the_way_back_is_the_last_generation_that_was_called_good() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"1.0.0"));
    store.confirm().unwrap();
    store.seed(&f.seeds("b", "1.1.0", b"1.1.0"));
    // 1.1.0 never ran well, and 1.2.0 comes on top of it.
    let newest = f.seeds("c", "1.2.0", b"1.2.0");
    store.seed(&newest);
    assert_eq!(store.status(&[BANKS]).previous, Some(1));
    store.tidy();
    for _ in 0..UNCONFIRMED_STARTS {
      assert_eq!(store.begin_start(), None);
    }
    assert_eq!(store.begin_start().map(|back| (back.from, back.to)), Some((3, 1)));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"1.0.0");
    assert_eq!(store.seed(&newest), Seeded::default());
  }

  #[test]
  fn numbers_out_of_range_in_the_store_do_no_harm() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let generations = f.folder.0.join("modules").join("generations");
    fs::write(generations.join(format!("{}.json", u64::MAX)), b"{}").unwrap();
    assert_eq!(changed(&store.seed(&f.seeds("b", "1.1.0", b"[1,2]"))), [(BANKS, "1.1.0")]);
    assert_eq!(store.status(&[BANKS]).generation, Some(2));
    let state = fs::read_to_string(store.state_path()).unwrap();
    assert!(state.contains("\"starts\": 0"));
    fs::write(store.state_path(), state.replace("\"starts\": 0", &format!("\"starts\": {}", u32::MAX))).unwrap();
    assert_eq!(store.begin_start().map(|back| back.to), Some(1));
    store.tidy();
    assert!(!generations.join(format!("{}.json", u64::MAX)).exists());
  }

  #[test]
  fn a_whole_package_is_never_changed_where_it_lies() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let mut other = Package::open(Cursor::new(bank_package("1.0.0", b"[9]", Some(&f.next))), &next_policy(&f.next)).unwrap();
    assert_eq!(store.install(&mut other).err().map(|p| p.code), Some(Code::Content));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert_eq!(fs::read_dir(f.folder.0.join("modules").join("staging")).unwrap().count(), 0);
    // A broken copy does make way.
    fs::write(package::file_path(&store.package_dir(BANKS, "1.0.0"), "banks.json"), b"[0]").unwrap();
    assert!(store.install(&mut other).is_ok());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[9]");
  }

  #[test]
  fn the_stores_own_folder_as_a_link_is_not_followed() {
    let f = Fixture::new();
    let victim = outside(&f, "outside-root");
    fs::create_dir_all(victim.join("staging").join("mine")).unwrap();
    fs::create_dir_all(victim.join("packages").join("app").join("src")).unwrap();
    assert!(link_dir(&victim, &f.folder.0.join("modules")), "no link could be made here");
    let store = f.store();
    assert!(plain_dir(&f.folder.0.join("modules")));
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    store.tidy();
    assert!(victim.join("staging").join("mine").exists() && victim.join("packages").join("app").join("src").exists());
    assert_eq!(fs::read_dir(&victim).unwrap().count(), 3, "nothing was put there");
  }

  #[test]
  fn a_link_put_in_a_folders_place_while_running_is_not_followed() {
    let f = Fixture::new();
    let root = f.folder.0.join("modules");
    let store = f.store();
    let seeds = f.seeds("a", "1.0.0", b"[1]");
    store.seed(&seeds);
    store.confirm().unwrap();
    // After the store was opened: tidying and laying out a package check again, the store's own folder too.
    let victim = outside(&f, "outside-late");
    fs::create_dir_all(victim.join("app").join("src")).unwrap();
    fs::remove_dir_all(root.join("packages")).unwrap();
    assert!(link_dir(&victim, &root.join("packages")), "no link could be made here");
    store.tidy();
    assert!(victim.join("app").join("src").exists());
    fs::remove_dir_all(root.join("staging")).unwrap();
    assert!(link_dir(&victim, &root.join("staging")), "no link could be made here");
    assert_eq!(changed(&store.seed(&f.seeds("b", "1.1.0", b"[1,2]"))), [(BANKS, "1.1.0")]);
    assert_eq!(fs::read_dir(&victim).unwrap().count(), 2, "nothing was laid out there");
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2]");
    let aside = f.folder.0.join("modules-aside");
    fs::rename(&root, &aside).unwrap();
    assert!(link_dir(&victim, &root), "no link could be made here");
    store.seed(&f.seeds("c", "1.2.0", b"[1,2,3]"));
    assert!(plain_dir(&root));
    assert_eq!(fs::read_dir(&victim).unwrap().count(), 2, "nothing was laid out there");
  }

  #[test]
  fn the_highest_number_a_generation_may_have_is_never_passed() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    fs::write(f.folder.0.join("modules").join("generations").join(format!("{}.json", MAX_GENERATION - 1)), b"{}").unwrap();
    // No generation can be numbered after it, and nothing names it: it goes and the change is made.
    assert_eq!(changed(&store.seed(&f.seeds("b", "1.1.0", b"[1,2]"))), [(BANKS, "1.1.0")]);
    store.confirm().unwrap();
    store.tidy();
    let status = store.status(&[BANKS]);
    assert_eq!((status.generation, status.usable), (Some(2), true));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2]");
    // A state that itself claims the last number cannot be built on: said, and what is in use stays.
    let mut state = store.state().unwrap();
    fs::copy(store.generation_path(2), store.generation_path(MAX_GENERATION - 1)).unwrap();
    state.generation = MAX_GENERATION - 1;
    store.write_state(&state).unwrap();
    let seeded = store.seed(&f.seeds("c", "1.2.0", b"[1,2,3]"));
    assert!(seeded.changed.is_empty() && seeded.problems.iter().any(|(_, problem)| problem.code == Code::Io), "{seeded:?}");
  }

  #[test]
  fn the_pointer_is_written_past_a_folder_and_a_read_only_file() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    fs::create_dir_all(f.folder.0.join("modules").join("current.json.new").join("x")).unwrap();
    let mut permissions = fs::metadata(store.state_path()).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(store.state_path(), permissions).unwrap();
    store.confirm().unwrap();
    assert!(store.status(&[BANKS]).confirmed);
  }

  #[test]
  fn a_repair_gets_past_a_copy_nothing_names() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    // 1.1.0 lies in the store with another content, used by nothing; then the one in use breaks.
    let mut stray = Package::open(Cursor::new(bank_package("1.1.0", b"[7]", Some(&f.next))), &next_policy(&f.next)).unwrap();
    store.install(&mut stray).unwrap();
    fs::write(package::file_path(&store.package_dir(BANKS, "1.0.0"), "banks.json"), b"[0]").unwrap();
    assert_eq!(changed(&store.repair(&f.seeds("b", "1.1.0", b"[1,2]"))), [(BANKS, "1.1.0")]);
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2]");
  }

  /// Keeps a package's folder from being moved while it lives, as a window
  /// or a program open inside it does on Windows: there by a process whose
  /// working folder it is, elsewhere by a parent folder that takes no change.
  struct Held {
    #[cfg(windows)]
    child: std::process::Child,
    #[cfg(not(windows))]
    parent: PathBuf,
  }

  impl Held {
    fn new(package: &Path) -> Held {
      #[cfg(windows)]
      {
        let child = std::process::Command::new("cmd")
          .args(["/C", "ping -n 60 127.0.0.1 >NUL"])
          .current_dir(package.join(package::FILES_DIR))
          .stdin(std::process::Stdio::null())
          .stdout(std::process::Stdio::null())
          .stderr(std::process::Stdio::null())
          .spawn()
          .unwrap();
        // Until the process stands in its folder.
        std::thread::sleep(std::time::Duration::from_millis(400));
        Held { child }
      }
      #[cfg(not(windows))]
      {
        use std::os::unix::fs::PermissionsExt;
        let parent = package.parent().unwrap().to_path_buf();
        fs::set_permissions(&parent, fs::Permissions::from_mode(0o555)).unwrap();
        Held { parent }
      }
    }
  }

  impl Drop for Held {
    fn drop(&mut self) {
      #[cfg(windows)]
      {
        let _ = self.child.kill();
        let _ = self.child.wait();
      }
      #[cfg(not(windows))]
      {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&self.parent, fs::Permissions::from_mode(0o755));
      }
    }
  }

  #[test]
  fn a_broken_copy_whose_folder_cannot_be_moved_is_mended_where_it_lies() {
    let f = Fixture::new();
    let store = f.store();
    let seeds = f.seeds("a", "1.0.0", b"[1,2,3]");
    store.seed(&seeds);
    store.confirm().unwrap();
    let dir = store.package_dir(BANKS, "1.0.0");
    let file = package::file_path(&dir, "banks.json");
    // A file gone, as deleted by hand with the folder open in a window.
    fs::remove_file(&file).unwrap();
    {
      let _held = Held::new(&dir);
      assert_eq!(store.repair(&seeds), Seeded::default());
      assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2,3]");
    }
    // A file with other content, and a manifest that was written over.
    fs::write(&file, b"[0]").unwrap();
    fs::write(dir.join(package::MANIFEST_NAME), b"{}").unwrap();
    {
      let _held = Held::new(&dir);
      assert_eq!(store.repair(&seeds), Seeded::default());
    }
    assert!(store.verify(BANKS, "1.0.0").is_ok());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2,3]");
    // Nothing of the repair is left lying in the store.
    assert_eq!(fs::read_dir(f.folder.0.join("modules").join("staging")).unwrap().count(), 0);
    assert!(!fs::read_dir(&dir).unwrap().flatten().any(|e| e.file_name().to_string_lossy().ends_with(".new")));
  }

  fn listed(channel: &str, serial: u64, version: &str, package: &[u8], core: Option<&str>) -> List {
    crate::list::parse(&crate::list::tests::list_for(channel, serial, BANKS, version, package, core)).unwrap()
  }

  const DOCS: &str = "girovo-documents";

  /// A code module: a script and a file it reads.
  fn docs_package(version: &str, signer: &SecretKey) -> Vec<u8> {
    let module = format!(
      r#"{{
        "format": "girovo-package", "formatVersion": 1, "id": "girovo-documents", "version": "{version}",
        "kind": "service", "platform": "any", "realm": "worker", "entry": {{ "script": "module.js" }},
        "name": {{ "de": "Dokumente", "en": "Documents" }},
        "publisher": {{ "id": "mt-media", "name": "MT-Media" }},
        "requires": {{ "core": "^1.0" }},
        "provides": {{ "documents.read": "1.0.0" }}
      }}"#
    );
    build(&module, &[("module.js", b"girovoModule = {}"), ("ocr/deu.traineddata", b"words")], Some(signer))
  }

  /// A list offering the code module, saying of it what a list says of a module not installed.
  fn docs_listed(serial: u64, version: &str, package: &[u8]) -> List {
    let mut list: serde_json::Value = serde_json::from_slice(&crate::list::tests::list_for("next", serial, DOCS, version, package, Some("^1.0"))).unwrap();
    list["modules"][0]["name"] = serde_json::json!({ "de": "Dokumente", "en": "Documents" });
    list["modules"][0]["provides"] = serde_json::json!({ "documents.read": "1.0.0" });
    crate::list::parse(&serde_json::to_vec(&list).unwrap()).unwrap()
  }

  #[test]
  fn a_module_not_in_use_is_available_and_added_on_request() {
    let f = Fixture::new();
    let store = f.store();
    let package = docs_package("1.0.0", &f.next);
    let list = docs_listed(1, "1.0.0", &package);
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    // Nothing is put on a first generation that never ran.
    assert_eq!(store.available(&list), []);
    assert_eq!(store.add(&list.modules[0], &package).unwrap_err().code, Code::Unsupported);
    store.confirm().unwrap();

    let available = store.available(&list);
    assert_eq!(available.iter().map(|a| (a.id.as_str(), a.version.as_str(), a.name.get("de").map(String::as_str), a.provides.get("documents.read").map(String::as_str), a.bytes)).collect::<Vec<_>>(), [(DOCS, "1.0.0", Some("Dokumente"), Some("1.0.0"), package.len() as u64)]);
    // It is no update of anything, and one for another Core is not available.
    assert_eq!(store.offers(&list), []);
    let mut other_core = list.clone();
    other_core.modules[0].core = Some("^2.0".to_owned());
    assert_eq!(store.available(&other_core), []);
    // A file that is not the one the list names is not taken.
    assert_eq!(store.add(&list.modules[0], &docs_package("1.0.1", &f.next)).unwrap_err().code, Code::Content);

    let generation = store.add(&list.modules[0], &package).unwrap();
    assert_eq!((generation.reason.as_str(), generation.modules.len()), ("add", 2));
    assert_eq!(store.read(DOCS, "module.js").unwrap(), b"girovoModule = {}");
    assert_eq!(store.read(DOCS, "ocr/deu.traineddata").unwrap(), b"words");
    let status = store.status(&[BANKS]);
    let docs = status.modules.iter().find(|m| m.id == DOCS).unwrap();
    assert_eq!((docs.state, docs.kind.as_deref(), docs.script.as_deref(), docs.provides.get("documents.read").map(String::as_str), docs.required), ("ok", Some("service"), Some("module.js"), Some("1.0.0"), false));
    assert!(status.usable && status.previous == Some(1));
    // In use now: neither available nor added a second time.
    assert_eq!(store.available(&list), []);
    assert_eq!(store.add(&list.modules[0], &package).unwrap_err().code, Code::Unsupported);
    // A newer version of it is an update like any other.
    let newer = docs_package("1.0.1", &f.next);
    let list = docs_listed(2, "1.0.1", &newer);
    assert_eq!(store.offers(&list).iter().map(|o| (o.id.as_str(), o.version.as_str())).collect::<Vec<_>>(), [(DOCS, "1.0.1")]);
    store.update(&list.modules[0], &newer).unwrap();
    assert_eq!(store.status(&[BANKS]).modules.iter().find(|m| m.id == DOCS).unwrap().version.as_deref(), Some("1.0.1"));
  }

  /// A code module with an icon that asks for data.
  fn files_package(version: &str, kinds: &str, signer: &SecretKey) -> Vec<u8> {
    let module = format!(
      r#"{{
        "format": "girovo-package", "formatVersion": 1, "id": "girovo-documents", "version": "{version}",
        "kind": "service", "platform": "any", "realm": "worker", "entry": {{ "script": "module.js" }},
        "name": {{ "de": "Dokumente" }}, "icon": "icon.svg",
        "publisher": {{ "id": "mt-media", "name": "MT-Media" }},
        "requires": {{ "core": "^1.2" }},
        "provides": {{ "documents.read": "1.0.0" }},
        "permissions": {{ "data": [{kinds}] }}
      }}"#
    );
    build(&module, &[("module.js", b"girovoModule = {}"), ("icon.svg", b"<svg xmlns=\"http://www.w3.org/2000/svg\"/>")], Some(signer))
  }

  fn files_listed(serial: u64, package: &[u8], kinds: &[&str], withdrawn: serde_json::Value) -> List {
    let mut list: serde_json::Value = serde_json::from_slice(&crate::list::tests::list_for("next", serial, DOCS, "1.0.0", package, Some("^1.2"))).unwrap();
    list["modules"][0]["provides"] = serde_json::json!({ "documents.read": "1.0.0" });
    list["modules"][0]["icon"] = "<svg xmlns=\"http://www.w3.org/2000/svg\"/>".into();
    list["modules"][0]["permissions"] = serde_json::json!({ "data": kinds });
    list["withdrawn"] = withdrawn;
    crate::list::parse(&serde_json::to_vec(&list).unwrap()).unwrap()
  }

  #[test]
  fn a_module_brings_its_icon_and_says_what_data_it_works_with() {
    let f = Fixture::new();
    let store = f.store();
    let package = files_package("1.0.0", r#""documents", "bookings""#, &f.next);
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let list = files_listed(1, &package, &["bookings", "documents"], serde_json::json!([]));
    let available = store.available(&list);
    assert_eq!((available[0].icon.as_deref(), available[0].data.clone()), (Some("<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), vec!["bookings".to_owned(), "documents".to_owned()]));
    // A list that names other data than the package asks for: what was shown is not what would be installed.
    for other in [&["documents"][..], &[][..], &["accounts", "bookings", "documents"][..]] {
      assert_eq!(store.add(&files_listed(1, &package, other, serde_json::json!([])).modules[0], &package).unwrap_err().code, Code::Content);
    }
    store.add(&list.modules[0], &package).unwrap();
    let status = store.status(&[BANKS]);
    let docs = status.modules.iter().find(|m| m.id == DOCS).unwrap();
    assert_eq!((docs.icon.as_deref(), docs.data.clone(), docs.withdrawn, docs.stopped), (Some("<svg xmlns=\"http://www.w3.org/2000/svg\"/>"), vec!["bookings".to_owned(), "documents".to_owned()], None, false));
  }

  #[test]
  fn a_version_taken_back_for_security_is_no_longer_run() {
    let f = Fixture::new();
    let store = f.store();
    let package = files_package("1.0.0", r#""documents""#, &f.next);
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let taken = |serial, security: bool, id: &str| files_listed(serial, &package, &["documents"], serde_json::json!([{ "id": id, "version": "1.0.0", "security": security }]));
    store.add(&taken(1, false, DOCS).modules[0], &package).unwrap();
    store.confirm().unwrap();
    let of = |store: &Store| {
      let status = store.status(&[BANKS]);
      let docs = status.modules.iter().find(|m| m.id == DOCS).unwrap();
      (docs.withdrawn, docs.stopped, store.stopped(DOCS, &[BANKS]))
    };
    assert_eq!(of(&store), (None, false, false));
    // Taken back as faulty: told, and still run.
    store.note_list(&taken(2, false, DOCS), 0).unwrap();
    assert_eq!(of(&store), (Some("fault"), false, false));
    // Taken back for security: stopped, also in a store opened later.
    store.note_list(&taken(3, true, DOCS), 0).unwrap();
    assert_eq!(of(&store), (Some("security"), true, true));
    assert_eq!(of(&f.store()), (Some("security"), true, true));
    // A list from before does not give it back. A later one that no longer names it does.
    assert!(store.note_list(&taken(2, false, DOCS), 0).is_err());
    store.note_list(&files_listed(4, &package, &["documents"], serde_json::json!([])), 0).unwrap();
    assert_eq!(of(&store), (None, false, false));
    // The bank directory, which Girovo does not start without, is told of and never stopped.
    store.note_list(&taken(5, true, BANKS), 0).unwrap();
    let status = store.status(&[BANKS]);
    let banks = status.modules.iter().find(|m| m.id == BANKS).unwrap();
    assert_eq!((banks.withdrawn, banks.stopped, store.stopped(BANKS, &[BANKS]), status.usable), (Some("security"), false, false, true));
  }

  #[test]
  fn a_version_the_list_takes_back_is_not_offered_and_a_list_seen_before_still_tells() {
    let f = Fixture::new();
    let store = f.store();
    let package = files_package("1.0.0", r#""documents""#, &f.next);
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let plain = files_listed(1, &package, &["documents"], serde_json::json!([]));
    assert_eq!(store.available(&plain).len(), 1);
    // The list's own version, taken back with nothing newer yet: nobody is handed it.
    let taken = files_listed(2, &package, &["documents"], serde_json::json!([{ "id": DOCS, "version": "1.0.0", "security": true }]));
    assert!(store.available(&taken).is_empty());

    // A copy that knows a list's number only (it saw it under a Core from before versions were taken back) notes what that list takes back.
    store.add(&plain.modules[0], &package).unwrap();
    store.confirm().unwrap();
    store.note_list(&plain, 0).unwrap();
    let same_number = files_listed(1, &package, &["documents"], serde_json::json!([{ "id": DOCS, "version": "1.0.0", "security": true }]));
    store.note_list(&same_number, 0).unwrap();
    assert!(store.stopped(DOCS, &[BANKS]));
    store.note_list(&same_number, 0).unwrap();
    // The list of that number without the entry, shown again, gives nothing back.
    store.note_list(&plain, 0).unwrap();
    assert!(store.stopped(DOCS, &[BANKS]));

    // The channel left behind keeps no say: a list of this channel seen before, noted again, is its word alone.
    let mut other = files_listed(1, &package, &["documents"], serde_json::json!([]));
    other.channel = "stable".to_owned();
    store.note_list(&other, 0).unwrap();
    assert!(!store.stopped(DOCS, &[BANKS]));
    store.note_list(&same_number, 0).unwrap();
    assert!(store.stopped(DOCS, &[BANKS]));
    store.note_list(&other, 0).unwrap();
    assert!(!store.stopped(DOCS, &[BANKS]));
  }

  #[test]
  fn a_list_from_before_this_build_is_not_taken() {
    let f = Fixture::new();
    let store = f.store();
    let package = bank_package("1.0.1", b"[1,2]", Some(&f.next));
    assert_eq!(store.note_list(&listed("next", 4, "1.0.1", &package, None), 5).unwrap_err().code, Code::Signature);
    store.note_list(&listed("next", 5, "1.0.1", &package, None), 5).unwrap();
  }

  #[test]
  fn a_removed_module_stays_out_until_it_is_installed_again() {
    let f = Fixture::new();
    let store = f.store();
    let package = docs_package("1.0.0", &f.next);
    let list = docs_listed(1, "1.0.0", &package);
    let seeds = f.seeds("a", "1.0.0", b"[1]");
    store.seed(&seeds);
    store.confirm().unwrap();
    store.add(&list.modules[0], &package).unwrap();
    store.confirm().unwrap();

    // Girovo does not run without the bank directory, and nothing is removed that is not there.
    assert_eq!(store.remove(BANKS, &[BANKS]).unwrap_err().code, Code::Unsupported);
    assert_eq!(store.remove("girovo-nothing", &[BANKS]).unwrap_err().code, Code::Missing);
    let generation = store.remove(DOCS, &[BANKS]).unwrap();
    assert_eq!((generation.reason.as_str(), generation.modules.contains_key(DOCS)), ("remove", false));
    assert_eq!(store.read(DOCS, "module.js").unwrap_err().code, Code::Missing);
    assert!(store.status(&[BANKS]).usable && store.status(&[BANKS]).modules.iter().all(|m| m.id != DOCS));
    assert_eq!(store.remove(DOCS, &[BANKS]).unwrap_err().code, Code::Missing);
    // The list has it to install again.
    assert_eq!(store.available(&list).len(), 1);
    // An installer that brings it does not put it back, nor does a repair.
    fs::write(seeds.join(format!("{DOCS}-1.0.0.gvm")), &package).unwrap();
    assert_eq!(store.seed(&seeds), Seeded::default());
    assert_eq!(store.repair(&seeds), Seeded::default());
    assert_eq!(store.read(DOCS, "module.js").unwrap_err().code, Code::Missing);
    // Its files stay while the way back names them, and go once nothing does.
    store.tidy();
    assert!(store.package_dir(DOCS, "1.0.0").exists());

    // Installed again, it is back, and a seed may keep it current from then on.
    store.add(&list.modules[0], &package).unwrap();
    assert_eq!(store.read(DOCS, "module.js").unwrap(), b"girovoModule = {}");
    store.confirm().unwrap();
    fs::write(seeds.join(format!("{DOCS}-1.0.1.gvm")), docs_package("1.0.1", &f.next)).unwrap();
    assert_eq!(changed(&store.seed(&seeds)), [(DOCS, "1.0.1")]);
  }

  #[test]
  fn a_removal_holds_when_core_goes_back_by_itself() {
    let f = Fixture::new();
    let store = f.store();
    let package = docs_package("1.0.0", &f.next);
    let list = docs_listed(1, "1.0.0", &package);
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    store.add(&list.modules[0], &package).unwrap();
    store.confirm().unwrap();

    // Removed from a state that ran well: the starts after it count nothing.
    store.remove(DOCS, &[BANKS]).unwrap();
    for _ in 0..UNCONFIRMED_STARTS + 2 {
      assert_eq!(store.begin_start(), None);
    }
    assert_eq!(store.read(DOCS, "module.js").unwrap_err().code, Code::Missing);
    store.add(&list.modules[0], &package).unwrap();
    store.confirm().unwrap();

    // An update that never starts, with the module removed on top of it: Core
    // goes back to the bank directory before, and the module stays out.
    let newer = bank_package("1.0.1", b"[1,2]", Some(&f.next));
    store.update(&listed("next", 2, "1.0.1", &newer, None).modules[0], &newer).unwrap();
    store.remove(DOCS, &[BANKS]).unwrap();
    for _ in 0..UNCONFIRMED_STARTS {
      assert_eq!(store.begin_start(), None);
    }
    assert!(store.begin_start().is_some());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert_eq!(store.read(DOCS, "module.js").unwrap_err().code, Code::Missing);
    let state = store.state().unwrap();
    assert!(state.confirmed && state.removed == [DOCS.to_owned()] && state.rolled_back.is_some());
    assert!(store.status(&[BANKS]).usable);
    // The way back the user asks for still brings it back.
    store.rollback().unwrap();
    assert_eq!(store.read(DOCS, "module.js").unwrap(), b"girovoModule = {}");
    store.confirm().unwrap();

    // The same with the module's copy spoilt before it was removed: Core still gets back.
    let newest = bank_package("1.0.2", b"[1,2,3]", Some(&f.next));
    store.update(&listed("next", 3, "1.0.2", &newest, None).modules[0], &newest).unwrap();
    fs::write(store.package_dir(DOCS, "1.0.0").join("files").join("module.js"), b"something else").unwrap();
    store.remove(DOCS, &[BANKS]).unwrap();
    for _ in 0..UNCONFIRMED_STARTS {
      assert_eq!(store.begin_start(), None);
    }
    assert!(store.begin_start().is_some());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert!(store.status(&[BANKS]).usable && store.status(&[BANKS]).modules.iter().all(|m| m.id != DOCS));
  }

  #[test]
  fn a_module_in_use_that_no_longer_passes_is_installed_anew() {
    let f = Fixture::new();
    let store = f.store();
    let package = docs_package("1.0.0", &f.next);
    let list = docs_listed(1, "1.0.0", &package);
    let seeds = f.seeds("a", "1.0.0", b"[1]");
    store.seed(&seeds);
    store.confirm().unwrap();
    store.add(&list.modules[0], &package).unwrap();
    store.confirm().unwrap();
    assert_eq!(store.available(&list), []);

    fs::write(store.package_dir(DOCS, "1.0.0").join("files").join("module.js"), b"something else").unwrap();
    assert!(store.read(DOCS, "module.js").is_err());
    // No installer brings it, so a repair does not help. The list does.
    store.repair(&seeds);
    assert!(store.read(DOCS, "module.js").is_err());
    assert_eq!(store.available(&list).len(), 1);
    store.add(&list.modules[0], &package).unwrap();
    assert_eq!(store.read(DOCS, "module.js").unwrap(), b"girovoModule = {}");
    assert_eq!(store.available(&list), []);
  }

  #[test]
  fn a_package_that_offers_something_else_than_its_list_says_is_not_taken() {
    let f = Fixture::new();
    let store = f.store();
    let package = docs_package("1.0.0", &f.next);
    let mut list = docs_listed(1, "1.0.0", &package);
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    list.modules[0].provides.insert("accounts.read".to_owned(), "1.0.0".to_owned());
    assert_eq!(store.add(&list.modules[0], &package).unwrap_err().code, Code::Content);
    assert!(store.read(DOCS, "module.js").is_err());
  }

  #[test]
  fn the_way_back_undoes_a_removal_and_an_addition() {
    let f = Fixture::new();
    let store = f.store();
    let package = docs_package("1.0.0", &f.next);
    let list = docs_listed(1, "1.0.0", &package);
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    // Added and never called good: the starts lead back to the state without it.
    store.add(&list.modules[0], &package).unwrap();
    for _ in 0..UNCONFIRMED_STARTS {
      assert_eq!(store.begin_start(), None);
    }
    assert!(store.begin_start().is_some());
    assert_eq!(store.read(DOCS, "module.js").unwrap_err().code, Code::Missing);
    // Asked for by name, it is taken again all the same.
    assert_eq!(store.available(&list).len(), 1);
    store.add(&list.modules[0], &package).unwrap();
    store.confirm().unwrap();
    // Removed, then the way back: it is in use again, and no longer counts as taken out.
    store.remove(DOCS, &[BANKS]).unwrap();
    store.rollback().unwrap();
    assert_eq!(store.read(DOCS, "module.js").unwrap(), b"girovoModule = {}");
    assert!(store.state().unwrap().removed.is_empty());
  }

  #[test]
  fn a_list_offers_only_what_is_newer_than_a_module_in_use() {
    let f = Fixture::new();
    let store = f.store();
    let package = bank_package("1.0.1", b"[1,2]", Some(&f.next));
    // Nothing in use yet: nothing to offer.
    assert_eq!(store.offers(&listed("next", 1, "1.0.1", &package, None)), []);
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let offers = store.offers(&listed("next", 1, "1.0.1", &package, Some("^1.0")));
    assert_eq!(offers.iter().map(|o| (o.id.as_str(), o.version.as_str(), o.current.as_str(), o.bytes)).collect::<Vec<_>>(), [(BANKS, "1.0.1", "1.0.0", package.len() as u64)]);
    // The version in use, an older one, and one for another Core.
    assert_eq!(store.offers(&listed("next", 1, "1.0.0", &package, None)), []);
    assert_eq!(store.offers(&listed("next", 1, "0.9.0", &package, None)), []);
    assert_eq!(store.offers(&listed("next", 1, "1.0.1", &package, Some("^2.0"))), []);
  }

  #[test]
  fn an_update_is_taken_into_use_with_the_way_back_kept() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    store.confirm().unwrap();
    let package = bank_package("1.0.1", b"[1,2]", Some(&f.next));
    let list = listed("next", 1, "1.0.1", &package, None);
    let generation = store.update(&list.modules[0], &package).unwrap();
    assert_eq!((generation.reason.as_str(), generation.modules.get(BANKS).map(String::as_str)), ("update", Some("1.0.1")));
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1,2]");
    let status = store.status(&[BANKS]);
    assert!(status.usable && !status.confirmed && status.previous == Some(1));
    // Taken: the list has nothing more to offer.
    assert_eq!(store.offers(&list), []);
    // Starts that are never confirmed lead back, and the version is not offered again.
    for _ in 0..UNCONFIRMED_STARTS {
      assert_eq!(store.begin_start(), None);
    }
    assert!(store.begin_start().is_some());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert_eq!(store.offers(&list), []);
    assert_eq!(store.update(&list.modules[0], &package).unwrap_err().code, Code::Unsupported);
  }

  #[test]
  fn nothing_is_put_on_a_first_generation_that_never_ran() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    let package = bank_package("1.0.1", b"[1,2]", Some(&f.next));
    let list = listed("next", 1, "1.0.1", &package, None);
    // Nothing lies behind it: an update that did not start could not be taken back.
    assert_eq!(store.offers(&list), []);
    assert_eq!(store.update(&list.modules[0], &package).unwrap_err().code, Code::Unsupported);
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    // Once it has run, the update is offered and taken, and a second one on top keeps the way back to the one that ran.
    store.confirm().unwrap();
    assert_eq!(store.offers(&list).len(), 1);
    store.update(&list.modules[0], &package).unwrap();
    let newer = bank_package("1.0.2", b"[1,2,3]", Some(&f.next));
    let list = listed("next", 2, "1.0.2", &newer, None);
    assert_eq!(store.offers(&list).len(), 1);
    store.update(&list.modules[0], &newer).unwrap();
    assert_eq!(store.status(&[BANKS]).previous, Some(1));
  }

  #[test]
  fn a_serial_memory_that_cannot_be_read_lets_no_list_in() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"[1]"));
    let package = bank_package("1.0.1", b"[1,2]", Some(&f.next));
    store.note_list(&listed("next", 5, "1.0.1", &package, None), 0).unwrap();
    // There, and not to be read: not the same as never having seen a list.
    let lists = store.lists_path();
    fs::remove_file(&lists).unwrap();
    fs::create_dir(&lists).unwrap();
    assert_eq!(store.note_list(&listed("next", 4, "1.0.1", &package, None), 0).unwrap_err().code, Code::Io);
    fs::remove_dir(&lists).unwrap();
    // Gone altogether, the memory starts anew.
    store.note_list(&listed("next", 4, "1.0.1", &package, None), 0).unwrap();
    // Holding something this Core does not read, too.
    fs::write(&lists, b"not json").unwrap();
    store.note_list(&listed("next", 3, "1.0.1", &package, None), 0).unwrap();
    assert_eq!(store.note_list(&listed("next", 2, "1.0.1", &package, None), 0).unwrap_err().code, Code::Signature);
  }

  #[test]
  fn an_update_has_to_be_the_package_its_list_names() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.1", b"[1]"));
    store.confirm().unwrap();
    let package = bank_package("1.1.0", b"[1,2]", Some(&f.next));
    let entry = listed("next", 1, "1.1.0", &package, None).modules.remove(0);
    let code = |entry: &Entry, bytes: &[u8]| store.update(entry, bytes).unwrap_err().code;
    // Another file than the list's hash names, by content or by one byte more.
    let same_size = bank_package("1.1.0", b"[1,3]", Some(&f.next));
    assert_eq!(code(&entry, &same_size), Code::Content);
    assert_eq!(code(&entry, &[package.as_slice(), b"0"].concat()), Code::Content);
    // The file the list names, with a manifest the list does not name.
    let mut other_manifest = entry.clone();
    other_manifest.manifest_sha256 = "0".repeat(64);
    assert_eq!(code(&other_manifest, &package), Code::Content);
    // A list entry that calls the package another version.
    let mut other_version = entry.clone();
    other_version.version = "1.2.0".to_owned();
    assert_eq!(code(&other_version, &package), Code::Content);
    // A package nobody this build accepts has signed, named rightly by its list.
    let unsigned = bank_package("1.1.0", b"[1,2]", None);
    assert_eq!(code(&listed("next", 1, "1.1.0", &unsigned, None).modules[0], &unsigned), Code::Signature);
    let foreign = bank_package("1.1.0", b"[1,2]", Some(&key(9)));
    assert_eq!(code(&listed("next", 1, "1.1.0", &foreign, None).modules[0], &foreign), Code::Signature);
    // Never a step back, also when a list offers it.
    let older = bank_package("1.0.0", b"[0]", Some(&f.next));
    assert_eq!(code(&listed("next", 1, "1.0.0", &older, None).modules[0], &older), Code::Unsupported);
    // None of it changed what is in use.
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"[1]");
    assert_eq!(store.status(&[BANKS]).generation, Some(1));
    assert!(store.update(&entry, &package).is_ok());
  }

  #[test]
  fn an_older_list_is_not_taken_after_a_newer_one() {
    let f = Fixture::new();
    let store = f.store();
    let package = bank_package("1.0.1", b"[1,2]", Some(&f.next));
    assert!(store.note_list(&listed("next", 4, "1.0.1", &package, None), 0).is_ok());
    assert!(store.note_list(&listed("next", 4, "1.0.1", &package, None), 0).is_ok());
    assert!(store.note_list(&listed("next", 7, "1.0.1", &package, None), 0).is_ok());
    assert_eq!(store.note_list(&listed("next", 6, "1.0.1", &package, None), 0).unwrap_err().code, Code::Signature);
    // Each channel counts for itself, and a new store on the same folder remembers.
    assert!(store.note_list(&listed("nightly", 1, "1.0.1", &package, None), 0).is_ok());
    assert_eq!(f.store().note_list(&listed("next", 5, "1.0.1", &package, None), 0).unwrap_err().code, Code::Signature);
  }

  #[test]
  fn the_way_back_refuses_what_came_between_as_well() {
    let f = Fixture::new();
    let store = f.store();
    store.seed(&f.seeds("a", "1.0.0", b"1.0.0"));
    store.confirm().unwrap();
    let between = f.seeds("b", "1.1.0", b"1.1.0");
    store.seed(&between);
    // 1.2.0 comes another way than by a seed, on top of the unconfirmed 1.1.0.
    let mut newest = Package::open(Cursor::new(bank_package("1.2.0", b"1.2.0", Some(&f.next))), &next_policy(&f.next)).unwrap();
    store.install(&mut newest).unwrap();
    store.activate(&[(BANKS.to_owned(), Some("1.2.0".to_owned()))], "install").unwrap();
    for _ in 0..UNCONFIRMED_STARTS {
      assert_eq!(store.begin_start(), None);
    }
    assert_eq!(store.begin_start().map(|back| (back.from, back.to)), Some((3, 1)));
    // The same start's seed still holds 1.1.0: it never ran well either.
    assert_eq!(store.seed(&between), Seeded::default());
    assert_eq!(store.read(BANKS, "banks.json").unwrap(), b"1.0.0");
  }
}
