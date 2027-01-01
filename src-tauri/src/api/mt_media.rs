// The MT-Media code-signing certificate Girovo's Windows programs are signed
// with (docs/mt-media-code-signing.md), for signature.rs: known by its
// thumbprint, whatever the machine's trust stores hold. Girovo never puts it
// into a store.

use std::ffi::c_void;

use windows::Win32::Security::Cryptography::{CERT_CONTEXT, CERT_SHA1_HASH_PROP_ID, CertGetCertificateContextProperty};

/// SHA-1 of signing/MT-Media-CodeSigning.cer: the thumbprint Windows shows.
pub const THUMBPRINT: [u8; 20] = [
  0x07, 0x99, 0x5B, 0x74, 0x08, 0xF1, 0x48, 0x20, 0x85, 0xF8, 0xDC, 0x23, 0x9D, 0xEC, 0x42, 0x94, 0xF0, 0xCA, 0xF1, 0x49,
];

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
  use windows::Win32::Security::Cryptography::{CertCreateCertificateContext, CertFreeCertificateContext, PKCS_7_ASN_ENCODING, X509_ASN_ENCODING};

  #[test]
  fn the_thumbprint_is_the_certificates() {
    let der: &[u8] = include_bytes!("../../signing/MT-Media-CodeSigning.cer");
    let ctx = unsafe { CertCreateCertificateContext(X509_ASN_ENCODING | PKCS_7_ASN_ENCODING, der) };
    assert!(!ctx.is_null());
    let thumbprint = thumbprint_of(ctx);
    unsafe {
      let _ = CertFreeCertificateContext(Some(ctx));
    }
    assert_eq!(thumbprint, Some(THUMBPRINT));
    assert_eq!(hex(&THUMBPRINT), "07995B7408F1482085F8DC239DEC4294F0CAF149");
  }
}
