//! A channel's module list (docs/modules.md): which version of each module
//! is current on that channel, and where its package lies.
//!
//! The list is what lets a module change without a new Girovo. It is a small
//! JSON file with signatures beside it, in the form a package's signatures
//! have, made by the channel's key over the list's exact bytes behind a
//! prefix of its own. A signature for a package never passes as one for a
//! list, and a list signed for one channel is not taken on another: it names
//! its channel.
//!
//! The list only points. Each entry gives the package's size and SHA-256 and
//! the SHA-256 of its manifest, so the file fetched afterwards is the one the
//! list meant, and it still has to pass as a package in its own right.
//!
//! Fields this Core does not know are skipped, so more can be said later
//! without a new format.

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::Value;

use crate::sign::{self, Signer, TrustedKey};
use crate::version::Version;
use crate::manifest::{ICON_MAX_BYTES, Texts};
use crate::{Code, Problem, Result, json, manifest};

impl List {
  /// Whether this list takes `version` of `id` back, for whatever reason.
  pub fn takes_back(&self, id: &str, version: &str) -> bool {
    self.withdrawn.iter().any(|taken| taken.id == id && taken.version == version)
  }
}

pub const FORMAT: &str = "girovo-module-list";
pub const FORMAT_VERSION: u64 = 1;
pub const MAX_BYTES: usize = 256 * 1024;
pub const MAX_MODULES: usize = 256;
/// The largest package fetched for an update.
pub const MAX_PACKAGE_BYTES: u64 = 64 * 1024 * 1024;

/// Where a package lies and what it must be.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct PackageFile {
  pub url: String,
  pub size: u64,
  pub sha256: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
  pub id: String,
  pub version: String,
  /// The SHA-256 of the package's manifest.json, in hex.
  pub manifest_sha256: String,
  /// The range of Core versions the package runs on, as its manifest says it: one that does not hold is not offered.
  #[serde(default)]
  pub core: Option<String>,
  pub package: PackageFile,
  /// The module's name and what it is, by language, as its manifest says
  /// them: what is shown of a module that is not installed yet.
  #[serde(default)]
  pub name: Texts,
  #[serde(default)]
  pub summary: Texts,
  /// Contract → version, as its manifest offers them: how Girovo finds the
  /// module to offer when a feature asks for a contract nothing in use has.
  #[serde(default)]
  pub provides: BTreeMap<String, String>,
  /// The module's icon, the SVG's own text as its package holds it: what is
  /// drawn for a module that is not installed yet.
  #[serde(default)]
  pub icon: Option<String>,
  /// What the module asks to be let near, as its manifest says it: shown
  /// before an install, and the package fetched has to ask for just that.
  #[serde(default)]
  pub permissions: Listed,
}

/// What a list entry says its module asks to be let near. A manifest is
/// read strictly; a list is read by every Core at once, so a key a later
/// Core adds here is skipped. The entry's `core` range keeps a module that
/// needs it from this Core.
#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize)]
pub struct Listed {
  #[serde(default)]
  pub data: Vec<String>,
}

impl Listed {
  /// The kinds named, in one order whatever order they were written in.
  pub fn kinds(&self) -> Vec<String> {
    let mut kinds = self.data.clone();
    kinds.sort();
    kinds.dedup();
    kinds
  }
}

