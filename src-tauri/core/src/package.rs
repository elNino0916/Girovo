//! A `.gvm` package, read and made.
//!
//!   girovo-bankdata-de-1.0.0.gvm        a ZIP of the strict form (zip.rs)
//!   ├── manifest.json                   the signed bytes
//!   ├── signatures.json                 who signed them (sign.rs)
//!   └── files/…                         exactly the files the manifest lists
//!
//! Reading goes in an order that never trusts a byte early: the archive's
//! form, then the manifest and its signature, then that the entries are the
//! manifest's files and nothing else, and each file's bytes against the
//! manifest's size and SHA-256 as they are unpacked.

use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Seek, Write};
use std::path::{Path, PathBuf};

use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::manifest::{self, Manifest};
use crate::sign::{self, Signer, TrustedKey};
use crate::{Code, Problem, Result, hex, json, zip};

pub const EXTENSION: &str = "gvm";
pub const MANIFEST_NAME: &str = "manifest.json";
pub const SIGNATURES_NAME: &str = "signatures.json";
pub const FILES_DIR: &str = "files";

/// Which packages a build takes.
#[derive(Clone, Debug, Default)]
pub struct Policy {
  /// The public keys built into the app.
  pub keys: Vec<TrustedKey>,
  /// The roles among them this build accepts: a release build only "stable",
  /// a Next build "stable" and "next".
  pub accept: Vec<String>,
  /// Whether a package without signatures is taken: only in a build that
  /// carries unsigned packages itself (a build from source).
  pub unsigned: bool,
  /// Manifests taken without a signature all the same, by SHA-256 in hex:
  /// the very packages a build made without a key brought itself.
  pub pinned: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Trust {
  Signed(Signer),
  /// No signature, in a build that takes such packages.
  Unsigned,
}

/// Whether `policy` takes a manifest with these signatures. Signatures that
/// are there and wrong are refused even where none would have been fine.
pub fn trust(manifest: &[u8], signatures: Option<&[u8]>, policy: &Policy) -> Result<Trust> {
  match signatures {
    Some(signatures) => sign::verify(manifest, signatures, &policy.keys, &policy.accept).map(Trust::Signed),
    None if policy.unsigned || policy.pinned.contains(&hex(&Sha256::digest(manifest))) => Ok(Trust::Unsigned),
    None => Err(Problem::new(Code::Signature, "the package is not signed")),
  }
}

fn content(detail: impl Into<String>) -> Problem {
  Problem::new(Code::Content, detail)
}

fn entry_name(path: &str) -> String {
  format!("{FILES_DIR}/{path}")
}

/// An opened package: its manifest read and its signature checked. Its files are checked as they are taken out.
pub struct Package<F> {
  pub manifest: Manifest,
  pub manifest_bytes: Vec<u8>,
  pub signatures_bytes: Option<Vec<u8>>,
  pub trust: Trust,
  file: F,
  entries: HashMap<String, zip::Entry>,
}

impl<F: Read + Seek> Package<F> {
  pub fn open(mut file: F, policy: &Policy) -> Result<Package<F>> {
    let listed = zip::entries(&mut file)?;
    let mut entries: HashMap<String, zip::Entry> = listed.into_iter().map(|e| (e.name.clone(), e)).collect();

    let manifest_entry = entries.remove(MANIFEST_NAME).ok_or_else(|| Problem::new(Code::Archive, "no manifest.json"))?;
    let manifest_bytes = zip::read(&mut file, &manifest_entry, manifest::MAX_BYTES)?;
    let signatures_bytes = match entries.remove(SIGNATURES_NAME) {
      Some(entry) => Some(zip::read(&mut file, &entry, sign::MAX_BYTES)?),
      None => None,
    };
    // The signature before the manifest is believed in anything.
    let trust = trust(&manifest_bytes, signatures_bytes.as_deref(), policy)?;
    let manifest = Manifest::parse(&manifest_bytes)?;

    // The entries are the manifest's files, each once, and nothing else.
    for listed in &manifest.files {
      let entry = entries.get(&entry_name(&listed.path)).ok_or_else(|| content(format!("\"{}\" is not in the package", listed.path)))?;
      if u64::from(entry.size) != listed.size {
        return Err(content(format!("\"{}\" has another size than the manifest gives", listed.path)));
      }
    }
    if entries.len() != manifest.files.len() {
      return Err(Problem::new(Code::Archive, "the package holds a file its manifest does not list"));
    }
    Ok(Package { manifest, manifest_bytes, signatures_bytes, trust, file, entries })
  }

