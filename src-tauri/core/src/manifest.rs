//! A package's manifest: who it is, what it needs and offers, and every file
//! it brings with its size and SHA-256. Its exact bytes are what is signed
//! (sign.rs), and those same bytes are parsed here, strictly (json.rs): a key
//! Core does not know is an error unless it starts with "x-", so a field
//! added later is never silently skipped by a Core too old to honour it.

use std::collections::{BTreeMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::version::{Range, Version};
use crate::{Code, Problem, Result, json, zip};

pub const FORMAT: &str = "girovo-package";
pub const FORMAT_VERSION: u64 = 1;
pub const MAX_BYTES: usize = 256 * 1024;
/// What a package's own files may add up to: a ZIP's limit. Larger payloads are `external`.
const MAX_TOTAL_BYTES: u64 = u32::MAX as u64 - 1;
const MAX_PATH: usize = 200;
/// A module's icon is a small drawing: larger than this it is none.
pub const ICON_MAX_BYTES: u64 = 16 * 1024;

/// The kinds of the user's data a module can be let near. A module names
/// the ones it works with, Girovo shows them before it is installed, and the
/// kernel hands it nothing else (docs/modules.md, "Access").
///   documents  files the user hands over to be read: an invoice, a photo
///   bookings   the Umsätze, with their amounts, names and purposes
///   accounts   the accounts' names and numbers
///   receipts   the names of the receipts kept with Umsätze (never their contents)
///   balances   the accounts' balances, and where Girovo expects them to go
///   contracts  the regular payments Girovo found, and what the user noted on them
///   budgets    the monthly budgets, and what was spent against them
pub const DATA_KINDS: [&str; 7] = ["documents", "bookings", "accounts", "receipts", "balances", "contracts", "budgets"];

/// What a module asks to be let near.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Permissions {
  /// Names out of [`DATA_KINDS`].
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub data: Vec<String>,
}

impl Permissions {
  /// The kinds named, in one order whatever order they were written in.
  pub fn kinds(&self) -> Vec<String> {
    let mut kinds = self.data.clone();
    kinds.sort();
    kinds.dedup();
    kinds
  }
}

/// A text per language: {"de": "…", "en": "…"}.
pub type Texts = BTreeMap<String, String>;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
  /// The interface: the pages the WebView shows.
  Interface,
  /// Script that runs in a worker and offers contracts.
  Service,
  /// Another publisher's WebAssembly, in the sandbox.
  Extension,
  /// A program of its own that Core starts.
  NativeHelper,
  /// Files a module reads: the bank directory, OCR data.
  Data,
  /// A model's weights, mostly `external`.
  Model,
  /// Texts in one language.
  Language,
}

