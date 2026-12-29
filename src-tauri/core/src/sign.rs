//! Who vouches for a package: Ed25519 signatures over the manifest's exact
//! bytes, behind a prefix of their own, so a signature made for a package
//! never passes as one for an update or a channel list and the other way
//! round (the updater signs behind "girovo-update/1\n").
//!
//! A signature says the holder of a key released these bytes. It says nothing
//! about what the module does: that is what its kind, its permissions and
//! where it runs are for.
//!
//! `signatures.json` holds a list, each entry naming its algorithm. Core asks
//! for one Ed25519 signature by a key the build accepts and skips entries in
//! an algorithm it does not know, so a second one can be added, and later
//! asked for, without a new format.

use aws_lc_rs::signature::{self, Ed25519KeyPair, KeyPair as _, UnparsedPublicKey};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::{Code, Problem, Result, hex, json};

/// What a package's manifest is signed behind.
pub const PACKAGE: &[u8] = b"girovo-package/1\n";
/// What a channel's module list is signed behind (list.rs).
pub const LIST: &[u8] = b"girovo-module-list/1\n";
pub const FORMAT: &str = "girovo-signatures";
pub const FORMAT_VERSION: u64 = 1;
pub const MAX_BYTES: usize = 64 * 1024;
const ED25519: &str = "ed25519";
/// The key files scripts/sign-update.mjs writes: the same keys sign packages.
const KEY_FORMAT: &str = "girovo-update-key";

/// A public key built into the app, under the name its channel gives it ("stable", "nightly", "next").
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TrustedKey {
  pub role: String,
  pub public: Vec<u8>,
}