/// A version taken back by its publisher. One taken back for `security`
/// is no longer run; any other is warned of.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, serde::Serialize)]
pub struct Withdrawn {
  pub id: String,
  pub version: String,
  #[serde(default)]
  pub security: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct List {
  format: String,
  format_version: u64,
  pub channel: String,
  /// Counts up with every list of a channel: an older one is not taken after a newer.
  pub serial: u64,
  /// When it was made, in seconds.
  pub issued: u64,
  pub modules: Vec<Entry>,
  /// Versions taken back. A later list that leaves one out gives it back.
  #[serde(default)]
  pub withdrawn: Vec<Withdrawn>,
}

fn bad(detail: impl Into<String>) -> Problem {
  Problem::new(Code::Manifest, detail)
}

fn is_sha256(text: &str) -> bool {
  text.len() == 64 && text.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// The list in `bytes`, held to its form. Says nothing about who made it.
pub fn parse(bytes: &[u8]) -> Result<List> {
  let object = json::parse(bytes, MAX_BYTES, Code::Manifest)?;
  let list: List = serde_json::from_value(Value::Object(object)).map_err(|e| bad(e.to_string()))?;
  if list.format != FORMAT || list.format_version != FORMAT_VERSION {
    return Err(bad("a module list in a format this Core does not read"));
  }
  if list.channel.is_empty() || !list.channel.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') {
    return Err(bad("the list names no channel"));
  }
  if list.modules.len() > MAX_MODULES {
    return Err(bad("too many modules in one list"));
  }
  for (at, entry) in list.modules.iter().enumerate() {
    let named = format!("{} {}", entry.id, entry.version);
    if !manifest::valid_id(&entry.id) || Version::parse(&entry.version).is_none() {
      return Err(bad(format!("\"{named}\" is no module version")));
    }
    if list.modules[..at].iter().any(|before| before.id == entry.id) {
      return Err(bad(format!("{} is listed twice", entry.id)));
    }
    if !is_sha256(&entry.manifest_sha256) || !is_sha256(&entry.package.sha256) {
      return Err(bad(format!("{named} gives no SHA-256")));
    }
    if entry.package.size == 0 || entry.package.size > MAX_PACKAGE_BYTES {
      return Err(bad(format!("{named} gives a size no package has")));
    }
    if !entry.package.url.starts_with("https://") || entry.package.url.len() > 2000 || entry.package.url.bytes().any(|b| b.is_ascii_control() || b == b' ') {
      return Err(bad(format!("{named} lies at no https address")));
    }
    if entry.icon.as_ref().is_some_and(|icon| icon.is_empty() || icon.len() as u64 > ICON_MAX_BYTES) {
      return Err(bad(format!("{named} brings an icon no module has")));
    }
    // Kinds this Core does not know are for a later Core, whose range the entry names: only their form is held.
    let kinds = &entry.permissions.data;
    if kinds.len() > 32 || kinds.iter().any(|kind| kind.is_empty() || kind.len() > 32 || !kind.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-')) {
      return Err(bad(format!("{named} asks for something that is no kind of data")));
    }
  }
  if list.withdrawn.len() > MAX_MODULES {
    return Err(bad("too many versions taken back in one list"));
  }
  for taken in &list.withdrawn {
    if !manifest::valid_id(&taken.id) || Version::parse(&taken.version).is_none() {
      return Err(bad(format!("\"{} {}\" is no module version to take back", taken.id, taken.version)));
    }
  }
  Ok(list)
}

/// The form a list travels in from girovo.de: the list and its signatures in one answer, each as its exact text.
pub const SIGNED_FORMAT: &str = "girovo-module-list-signed";
/// As large as such an answer gets: both files, and what quoting them as JSON text adds.
pub const MAX_SIGNED_BYTES: usize = 2 * (MAX_BYTES + sign::MAX_BYTES);

#[derive(Deserialize)]
struct Signed {
  format: String,
  v: u64,
  list: String,
  signatures: String,
}

/// The list's bytes and its signatures' out of one answer. Nothing is checked
/// yet: both go to [`verify`] as they are.
pub fn unwrap(bytes: &[u8]) -> Result<(Vec<u8>, Vec<u8>)> {
  let object = json::parse(bytes, MAX_SIGNED_BYTES, Code::Manifest)?;
  let signed: Signed = serde_json::from_value(Value::Object(object)).map_err(|e| bad(e.to_string()))?;
  if signed.format != SIGNED_FORMAT || signed.v != 1 {
    return Err(bad("a signed module list in a form this Core does not read"));
  }
  Ok((signed.list.into_bytes(), signed.signatures.into_bytes()))
}

/// The list for `channel`, once one of `keys` with a role in `accept` has signed these very bytes.
pub fn verify(bytes: &[u8], signatures: &[u8], keys: &[TrustedKey], accept: &[String], channel: &str) -> Result<(List, Signer)> {
  if bytes.len() > MAX_BYTES {
    return Err(bad("a module list larger than any is"));
  }
  // The signature first: nothing of an unsigned list is looked at.
  let signer = sign::verify_as(sign::LIST, bytes, signatures, keys, accept)?;
  let list = parse(bytes)?;
  if list.channel != channel {
    return Err(Problem::new(Code::Signature, format!("the list is the {} channel's, not the {channel} channel's", list.channel)));
  }
  Ok((list, signer))
}

#[cfg(test)]
pub(crate) mod tests {
  use sha2::{Digest, Sha256};