impl Kind {
  pub fn name(self) -> &'static str {
    match self {
      Kind::Interface => "interface",
      Kind::Service => "service",
      Kind::Extension => "extension",
      Kind::NativeHelper => "native-helper",
      Kind::Data => "data",
      Kind::Model => "model",
      Kind::Language => "language",
    }
  }
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Publisher {
  pub id: String,
  pub name: String,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Requires {
  /// A range over Core's own version (CORE_API).
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub core: Option<String>,
  /// Contract → the range of it this module needs.
  #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
  pub contracts: BTreeMap<String, String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct FileEntry {
  pub path: String,
  pub size: u64,
  /// Lower-case hex.
  pub sha256: String,
}

/// A payload that stays where it is hosted: the manifest pins it.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ExternalEntry {
  pub path: String,
  pub size: u64,
  pub sha256: String,
  pub urls: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Manifest {
  pub format: String,
  pub format_version: u64,
  pub id: String,
  pub version: String,
  pub kind: Kind,
  /// "any", or the one platform the package is for.
  pub platform: String,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub channel: Option<String>,
  pub name: Texts,
  #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
  pub summary: Texts,
  /// The module's own icon: an SVG among its files.
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub icon: Option<String>,
  pub publisher: Publisher,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub licence: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub created: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub source: Option<Value>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub realm: Option<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub entry: Option<Value>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub activation: Option<Value>,
  #[serde(default)]
  pub requires: Requires,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub optional: Option<Value>,
  /// Contract → the version of it this module offers.
  #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
  pub provides: BTreeMap<String, String>,
  #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
  pub conflicts: BTreeMap<String, String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub permissions: Option<Permissions>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub data: Option<Value>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub routes: Vec<String>,
  #[serde(default, skip_serializing_if = "Option::is_none")]
  pub health: Option<Value>,
  pub files: Vec<FileEntry>,
  #[serde(default, skip_serializing_if = "Vec::is_empty")]
  pub external: Vec<ExternalEntry>,
}

pub const PLATFORMS: [&str; 4] = ["any", "windows-x64", "linux-x64", "android"];

/// The realm a service module's script runs in: a worker of its own, with no bridge to the shell.
pub const REALM_WORKER: &str = "worker";
/// The contracts Girovo itself offers a module: their names begin with this.
/// A module names the ones it asks through under `requires.contracts`
/// (docs/modules.md, "Pages").
pub const HOST_CONTRACTS: &str = "girovo.";

/// What a service module runs: one script among its own files.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ServiceEntry {
  script: String,
}

/// The platform this build runs on, by a manifest's names.
pub fn this_platform() -> &'static str {
  if cfg!(target_os = "windows") {
    "windows-x64"
  } else if cfg!(target_os = "android") {
    "android"
  } else {
    "linux-x64"
  }
}

fn bad(detail: impl Into<String>) -> Problem {
  Problem::new(Code::Manifest, detail)
}

/// A module's name: lower-case words joined by hyphens, "girovo-bankdata-de".
/// It is a folder's name in the store, so never one Windows keeps for itself.
pub fn valid_id(id: &str) -> bool {
  id.len() <= 64 && !id.is_empty() && !RESERVED.contains(&id) && id.split('-').all(|word| !word.is_empty() && word.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())) && id.as_bytes()[0].is_ascii_lowercase()
}

