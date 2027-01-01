// Who MT-Media is in a Windows signature, for signature.rs
// (docs/mt-media-code-signing.md). Girovo's programs are signed through Azure
// Artifact Signing, whose certificates live about 72 hours, so none of them is
// pinned: what stays is the publisher's name and the durable identity of
// MT-Media's certificate profile, an extended key usage only that profile's
// certificates carry. Both are built in from signing/artifact-signing.json,
// never read from a program that is being looked at; while they are missing
// there, no program counts as MT-Media's.

use std::ffi::{CStr, c_char, c_void};
use std::sync::OnceLock;

use windows::Win32::Security::Cryptography::{
  CERT_CONTEXT, CERT_FIND_EXT_ONLY_ENHKEY_USAGE_FLAG, CERT_SHA1_HASH_PROP_ID, CTL_USAGE, CertGetCertificateContextProperty, CertGetEnhancedKeyUsage,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
  /// The certificate's common name, exactly.
  pub publisher: String,
  /// The profile's own EKU, compared whole.
  pub eku: String,
}

/// MT-Media's identity as this build knows it.
pub fn identity() -> Option<&'static Identity> {
  static IDENTITY: OnceLock<Option<Identity>> = OnceLock::new();
  IDENTITY.get_or_init(|| identity_from(include_str!("../../signing/artifact-signing.json"))).as_ref()
}

fn identity_from(json: &str) -> Option<Identity> {
  let config: serde_json::Value = serde_json::from_str(json).ok()?;
  let text = |key: &str| config.get(key)?.as_str().filter(|s| !s.trim().is_empty()).map(str::to_string);
  let (publisher, eku) = (text("publisher")?, text("identityEku")?);
  is_identity_eku(&eku).then_some(Identity { publisher, eku })
}

/// Is this OID a public profile's own identity (scripts/artifact-signing.mjs
/// isIdentityEku)? Microsoft's branch .97.1 is not: 1.3.6.1.4.1.311.97.1.0 is
/// on every such certificate, whoever's it is.
pub fn is_identity_eku(oid: &str) -> bool {
  let Some(rest) = oid.strip_prefix("1.3.6.1.4.1.311.97.") else { return false };
  let parts: Vec<&str> = rest.split('.').collect();
  parts.len() >= 3 && parts[0] != "1" && parts.iter().all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

/// The extended key usages in the certificate itself (not properties a store may add to it).
pub fn ekus_of(ctx: *const CERT_CONTEXT) -> Vec<String> {
  unsafe {
    let mut len = 0u32;
    if CertGetEnhancedKeyUsage(ctx, CERT_FIND_EXT_ONLY_ENHKEY_USAGE_FLAG.0, None, &mut len).is_err() || len == 0 {
      return Vec::new();
    }
    // u64 items: the struct holds pointers into the same buffer and must be aligned for them.
    let mut buf = vec![0u64; (len as usize).div_ceil(8)];
    let usage = buf.as_mut_ptr() as *mut CTL_USAGE;
    if CertGetEnhancedKeyUsage(ctx, CERT_FIND_EXT_ONLY_ENHKEY_USAGE_FLAG.0, Some(usage), &mut len).is_err() {
      return Vec::new();
    }
    let usage = &*usage;
    if usage.rgpszUsageIdentifier.is_null() {
      return Vec::new();
    }
    std::slice::from_raw_parts(usage.rgpszUsageIdentifier, usage.cUsageIdentifier as usize)
      .iter()
      .filter(|p| !p.is_null())
      .map(|p| CStr::from_ptr(p.0 as *const c_char).to_string_lossy().into_owned())
      .collect()
  }
}

pub fn thumbprint_of(ctx: *const CERT_CONTEXT) -> Option<[u8; 20]> {
  let mut out = [0u8; 20];
  let mut len = out.len() as u32;
  let ok = unsafe { CertGetCertificateContextProperty(ctx, CERT_SHA1_HASH_PROP_ID, Some(out.as_mut_ptr() as *mut c_void), &mut len) };
  (ok.is_ok() && len == 20).then_some(out)
}

pub fn hex(bytes: &[u8]) -> String {
  bytes.iter().map(|b| format!("{b:02X}")).collect()
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn only_a_profiles_own_eku_is_an_identity() {
    assert!(is_identity_eku("1.3.6.1.4.1.311.97.990309390.766961637.194916062.941502583"));
    for oid in ["", "1.3.6.1.4.1.311.97.", "1.3.6.1.4.1.311.97.1.0", "1.3.6.1.4.1.311.97.1.3.1.29433.35007", "1.3.6.1.4.1.311.97.5.6", "1.3.6.1.4.1.311.97.5.6.x", "1.3.6.1.4.1.311.97.5..6.7", "1.3.6.1.5.5.7.3.3"] {
      assert!(!is_identity_eku(oid), "{oid}");
    }
  }

  #[test]
  fn an_incomplete_identity_is_none() {
    let config = |publisher: &str, eku: &str| format!(r#"{{"publisher":{publisher},"identityEku":{eku}}}"#);
    let eku = r#""1.3.6.1.4.1.311.97.11.22.33.44""#;
    assert_eq!(
      identity_from(&config(r#""Example""#, eku)),
      Some(Identity { publisher: "Example".into(), eku: "1.3.6.1.4.1.311.97.11.22.33.44".into() })
    );
    for (publisher, eku) in [("null", eku), (r#""Example""#, "null"), (r#"" ""#, eku), (r#""Example""#, r#""1.3.6.1.4.1.311.97.1.0""#)] {
      assert_eq!(identity_from(&config(publisher, eku)), None);
    }
    assert_eq!(identity_from("{"), None);
  }

  /// The file this build was made from: whole, or plainly empty.
  #[test]
  fn the_built_in_identity_is_complete_or_absent() {
    let config: serde_json::Value = serde_json::from_str(include_str!("../../signing/artifact-signing.json")).unwrap();
    assert_eq!(identity().is_some(), !config["publisher"].is_null() && !config["identityEku"].is_null());
  }
}