  use super::*;
  use crate::hex;
  use crate::sign::SecretKey;
  use crate::sign::tests::{key, trusted};

  /// A list for `channel` offering `package` (a .gvm's bytes) as `id` `version`.
  pub fn list_for(channel: &str, serial: u64, id: &str, version: &str, package: &[u8], core: Option<&str>) -> Vec<u8> {
    let manifest = crate::package::peek(std::io::Cursor::new(package)).unwrap();
    let mut entry = serde_json::json!({
      "id": id,
      "version": version,
      "manifestSha256": hex(&Sha256::digest(&manifest)),
      "package": { "url": format!("https://example.org/{id}-{version}.gvm"), "size": package.len(), "sha256": hex(&Sha256::digest(package)) },
    });
    if let Some(core) = core {
      entry["core"] = core.into();
    }
    let list = serde_json::json!({ "format": FORMAT, "formatVersion": FORMAT_VERSION, "channel": channel, "serial": serial, "issued": 1_798_560_000u64, "modules": [entry] });
    serde_json::to_vec_pretty(&list).unwrap()
  }

  #[test]
  fn a_key_a_later_core_adds_to_an_entrys_permissions_is_skipped() {
    let mut list: Value = serde_json::from_slice(&sample("next")).unwrap();
    list["modules"][0]["permissions"] = serde_json::json!({ "data": ["bookings", "accounts", "bookings"], "network": ["example.org"] });
    let read = parse(&serde_json::to_vec(&list).unwrap()).unwrap();
    assert_eq!(read.modules[0].permissions.kinds(), ["accounts", "bookings"]);
  }