  /// One file's bytes into `out`, refused unless they are the manifest's.
  fn copy_file(&mut self, path: &str, out: &mut impl Write) -> Result<()> {
    let listed = self.manifest.file(path).ok_or_else(|| content(format!("\"{path}\" is not one of the package's files")))?;
    let entry = &self.entries[&entry_name(path)];
    let copied = zip::copy(&mut self.file, entry, out)?;
    if copied.size != listed.size || hex(&copied.sha256) != listed.sha256 {
      return Err(content(format!("\"{path}\" is not the file the manifest names")));
    }
    Ok(())
  }

  /// Every file read through and checked, none written: what `gvm verify` does.
  pub fn check_files(&mut self) -> Result<()> {
    let paths: Vec<String> = self.manifest.files.iter().map(|f| f.path.clone()).collect();
    for path in paths {
      self.copy_file(&path, &mut io::sink())?;
    }
    Ok(())
  }

  /// The package laid out in `dir`, which must be new: manifest.json,
  /// signatures.json and files/…, each file checked on its way and on the
  /// disk before this returns. On a refusal the caller removes `dir`.
  pub fn extract(&mut self, dir: &Path) -> Result<()> {
    fs::create_dir_all(dir.join(FILES_DIR))?;
    write_synced(&dir.join(MANIFEST_NAME), &self.manifest_bytes)?;
    if let Some(signatures) = &self.signatures_bytes {
      write_synced(&dir.join(SIGNATURES_NAME), signatures)?;
    }
    let paths: Vec<String> = self.manifest.files.iter().map(|f| f.path.clone()).collect();
    for path in paths {
      let target = file_path(dir, &path);
      if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
      }
      let mut out = File::create_new(&target)?;
      self.copy_file(&path, &mut out)?;
      out.sync_all()?;
    }
    Ok(())
  }
}

/// The manifest a package carries, as it stands: the archive's form is checked, nothing else. For looking, never for using.
pub fn peek<F: Read + Seek>(mut file: F) -> Result<Vec<u8>> {
  let entry = zip::entries(&mut file)?.into_iter().find(|e| e.name == MANIFEST_NAME).ok_or_else(|| Problem::new(Code::Archive, "no manifest.json"))?;
  zip::read(&mut file, &entry, manifest::MAX_BYTES)
}

pub fn open(path: &Path, policy: &Policy) -> Result<Package<File>> {
  Package::open(File::open(path)?, policy)
}

/// Where a package's file lies once it is laid out in `dir`. `path` has passed manifest::valid_path.
pub fn file_path(dir: &Path, path: &str) -> PathBuf {
  let mut target = dir.join(FILES_DIR);
  target.extend(path.split('/'));
  target
}

pub fn write_synced(path: &Path, bytes: &[u8]) -> io::Result<()> {
  let mut file = File::create(path)?;
  file.write_all(bytes)?;
  file.sync_all()
}

// ---- making -----------------------------------------------------------------------

fn sha256_of(path: &Path) -> io::Result<(u64, String)> {
  let mut file = File::open(path)?;
  let mut sha = Sha256::new();
  let size = io::copy(&mut file, &mut sha)?;
  Ok((size, hex(&sha.finalize())))
}

