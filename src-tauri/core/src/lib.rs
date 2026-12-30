//! Girovo Core's module store (docs/modules.md).
//!
//! A module is a package: a `.gvm` file, which is a ZIP of a strict form
//! holding `manifest.json`, `signatures.json` and the files the manifest
//! lists. The ZIP only carries it. What Core trusts is the manifest's exact
//! bytes, signed by a key built into the app, and the SHA-256 the manifest
//! gives for every file: a byte that does not match never reaches the store,
//! and a stored byte is checked again before it is handed out.
//!
//! Installed packages lie side by side, one folder per version. Which of them
//! are in use is a generation: a small file naming one version per module.
//! Changing modules writes a new generation and moves one pointer, so a
//! change is whole or not there, and the way back is the generation before.

pub mod json;
pub mod list;
pub mod manifest;
pub mod package;
pub mod sign;
pub mod store;
pub mod version;
pub mod zip;

use std::fmt;

/// The version of what Core offers modules. A manifest's `requires.core` is a range over it.
/// 1.1: modules with code of their own (kind "service", run in a worker), installed on request and removable.
pub const CORE_API: &str = "1.3.0";

/// Why a package, a manifest or a stored module was refused. `code` is what
/// the console's texts hang on; `detail` is for the log and never shown alone.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Problem {
  pub code: Code,
  pub detail: String,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Code {
  /// The file could not be read or written.
  Io,
  /// Not a package of the strict form (the ZIP or its entries).
  Archive,
  /// The manifest is not one this Core reads.
  Manifest,
  /// No signature by a key this build accepts, or a wrong one.
  Signature,
  /// A file is not the one the manifest names (size or SHA-256).
  Content,
  /// A package this Core or this computer cannot use (kind, platform, Core version).
  Unsupported,
  /// Nothing installed under that name, or no generation yet.
  Missing,
}

impl Code {
  pub fn name(self) -> &'static str {
    match self {
      Code::Io => "io",
      Code::Archive => "archive",
      Code::Manifest => "manifest",
      Code::Signature => "signature",
      Code::Content => "content",
      Code::Unsupported => "unsupported",
      Code::Missing => "missing",
    }
  }
}

impl Problem {
  pub fn new(code: Code, detail: impl Into<String>) -> Problem {
    Problem { code, detail: detail.into() }
  }
}

impl fmt::Display for Problem {
  fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
    write!(f, "{}: {}", self.code.name(), self.detail)
  }
}

impl std::error::Error for Problem {}

impl From<std::io::Error> for Problem {
  fn from(err: std::io::Error) -> Problem {
    Problem::new(Code::Io, err.to_string())
  }
}

pub type Result<T> = std::result::Result<T, Problem>;

pub(crate) fn hex(bytes: &[u8]) -> String {
  bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
pub(crate) mod testing {
  use std::path::PathBuf;
  use std::sync::atomic::{AtomicU32, Ordering};

  static NEXT: AtomicU32 = AtomicU32::new(0);

  /// A fresh folder under the system's temporary one, removed when dropped.
  pub struct Folder(pub PathBuf);

  impl Folder {
    pub fn new(tag: &str) -> Folder {
      let n = NEXT.fetch_add(1, Ordering::Relaxed);
      let dir = std::env::temp_dir().join(format!("girovo-core-{tag}-{}-{n}", std::process::id()));
      let _ = std::fs::remove_dir_all(&dir);
      std::fs::create_dir_all(&dir).unwrap();
      Folder(dir)
    }
  }

  impl Drop for Folder {
    fn drop(&mut self) {
      let _ = std::fs::remove_dir_all(&self.0);
    }
  }
}