  #[test]
  fn a_list_and_its_signatures_come_out_of_one_answer_as_they_went_in() {
    let list = sample("next");
    let next = key(1);
    let signatures = next.sign_as(sign::LIST, &list);
    let answer = serde_json::to_vec(&serde_json::json!({
      "format": SIGNED_FORMAT,
      "v": 1,
      "list": String::from_utf8(list.clone()).unwrap(),
      "signatures": String::from_utf8(signatures.clone()).unwrap(),
    }))
    .unwrap();
    let (got_list, got_signatures) = unwrap(&answer).unwrap();
    assert_eq!(got_list, list);
    assert_eq!(got_signatures, signatures);
    let accept = vec!["next".to_owned()];
    assert_eq!(verify(&got_list, &got_signatures, &[trusted("next", &next)], &accept, "next").unwrap().0.serial, 4);

    assert_eq!(unwrap(br#"{"format":"girovo-module-list-signed","v":2,"list":"","signatures":""}"#).unwrap_err().code, Code::Manifest);
    assert_eq!(unwrap(br#"{"format":"girovo-module-list","v":1,"list":"","signatures":""}"#).unwrap_err().code, Code::Manifest);
    assert_eq!(unwrap(br#"{"format":"girovo-module-list-signed","v":1,"list":""}"#).unwrap_err().code, Code::Manifest);
    assert_eq!(unwrap(b"<html>").unwrap_err().code, Code::Manifest);
  }

  fn sample(channel: &str) -> Vec<u8> {
    let package = crate::package::tests::bank_package("1.0.1", b"[1]", None);
    list_for(channel, 4, "girovo-bankdata-de", "1.0.1", &package, Some("^1.0"))
  }

  fn accept(roles: &[&str]) -> Vec<String> {
    roles.iter().map(|r| (*r).to_owned()).collect()
  }

  fn signed(list: &[u8], key: &SecretKey) -> Vec<u8> {
    key.sign_as(sign::LIST, list)
  }

  #[test]
  fn a_list_signed_by_the_channels_key_is_taken() {
    let next = key(1);
    let list = sample("next");
    let (read, signer) = verify(&list, &signed(&list, &next), &[trusted("next", &next)], &accept(&["stable", "next"]), "next").unwrap();
    assert_eq!((read.channel.as_str(), read.serial, signer.role.as_str()), ("next", 4, "next"));
    assert_eq!((read.modules[0].id.as_str(), read.modules[0].version.as_str(), read.modules[0].core.as_deref()), ("girovo-bankdata-de", "1.0.1", Some("^1.0")));
  }

  #[test]
  fn another_channels_list_a_changed_byte_and_a_key_not_accepted_are_refused() {
    let (next, nightly) = (key(1), key(2));
    let keys = [trusted("next", &next), trusted("nightly", &nightly)];
    let list = sample("next");
    let code = |result: Result<(List, Signer)>| result.unwrap_err().code;
    // Signed well, for the Next channel: the nightly channel does not take it.
    assert_eq!(code(verify(&list, &signed(&list, &next), &keys, &accept(&["next"]), "nightly")), Code::Signature);
    // One byte other than what was signed.
    let mut changed = list.clone();
    let at = changed.iter().position(|b| *b == b'4').unwrap();
    changed[at] = b'5';
    assert_eq!(code(verify(&changed, &signed(&list, &next), &keys, &accept(&["next"]), "next")), Code::Signature);
    // A key the app carries, in a build that does not take its role.
    assert_eq!(code(verify(&list, &signed(&list, &nightly), &keys, &accept(&["stable", "next"]), "next")), Code::Signature);
  }

  #[test]
  fn a_signature_for_a_package_is_none_for_a_list_and_the_other_way_round() {
    let next = key(1);
    let keys = [trusted("next", &next)];
    let list = sample("next");
    // The key signs the same bytes as a package's manifest: no list signature.
    assert_eq!(verify(&list, &next.sign(&list), &keys, &accept(&["next"]), "next").unwrap_err().code, Code::Signature);
    assert!(sign::verify(&list, &signed(&list, &next), &keys, &accept(&["next"])).is_err());
  }

  #[test]
  fn a_list_is_held_to_its_form() {
    let change = |edit: &dyn Fn(&mut Value)| {
      let mut value: Value = serde_json::from_slice(&sample("next")).unwrap();
      edit(&mut value);
      parse(&serde_json::to_vec(&value).unwrap())
    };
    assert!(change(&|_| {}).is_ok());
    // A field this Core does not know is skipped.
    assert!(change(&|v| v["modules"][0]["floor"] = "1.0.0".into()).is_ok());
    // What a list says of a module beyond where it lies.
    let said = change(&|v| {
      v["modules"][0]["name"] = serde_json::json!({ "de": "Bankenverzeichnis" });
      v["modules"][0]["provides"] = serde_json::json!({ "bankdata.directory": "1.0.0" });
    })
    .unwrap();
    assert_eq!((said.modules[0].name.get("de").map(String::as_str), said.modules[0].provides.len(), said.modules[0].summary.len()), (Some("Bankenverzeichnis"), 1, 0));
    assert!(change(&|v| v["formatVersion"] = 2.into()).is_err());
    assert!(change(&|v| v["channel"] = "".into()).is_err());
    assert!(change(&|v| v["modules"][0]["id"] = "../x".into()).is_err());
    assert!(change(&|v| v["modules"][0]["version"] = "latest".into()).is_err());
    assert!(change(&|v| v["modules"][0]["manifestSha256"] = "ABC".into()).is_err());
    assert!(change(&|v| v["modules"][0]["package"]["url"] = "http://example.org/a.gvm".into()).is_err());
    assert!(change(&|v| v["modules"][0]["package"]["size"] = 0.into()).is_err());
    assert!(change(&|v| v["modules"][0]["package"]["size"] = (MAX_PACKAGE_BYTES + 1).into()).is_err());
    assert!(change(&|v| {
      let twice = v["modules"][0].clone();
      v["modules"].as_array_mut().unwrap().push(twice);
    })
    .is_err());
  }
}