/// Every regular file under `dir`, as paths with "/" from it, sorted.
fn walk(dir: &Path) -> Result<Vec<String>> {
  fn visit(dir: &Path, prefix: &str, found: &mut Vec<String>) -> Result<()> {
    for entry in fs::read_dir(dir)? {
      let entry = entry?;
      let name = entry.file_name().into_string().map_err(|_| Problem::new(Code::Manifest, "a file name that is not plain text"))?;
      let path = if prefix.is_empty() { name } else { format!("{prefix}/{name}") };
      let kind = fs::symlink_metadata(entry.path())?.file_type();
      if kind.is_dir() {
        visit(&entry.path(), &path, found)?;
      } else if kind.is_file() {
        found.push(path);
      } else {
        return Err(Problem::new(Code::Manifest, format!("\"{path}\" is a link, not a file")));
      }
    }
    Ok(())
  }
  let mut found = Vec::new();
  visit(dir, "", &mut found)?;
  found.sort();
  Ok(found)
}

/// The manifest for the files in `files_dir`: `module` (a module.json: the
/// manifest without its `files`) with every file's size and SHA-256 added.
/// The same input gives the same bytes, so one version is one manifest.
pub fn build_manifest(module: &[u8], files_dir: &Path) -> Result<Vec<u8>> {
  let mut object = json::parse(module, manifest::MAX_BYTES, Code::Manifest)?;
  if object.contains_key("files") {
    return Err(Problem::new(Code::Manifest, "module.json lists no files itself: they are read from the folder"));
  }
  let mut files = Vec::new();
  for path in walk(files_dir)? {
    let (size, sha256) = sha256_of(&file_path_in(files_dir, &path))?;
    files.push(json!({ "path": path, "size": size, "sha256": sha256 }));
  }
  object.insert("files".to_owned(), Value::Array(files));
  let mut text = serde_json::to_string_pretty(&Value::Object(object)).map_err(|e| Problem::new(Code::Manifest, e.to_string()))?;
  text.push('\n');
  Manifest::parse(text.as_bytes())?;
  Ok(text.into_bytes())
}

fn file_path_in(dir: &Path, path: &str) -> PathBuf {
  let mut target = dir.to_path_buf();
  target.extend(path.split('/'));
  target
}

/// A package of `manifest` and the files it lists, read from `files_dir` and
/// checked against it on the way in: a package that would not open is never written.
pub fn pack(manifest: &[u8], signatures: Option<&[u8]>, files_dir: &Path, out: impl Write) -> Result<()> {
  let parsed = Manifest::parse(manifest)?;
  let mut writer = zip::Writer::new(out);
  writer.add(MANIFEST_NAME, manifest)?;
  if let Some(signatures) = signatures {
    writer.add(SIGNATURES_NAME, signatures)?;
  }
  for listed in &parsed.files {
    let bytes = fs::read(file_path_in(files_dir, &listed.path))?;
    if bytes.len() as u64 != listed.size || hex(&Sha256::digest(&bytes)) != listed.sha256 {
      return Err(content(format!("\"{}\" in the folder is not the file the manifest names", listed.path)));
    }
    writer.add(&entry_name(&listed.path), &bytes)?;
  }
  writer.finish()?;
  Ok(())
}

#[cfg(test)]
pub(crate) mod tests {
  use std::io::Cursor;

  use super::*;
  use crate::sign::SecretKey;
  use crate::sign::tests::{key, trusted};
  use crate::testing::Folder;