/// A contract's name: lower-case words joined by dots, "bankdata.directory".
fn valid_contract(name: &str) -> bool {
  name.len() <= 64 && name.split('.').all(|word| !word.is_empty() && word.as_bytes()[0].is_ascii_lowercase() && word.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
}

/// What Windows keeps for itself, whatever follows the dot.
const RESERVED: [&str; 22] = [
  "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
];

/// A file's path inside a package: plain names joined by "/", safe to create
/// on Windows and Linux alike. Nothing that climbs, hides or ends in a dot.
pub fn valid_path(path: &str) -> bool {
  !path.is_empty()
    && path.len() <= MAX_PATH
    && path.split('/').all(|part| {
      let stem = part.split('.').next().unwrap_or("").to_ascii_lowercase();
      !part.is_empty()
        && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
        && !part.starts_with('.')
        && !part.ends_with('.')
        && !RESERVED.contains(&stem.as_str())
    })
}

fn valid_sha256(text: &str) -> bool {
  text.len() == 64 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn texts(texts: &Texts, what: &str, required: bool) -> Result<()> {
  if required && texts.is_empty() {
    return Err(bad(format!("no {what}")));
  }
  for (lang, text) in texts {
    let lang_ok = (2..=8).contains(&lang.len()) && lang.bytes().all(|b| b.is_ascii_lowercase() || b == b'-');
    if !lang_ok || text.trim().is_empty() || text.len() > 200 || text.chars().any(char::is_control) {
      return Err(bad(format!("the {what} in \"{lang}\"")));
    }
  }
  Ok(())
}

impl Manifest {
  /// The manifest `bytes` are, or why they are none Core reads.
  pub fn parse(bytes: &[u8]) -> Result<Manifest> {
    let mut object = json::parse(bytes, MAX_BYTES, Code::Manifest)?;
    // A publisher's own notes: kept in the signed bytes, not read by Core.
    object.retain(|key, _| !key.starts_with("x-"));
    let manifest: Manifest = serde_json::from_value(Value::Object(object)).map_err(|e| bad(e.to_string()))?;
    manifest.check()?;
    Ok(manifest)
  }

  fn check(&self) -> Result<()> {
    if self.format != FORMAT || self.format_version != FORMAT_VERSION {
      return Err(bad(format!("format \"{}\" version {}, not one this Core reads", self.format, self.format_version)));
    }
    if !valid_id(&self.id) {
      return Err(bad(format!("\"{}\" is no module name", self.id)));
    }
    if Version::parse(&self.version).is_none() {
      return Err(bad(format!("\"{}\" is no version", self.version)));
    }
    if !PLATFORMS.contains(&self.platform.as_str()) {
      return Err(bad(format!("the platform \"{}\"", self.platform)));
    }
    texts(&self.name, "name", true)?;
    texts(&self.summary, "summary", false)?;
    if !valid_id(&self.publisher.id) || self.publisher.name.trim().is_empty() || self.publisher.name.len() > 100 {
      return Err(bad("the publisher"));
    }
    if let Some(range) = &self.requires.core {
      Range::parse(range).ok_or_else(|| bad(format!("\"{range}\" is no range of Core versions")))?;
    }
    for (contract, range) in self.requires.contracts.iter().chain(&self.conflicts) {
      if !valid_contract(contract) || Range::parse(range).is_none() {
        return Err(bad(format!("the contract \"{contract}\" in range \"{range}\"")));
      }
    }
    for (contract, version) in &self.provides {
      if !valid_contract(contract) || Version::parse(version).is_none() {
        return Err(bad(format!("the contract \"{contract}\" at \"{version}\"")));
      }
    }

    if let Some(permissions) = &self.permissions {
      for kind in &permissions.data {
        if !DATA_KINDS.contains(&kind.as_str()) {
          return Err(bad(format!("\"{kind}\" is no kind of data this Core knows")));
        }
      }
      if permissions.kinds().len() != permissions.data.len() {
        return Err(bad("a kind of data named twice"));
      }
    }
    if let Some(icon) = &self.icon {
      let file = self.file(icon).ok_or_else(|| bad(format!("the icon \"{icon}\" is not among the module's files")))?;
      if !icon.ends_with(".svg") || file.size == 0 || file.size > ICON_MAX_BYTES {
        return Err(bad("the icon is an SVG of at most 16 KB"));
      }
    }

    if self.kind == Kind::Service {
      // A code module says what it runs, where, and what that offers: Core starts nothing it would have to guess at.
      if self.realm.as_deref() != Some(REALM_WORKER) {
        return Err(bad("a service module names its realm, \"worker\""));
      }
      let script = self.script().ok_or_else(|| bad("a service module names the script it runs"))?;
      if self.file(&script).is_none() {
        return Err(bad(format!("the script \"{script}\" is not among the module's files")));
      }
      if self.provides.is_empty() {
        return Err(bad("a service module offers at least one contract"));
      }
    }

    if self.files.len() + self.external.len() > zip::MAX_ENTRIES - 2 {
      return Err(bad("too many files"));
    }
    if self.files.is_empty() && self.external.is_empty() {
      return Err(bad("no files"));
    }
    // One name once, whatever the letters' case: Windows cannot keep two apart.
    // And no file where another's folder would be.
    let mut seen = HashSet::new();
    let mut folders = HashSet::new();
    let mut total = 0u64;
    let all = self.files.iter().map(|f| (&f.path, f.size, &f.sha256)).chain(self.external.iter().map(|f| (&f.path, f.size, &f.sha256)));
    for (path, size, sha256) in all {
      if !valid_path(path) || !valid_sha256(sha256) {
        return Err(bad(format!("the file \"{path}\"")));
      }
      let lower = path.to_ascii_lowercase();
      if !seen.insert(lower.clone()) {
        return Err(bad(format!("the file \"{path}\" twice")));
      }
      let mut at = 0;
      while let Some(slash) = lower[at..].find('/') {
        folders.insert(lower[..at + slash].to_owned());
        at += slash + 1;
      }
      total = total.saturating_add(size);
    }
    if seen.iter().any(|path| folders.contains(path)) {
      return Err(bad("a file where another file's folder is"));
    }
    let own: u64 = self.files.iter().map(|f| f.size).fold(0, u64::saturating_add);
    if own > MAX_TOTAL_BYTES || total == u64::MAX {
      return Err(bad("the files are larger than a package can be"));
    }
    for external in &self.external {
      let urls_ok = !external.urls.is_empty() && external.urls.len() <= 8 && external.urls.iter().all(|u| u.starts_with("https://") && u.len() <= 500 && !u.chars().any(|c| c.is_control() || c == ' '));
      if !urls_ok {
        return Err(bad(format!("where \"{}\" comes from", external.path)));
      }
    }
    Ok(())
  }

  pub fn parsed_version(&self) -> Version {
    // check() has seen that it parses.
    Version::parse(&self.version).unwrap_or_else(|| Version::new(0, 0, 0))
  }

  /// The kinds of data the module asks to be let near, sorted.
  pub fn data(&self) -> Vec<String> {
    self.permissions.as_ref().map(Permissions::kinds).unwrap_or_default()
  }

  pub fn file(&self, path: &str) -> Option<&FileEntry> {
    self.files.iter().find(|f| f.path == path)
  }

  /// The script a service module runs, a path among its files; None for every other kind.
  pub fn script(&self) -> Option<String> {
    if self.kind != Kind::Service {
      return None;
    }
    serde_json::from_value::<ServiceEntry>(self.entry.clone()?).ok().map(|entry| entry.script)
  }

  /// What a module asks of Girovo itself: the contracts under `requires.contracts` that are Girovo's own.
  pub fn uses(&self) -> BTreeMap<String, String> {
    self.requires.contracts.iter().filter(|(contract, _)| contract.starts_with(HOST_CONTRACTS)).map(|(c, r)| (c.clone(), r.clone())).collect()
  }

  /// The name in `lang`, else in English, else in whatever language there is.
  pub fn name_in(&self, lang: &str) -> &str {
    self.name.get(lang).or_else(|| self.name.get("en")).or_else(|| self.name.values().next()).map(String::as_str).unwrap_or(&self.id)
  }
}

#[cfg(test)]
pub(crate) mod tests {
  use serde_json::json;

  use super::*;

  pub fn sample() -> Value {
    json!({
      "format": "girovo-package",
      "formatVersion": 1,
      "id": "girovo-bankdata-de",
      "version": "1.0.0",
      "kind": "data",
      "platform": "any",
      "name": { "de": "Bankenverzeichnis Deutschland", "en": "German bank directory" },
      "publisher": { "id": "mt-media", "name": "MT-Media" },
      "requires": { "core": "^1.0" },
      "provides": { "bankdata.directory": "1.0.0" },
      "files": [
        { "path": "banks.json", "size": 3, "sha256": "ab".repeat(32) }
      ]
    })
  }

  fn parse(value: &Value) -> Result<Manifest> {
    Manifest::parse(serde_json::to_string(value).unwrap().as_bytes())
  }

  fn with(change: impl FnOnce(&mut Value)) -> Result<Manifest> {
    let mut value = sample();
    change(&mut value);
    parse(&value)
  }

  #[test]
  fn an_icon_is_a_small_svg_the_module_brings() {
    let icon = |path: &str, size: u64| json!({ "path": path, "size": size, "sha256": "cd".repeat(32) });
    let with_icon = |named: &str, file: Value| {
      with(|m| {
        m["icon"] = named.into();
        m["files"].as_array_mut().unwrap().push(file);
      })
    };
    assert_eq!(with_icon("icon.svg", icon("icon.svg", 900)).unwrap().icon.as_deref(), Some("icon.svg"));
    assert!(with_icon("icon.svg", icon("other.svg", 900)).is_err());
    assert!(with_icon("icon.png", icon("icon.png", 900)).is_err());
    assert!(with_icon("icon.svg", icon("icon.svg", ICON_MAX_BYTES + 1)).is_err());
    assert!(with_icon("icon.svg", icon("icon.svg", 0)).is_err());
  }

  #[test]
  fn a_module_names_the_data_it_works_with_out_of_the_kinds_core_knows() {
    let asks = |kinds: Value| with(|m| m["permissions"] = json!({ "data": kinds }));
    assert_eq!(asks(json!(["bookings", "accounts"])).unwrap().data(), ["accounts", "bookings"]);
    assert_eq!(parse(&sample()).unwrap().data(), Vec::<String>::new());
    assert!(asks(json!(["passwords"])).is_err());
    assert!(asks(json!(["bookings", "bookings"])).is_err());
    assert!(with(|m| m["permissions"] = json!({ "network": ["example.org"] })).is_err());
  }

  #[test]
  fn reads_the_sample() {
    let manifest = parse(&sample()).unwrap();
    assert_eq!((manifest.id.as_str(), manifest.kind, manifest.parsed_version()), ("girovo-bankdata-de", Kind::Data, Version::new(1, 0, 0)));
    assert_eq!(manifest.name_in("de"), "Bankenverzeichnis Deutschland");
    assert_eq!(manifest.name_in("fr"), "German bank directory");
    assert!(manifest.file("banks.json").is_some() && manifest.file("Banks.json").is_none());
  }

  #[test]
  fn refuses_fields_it_does_not_know_but_keeps_notes() {
    assert!(with(|v| v["surprise"] = json!(1)).is_err());
    assert!(with(|v| v["x-note"] = json!({"anything": ["at", "all"]})).is_ok());
    assert!(with(|v| v["publisher"]["extra"] = json!(1)).is_err());
    assert!(with(|v| v["files"][0]["mode"] = json!(1)).is_err());
  }

  #[test]
  fn refuses_what_it_cannot_identify() {
    assert!(with(|v| v["format"] = json!("girovo-update")).is_err());
    assert!(with(|v| v["formatVersion"] = json!(2)).is_err());
    assert!(with(|v| v["kind"] = json!("plugin")).is_err());
    // A module's name is a folder's name: none of Windows' own.
    assert!(valid_id("girovo-bankdata-de") && valid_id("con-fig") && !valid_id("nul") && !valid_id("com1") && !valid_id("Girovo") && !valid_id("a--b"));
    assert!(with(|v| v["platform"] = json!("macos")).is_err());
    assert!(with(|v| v["version"] = json!("1.0")).is_err());
    assert!(with(|v| v["name"] = json!({})).is_err());
    assert!(with(|v| v["name"]["de"] = json!("  ")).is_err());
    assert!(with(|v| v["requires"]["core"] = json!("newest")).is_err());
    assert!(with(|v| v["provides"] = json!({"Bank.Dir": "1.0.0"})).is_err());
    assert!(with(|v| v["provides"] = json!({"bankdata.directory": "1"})).is_err());
    for id in ["", "Girovo", "girovo_fints", "girovo--fints", "-girovo", "girovo-", "1girovo", "girovo/fints", "../girovo"] {
      assert!(with(|v| v["id"] = json!(id)).is_err(), "{id}");
    }
  }

  #[test]
  fn a_service_module_says_what_it_runs_and_offers() {
    let service = |change: &dyn Fn(&mut Value)| {
      with(|v| {
        v["id"] = json!("girovo-documents");
        v["kind"] = json!("service");
        v["realm"] = json!("worker");
        v["entry"] = json!({ "script": "module.js" });
        v["provides"] = json!({ "documents.read": "1.0.0" });
        v["files"][0]["path"] = json!("module.js");
        change(v);
      })
    };
    let manifest = service(&|_| {}).unwrap();
    assert_eq!((manifest.kind, manifest.script().as_deref()), (Kind::Service, Some("module.js")));
    assert!(service(&|v| v["realm"] = json!("page")).is_err());
    let page = service(&|v| {
      v["requires"] = json!({ "core": "^1.3", "contracts": { "girovo.bookings": "^1.0", "documents.read": "^1.0" } });
    })
    .unwrap();
    assert_eq!(page.uses().into_iter().collect::<Vec<_>>(), [("girovo.bookings".to_owned(), "^1.0".to_owned())]);
    assert!(service(&|v| {
      v.as_object_mut().unwrap().remove("realm");
    })
    .is_err());
    assert!(service(&|v| v["entry"] = json!({ "script": "other.js" })).is_err(), "a script that is not among the files");
    assert!(service(&|v| v["entry"] = json!({ "script": "module.js", "args": [] })).is_err());
    assert!(service(&|v| v["entry"] = json!("module.js")).is_err());
    assert!(service(&|v| {
      v.as_object_mut().unwrap().remove("provides");
    })
    .is_err());
    // A data package runs nothing, whatever it says there.
    assert_eq!(parse(&sample()).unwrap().script(), None);
  }

  #[test]
  fn refuses_paths_that_leave_or_collide() {
    for path in [
      "", "/banks.json", "../banks.json", "a/../b", "a//b", "a/", "./a", ".hidden", "a/.git/config", "a.", "a b", "a\\b", "c:/a", "CON", "con.txt", "a/NUL.json", "a/lpt1", "ä.json", "a:b",
    ] {
      assert!(!valid_path(path), "{path}");
      assert!(with(|v| v["files"][0]["path"] = json!(path)).is_err(), "{path}");
    }
    for path in ["banks.json", "dist/fints.js", "texts/de.json", "a-b_c.d.e", "LICENCE.txt", "console.txt"] {
      assert!(valid_path(path), "{path}");
    }
    let second = |path: &str| json!({ "path": path, "size": 1, "sha256": "cd".repeat(32) });
    assert!(with(|v| v["files"].as_array_mut().unwrap().push(second("Banks.JSON"))).is_err(), "the same name in another case");
    assert!(with(|v| v["files"].as_array_mut().unwrap().push(second("banks.json/part"))).is_err(), "a file as a folder");
    assert!(with(|v| v["files"].as_array_mut().unwrap().push(second("other.json"))).is_ok());
  }

  #[test]
  fn refuses_hashes_and_sources_that_are_not_plain() {
    assert!(with(|v| v["files"][0]["sha256"] = json!("AB".repeat(32))).is_err());
    assert!(with(|v| v["files"][0]["sha256"] = json!("ab".repeat(31))).is_err());
    assert!(with(|v| v["files"][0]["size"] = json!(-1)).is_err());
    assert!(with(|v| v["files"] = json!([])).is_err());
    let external = |url: &str| json!([{ "path": "model.gguf", "size": 3_597_000_000u64, "sha256": "ef".repeat(32), "urls": [url] }]);
    assert!(with(|v| v["external"] = external("https://example.org/model.gguf")).is_ok());
    assert!(with(|v| v["external"] = external("http://example.org/model.gguf")).is_err());
    assert!(with(|v| v["external"] = external("file:///c:/model.gguf")).is_err());
    assert!(with(|v| v["external"] = json!([{ "path": "banks.json", "size": 1, "sha256": "ef".repeat(32), "urls": ["https://example.org/a"] }])).is_err(), "a file and a payload under one name");
  }
}