/// A public key's short name: the first 8 bytes of its SHA-256, in hex (the updater's key ids).
pub fn key_id(public: &[u8]) -> String {
  hex(&Sha256::digest(public)[..8])
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Signature {
  pub keyid: String,
  pub alg: String,
  /// Base64.
  pub sig: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Signatures {
  pub format: String,
  pub format_version: u64,
  /// The manifest these are for: a mix-up is told apart from a forgery.
  pub manifest_sha256: String,
  pub signatures: Vec<Signature>,
}

/// Which key signed: its role and its id.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Signer {
  pub role: String,
  pub keyid: String,
}

fn bad(detail: impl Into<String>) -> Problem {
  Problem::new(Code::Signature, detail)
}

fn message(prefix: &[u8], bytes: &[u8]) -> Vec<u8> {
  [prefix, bytes].concat()
}

/// The first of `keys` with a role in `accept` that signed `manifest`, by `signatures` (signatures.json's bytes).
pub fn verify(manifest: &[u8], signatures: &[u8], keys: &[TrustedKey], accept: &[String]) -> Result<Signer> {
  verify_as(PACKAGE, manifest, signatures, keys, accept)
}

/// The same for bytes signed behind `prefix`: a package's manifest or a module list.
pub fn verify_as(prefix: &[u8], manifest: &[u8], signatures: &[u8], keys: &[TrustedKey], accept: &[String]) -> Result<Signer> {
  let object = json::parse(signatures, MAX_BYTES, Code::Signature)?;
  let list: Signatures = serde_json::from_value(Value::Object(object)).map_err(|e| bad(e.to_string()))?;
  if list.format != FORMAT || list.format_version != FORMAT_VERSION {
    return Err(bad("signatures in a format this Core does not read"));
  }
  if list.manifest_sha256 != hex(&Sha256::digest(manifest)) {
    return Err(bad("the signatures are for another manifest"));
  }
  if list.signatures.len() > 16 {
    return Err(bad("too many signatures"));
  }
  let message = message(prefix, manifest);
  for entry in list.signatures.iter().filter(|s| s.alg == ED25519) {
    let Some(sig) = BASE64.decode(&entry.sig).ok().filter(|s| s.len() == 64) else { continue };
    for key in keys.iter().filter(|k| k.public.len() == 32 && accept.contains(&k.role) && key_id(&k.public) == entry.keyid) {
      if UnparsedPublicKey::new(&signature::ED25519, &key.public).verify(&message, &sig).is_ok() {
        return Ok(Signer { role: key.role.clone(), keyid: entry.keyid.clone() });
      }
    }
  }
  Err(bad("no signature by a key this build accepts"))
}

/// A signing key's secret half, read from a key file's text (plain files
/// only: a password-protected key signs through scripts/sign-update.mjs).
pub struct SecretKey(Ed25519KeyPair);

impl SecretKey {
  pub fn from_key_file(text: &str) -> Result<SecretKey> {
    let file: Value = serde_json::from_str(text).map_err(|_| bad("not a key file"))?;
    if file.get("format").and_then(Value::as_str) != Some(KEY_FORMAT) || file.get("v").and_then(Value::as_u64) != Some(1) {
      return Err(bad("not a Girovo signing key"));
    }
    if file.get("ciphertext").is_some() {
      return Err(bad("this key is password-protected: gvm signs with plain key files only"));
    }
    let seed = file.get("secretKey").and_then(Value::as_str).and_then(|t| BASE64.decode(t).ok()).filter(|s| s.len() == 32).ok_or_else(|| bad("the key file holds no key"))?;
    let key = SecretKey::from_seed(&seed)?;
    if file.get("publicKey").and_then(Value::as_str) != Some(BASE64.encode(key.public()).as_str()) {
      return Err(bad("the key file does not hold the key it names"));
    }
    Ok(key)
  }

  pub fn from_seed(seed: &[u8]) -> Result<SecretKey> {
    Ed25519KeyPair::from_seed_unchecked(seed).map(SecretKey).map_err(|_| bad("not an Ed25519 key"))
  }

  pub fn public(&self) -> &[u8] {
    self.0.public_key().as_ref()
  }

  /// signatures.json for `manifest`, signed by this key alone.
  pub fn sign(&self, manifest: &[u8]) -> Vec<u8> {
    self.sign_as(PACKAGE, manifest)
  }

  /// The same for bytes signed behind `prefix`.
  pub fn sign_as(&self, prefix: &[u8], manifest: &[u8]) -> Vec<u8> {
    let list = Signatures {
      format: FORMAT.to_owned(),
      format_version: FORMAT_VERSION,
      manifest_sha256: hex(&Sha256::digest(manifest)),
      signatures: vec![Signature { keyid: key_id(self.public()), alg: ED25519.to_owned(), sig: BASE64.encode(self.0.sign(&message(prefix, manifest)).as_ref()) }],
    };
    let mut text = serde_json::to_string_pretty(&list).unwrap_or_default();
    text.push('\n');
    text.into_bytes()
  }
}

#[cfg(test)]
pub(crate) mod tests {
  use super::*;

  pub fn key(seed: u8) -> SecretKey {
    SecretKey::from_seed(&[seed; 32]).unwrap()
  }

  pub fn trusted(role: &str, key: &SecretKey) -> TrustedKey {
    TrustedKey { role: role.to_owned(), public: key.public().to_vec() }
  }

  fn roles(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| (*n).to_owned()).collect()
  }

  #[test]
  fn a_signature_counts_for_its_manifest_and_an_accepted_key_only() {
    let (next, stable) = (key(1), key(2));
    let keys = [trusted("stable", &stable), trusted("next", &next)];
    let manifest = b"{\"id\": \"a\"}";
    let signatures = next.sign(manifest);

    let signer = verify(manifest, &signatures, &keys, &roles(&["stable", "next"])).unwrap();
    assert_eq!((signer.role.as_str(), signer.keyid), ("next", key_id(next.public())));
    // A build that does not take the Next key.
    assert!(verify(manifest, &signatures, &keys, &roles(&["stable"])).is_err());
    // A key the build does not hold at all.
    assert!(verify(manifest, &key(3).sign(manifest), &keys, &roles(&["stable", "next"])).is_err());
    // Another manifest, by one byte.
    assert!(verify(b"{\"id\": \"b\"}", &signatures, &keys, &roles(&["stable", "next"])).is_err());
  }

  #[test]
  fn a_forged_list_does_not_pass() {
    let next = key(1);
    let keys = [trusted("next", &next)];
    let accept = roles(&["next"]);
    let manifest = b"{\"id\": \"a\"}";
    let other = b"{\"id\": \"b\"}";
    // The signature of one manifest under the hash of another.
    let mut list: Signatures = serde_json::from_slice(&next.sign(manifest)).unwrap();
    list.manifest_sha256 = hex(&Sha256::digest(other));
    assert!(verify(other, &serde_json::to_vec(&list).unwrap(), &keys, &accept).is_err());
    // A key id that names an accepted key, with another key's signature.
    let mut list: Signatures = serde_json::from_slice(&key(9).sign(manifest)).unwrap();
    list.signatures[0].keyid = key_id(next.public());
    assert!(verify(manifest, &serde_json::to_vec(&list).unwrap(), &keys, &accept).is_err());
    // An algorithm Core does not know is skipped, never taken on trust.
    let mut list: Signatures = serde_json::from_slice(&next.sign(manifest)).unwrap();
    list.signatures[0].alg = "ml-dsa-65".to_owned();
    assert!(verify(manifest, &serde_json::to_vec(&list).unwrap(), &keys, &accept).is_err());
    // …but does not spoil a good one beside it.
    let mut list: Signatures = serde_json::from_slice(&next.sign(manifest)).unwrap();
    list.signatures.insert(0, Signature { keyid: "0000000000000000".to_owned(), alg: "ml-dsa-65".to_owned(), sig: "AAAA".to_owned() });
    assert!(verify(manifest, &serde_json::to_vec(&list).unwrap(), &keys, &accept).is_ok());
    assert!(verify(manifest, b"{}", &keys, &accept).is_err());
    assert!(verify(manifest, b"", &keys, &accept).is_err());
  }

  #[test]
  fn an_update_signature_is_no_package_signature() {
    // The updater signs "girovo-update/1\n" + bytes with the same keys.
    let next = key(1);
    let manifest = b"{\"id\": \"a\"}";
    let as_update = next.0.sign(&[b"girovo-update/1\n".as_slice(), manifest].concat());
    let list = Signatures {
      format: FORMAT.to_owned(),
      format_version: FORMAT_VERSION,
      manifest_sha256: hex(&Sha256::digest(manifest)),
      signatures: vec![Signature { keyid: key_id(next.public()), alg: ED25519.to_owned(), sig: BASE64.encode(as_update.as_ref()) }],
    };
    assert!(verify(manifest, &serde_json::to_vec(&list).unwrap(), &[trusted("next", &next)], &roles(&["next"])).is_err());
  }

  #[test]
  fn reads_plain_key_files_only() {
    let secret = [5u8; 32];
    let public = BASE64.encode(key(5).public());
    let plain = format!(r#"{{"format":"girovo-update-key","v":1,"publicKey":"{public}","secretKey":"{}"}}"#, BASE64.encode(secret));
    assert_eq!(SecretKey::from_key_file(&plain).unwrap().public(), key(5).public());
    let wrong_name = plain.replace(&public, &BASE64.encode(key(6).public()));
    assert!(SecretKey::from_key_file(&wrong_name).is_err());
    let protected = format!(r#"{{"format":"girovo-update-key","v":1,"publicKey":"{public}","ciphertext":"AAAA"}}"#);
    assert!(SecretKey::from_key_file(&protected).is_err());
    assert!(SecretKey::from_key_file("{}").is_err());
  }
}