  pub const MODULE: &str = r#"{
    "format": "girovo-package",
    "formatVersion": 1,
    "id": "girovo-bankdata-de",
    "version": "1.0.0",
    "kind": "data",
    "platform": "any",
    "name": { "de": "Bankenverzeichnis Deutschland", "en": "German bank directory" },
    "publisher": { "id": "mt-media", "name": "MT-Media" },
    "requires": { "core": "^1.0" },
    "provides": { "bankdata.directory": "1.0.0" }
  }"#;

  /// A package of `files`, as `module` describes it, signed by `signer` if there is one.
  pub fn build(module: &str, files: &[(&str, &[u8])], signer: Option<&SecretKey>) -> Vec<u8> {
    let folder = Folder::new("pack");
    for (path, bytes) in files {
      let target = file_path_in(&folder.0, path);
      fs::create_dir_all(target.parent().unwrap()).unwrap();
      fs::write(target, bytes).unwrap();
    }
    let manifest = build_manifest(module.as_bytes(), &folder.0).unwrap();
    let signatures = signer.map(|key| key.sign(&manifest));
    let mut out = Vec::new();
    pack(&manifest, signatures.as_deref(), &folder.0, &mut out).unwrap();
    out
  }

  pub fn bank_package(version: &str, banks: &[u8], signer: Option<&SecretKey>) -> Vec<u8> {
    build(&MODULE.replace("1.0.0\",\n    \"kind", &format!("{version}\",\n    \"kind")), &[("banks.json", banks), ("notes/LICENCE.txt", b"as the source gives it")], signer)
  }

  pub fn next_policy(next: &SecretKey) -> Policy {
    Policy { keys: vec![trusted("next", next)], accept: vec!["next".to_owned()], unsigned: false, pinned: Vec::new() }
  }

  #[test]
  fn opens_what_it_packs() {
    let next = key(1);
    let bytes = bank_package("1.2.0", b"[1,2,3]", Some(&next));
    let mut package = Package::open(Cursor::new(bytes), &next_policy(&next)).unwrap();
    assert_eq!((package.manifest.id.as_str(), package.manifest.version.as_str()), ("girovo-bankdata-de", "1.2.0"));
    assert!(matches!(&package.trust, Trust::Signed(signer) if signer.role == "next"));
    package.check_files().unwrap();

    let folder = Folder::new("extract");
    let dir = folder.0.join("package");
    package.extract(&dir).unwrap();
    assert_eq!(fs::read(file_path(&dir, "banks.json")).unwrap(), b"[1,2,3]");
    assert_eq!(fs::read(file_path(&dir, "notes/LICENCE.txt")).unwrap(), b"as the source gives it");
    assert_eq!(fs::read(dir.join(MANIFEST_NAME)).unwrap(), package.manifest_bytes);
    assert!(dir.join(SIGNATURES_NAME).exists());
  }

  #[test]
  fn the_same_files_give_the_same_package() {
    let next = key(1);
    assert_eq!(bank_package("1.0.0", b"[]", Some(&next)), bank_package("1.0.0", b"[]", Some(&next)));
  }

  #[test]
  fn an_unsigned_package_needs_a_build_that_takes_it() {
    let next = key(1);
    let bytes = bank_package("1.0.0", b"[]", None);
    assert_eq!(Package::open(Cursor::new(bytes.clone()), &next_policy(&next)).err().map(|p| p.code), Some(Code::Signature));
    let source_build = Policy { unsigned: true, ..next_policy(&next) };
    assert!(matches!(Package::open(Cursor::new(bytes), &source_build).map(|p| p.trust), Ok(Trust::Unsigned)));
    // Signed by a key the build does not hold: refused even where unsigned would pass.
    let foreign = bank_package("1.0.0", b"[]", Some(&key(7)));
    assert_eq!(Package::open(Cursor::new(foreign), &source_build).err().map(|p| p.code), Some(Code::Signature));
  }

  #[test]
  fn a_build_made_without_a_key_takes_its_own_packages_and_no_other() {
    let next = key(1);
    let own = bank_package("1.0.0", b"[1]", None);
    let pinned = Policy { pinned: vec![hex(&Sha256::digest(peek(Cursor::new(own.clone())).unwrap()))], ..next_policy(&next) };
    assert!(matches!(Package::open(Cursor::new(own), &pinned).map(|p| p.trust), Ok(Trust::Unsigned)));
    // Another unsigned package, even of the same module and version, is none of them.
    let other = bank_package("1.0.0", b"[2]", None);
    assert_eq!(Package::open(Cursor::new(other), &pinned).err().map(|p| p.code), Some(Code::Signature));
  }

  /// `bytes` with the archive rebuilt after `change` had its way with the entries.
  fn rebuilt(bytes: &[u8], change: impl FnOnce(&mut Vec<(String, Vec<u8>)>)) -> Vec<u8> {
    let mut file = Cursor::new(bytes.to_vec());
    let mut entries: Vec<(String, Vec<u8>)> = zip::entries(&mut file).unwrap().iter().map(|e| (e.name.clone(), zip::read(&mut file, e, 1 << 20).unwrap())).collect();
    change(&mut entries);
    let mut writer = zip::Writer::new(Vec::new());
    for (name, bytes) in &entries {
      writer.add(name, bytes).unwrap();
    }
    writer.finish().unwrap()
  }

  #[test]
  fn refuses_a_package_that_is_not_its_manifest() {
    let next = key(1);
    let policy = next_policy(&next);
    let good = bank_package("1.0.0", b"[1,2,3]", Some(&next));
    let open = |bytes: Vec<u8>| Package::open(Cursor::new(bytes), &policy);

    // A file changed, the size kept: found when the file is read.
    let swapped = rebuilt(&good, |entries| entries.iter_mut().find(|e| e.0 == "files/banks.json").unwrap().1 = b"[9,9,9]".to_vec());
    let mut package = open(swapped).unwrap();
    assert_eq!(package.check_files().err().map(|p| p.code), Some(Code::Content));
    let folder = Folder::new("refused");
    assert!(package.extract(&folder.0.join("p")).is_err());
    // Another size: found at once.
    let longer = rebuilt(&good, |entries| entries.iter_mut().find(|e| e.0 == "files/banks.json").unwrap().1 = b"[1,2,3,4]".to_vec());
    assert_eq!(open(longer).err().map(|p| p.code), Some(Code::Content));
    // A file more, a file fewer.
    let extra = rebuilt(&good, |entries| entries.push(("files/extra.js".to_owned(), b"x".to_vec())));
    assert_eq!(open(extra).err().map(|p| p.code), Some(Code::Archive));
    let outside = rebuilt(&good, |entries| entries.push(("run.cmd".to_owned(), b"x".to_vec())));
    assert_eq!(open(outside).err().map(|p| p.code), Some(Code::Archive));
    let fewer = rebuilt(&good, |entries| entries.retain(|e| e.0 != "files/notes/LICENCE.txt"));
    assert_eq!(open(fewer).err().map(|p| p.code), Some(Code::Content));
    // The manifest changed by a byte: the signature no longer fits.
    let edited = rebuilt(&good, |entries| {
      let manifest = &mut entries.iter_mut().find(|e| e.0 == MANIFEST_NAME).unwrap().1;
      let at = manifest.windows(5).position(|w| w == b"1.0.0").unwrap();
      manifest[at] = b'9';
    });
    assert_eq!(open(edited).err().map(|p| p.code), Some(Code::Signature));
    // The signatures taken away.
    let stripped = rebuilt(&good, |entries| entries.retain(|e| e.0 != SIGNATURES_NAME));
    assert_eq!(open(stripped).err().map(|p| p.code), Some(Code::Signature));
    let no_manifest = rebuilt(&good, |entries| entries.retain(|e| e.0 != MANIFEST_NAME));
    assert_eq!(open(no_manifest).err().map(|p| p.code), Some(Code::Archive));
  }

  #[test]
  fn the_packer_refuses_a_folder_that_changed_under_it() {
    let folder = Folder::new("changed");
    fs::write(folder.0.join("banks.json"), b"[]").unwrap();
    let manifest = build_manifest(MODULE.as_bytes(), &folder.0).unwrap();
    fs::write(folder.0.join("banks.json"), b"[1]").unwrap();
    assert!(pack(&manifest, None, &folder.0, Vec::new()).is_err());
    assert!(build_manifest(MODULE.replace("\"id\"", "\"files\": [], \"id\"").as_bytes(), &folder.0).is_err());
  }
}
