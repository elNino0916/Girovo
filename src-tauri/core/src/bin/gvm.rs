//! gvm: makes, signs and checks Girovo module packages with Core's own code
//! (docs/modules.md). The build uses it (scripts/build-modules.mjs).
//!
//!   gvm manifest <module.json> <files dir> --out <manifest.json>
//!   gvm sign <manifest.json> (--key <key file> | --key-env <NAME>) --out <signatures.json>
//!   gvm pack <manifest.json> <files dir> [--signatures <signatures.json>] --out <package.gvm>
//!   gvm verify <package.gvm> [--key <role>=<public key, base64>]… [--allow-unsigned]
//!   gvm show <package.gvm>
//!   gvm list-sign <list.json> (--key <key file> | --key-env <NAME>) --out <signatures.json>
//!   gvm list-verify <list.json> <signatures.json> --channel <name> --key <role>=<public key, base64>…
//!
//! The last two are for a channel's module list (list.rs), which is signed
//! as a package's manifest is, behind a prefix of its own.
//!
//! `sign` reads a plain key file (the kind scripts/sign-update.mjs keygen
//! --plain writes), from a file or from an environment variable holding its
//! text. `verify` opens the package as Core would, with the keys given, and
//! reads every file through. `show` prints what a package says about itself
//! and trusts none of it.

use std::fs::{self, File};
use std::io::BufWriter;
use std::path::Path;
use std::process::ExitCode;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64;
use girovo_core::package::{self, Policy, Trust};
use girovo_core::sign::{SecretKey, TrustedKey, key_id};
use girovo_core::{Code, Problem, Result};

const USAGE: &str = "usage:
  gvm manifest <module.json> <files dir> --out <manifest.json>
  gvm sign <manifest.json> (--key <key file> | --key-env <NAME>) --out <signatures.json>
  gvm pack <manifest.json> <files dir> [--signatures <signatures.json>] --out <package.gvm>
  gvm verify <package.gvm> [--key <role>=<public key, base64>]... [--allow-unsigned]
  gvm show <package.gvm>
  gvm list-sign <list.json> (--key <key file> | --key-env <NAME>) --out <signatures.json>
  gvm list-verify <list.json> <signatures.json> --channel <name> --key <role>=<public key, base64>...";

struct Args {
  plain: Vec<String>,
  options: Vec<(String, String)>,
  flags: Vec<String>,
}

const FLAGS: [&str; 1] = ["--allow-unsigned"];

fn args() -> Option<Args> {
  let mut parsed = Args { plain: Vec::new(), options: Vec::new(), flags: Vec::new() };
  let mut words = std::env::args().skip(1);
  while let Some(word) = words.next() {
    if FLAGS.contains(&word.as_str()) {
      parsed.flags.push(word);
    } else if word.starts_with("--") {
      parsed.options.push((word, words.next()?));
    } else {
      parsed.plain.push(word);
    }
  }
  Some(parsed)
}

impl Args {
  fn option(&self, name: &str) -> Option<&str> {
    self.options.iter().find(|(n, _)| n == name).map(|(_, v)| v.as_str())
  }

  fn out(&self) -> Result<&str> {
    self.option("--out").ok_or_else(|| Problem::new(Code::Io, "say where the result goes with --out"))
  }
}

/// The signing key, from --key <file> or --key-env <NAME>.
fn secret_key(args: &Args) -> Result<SecretKey> {
  let text = match (args.option("--key"), args.option("--key-env")) {
    (Some(path), None) => fs::read_to_string(path)?,
    (None, Some(name)) => std::env::var(name).ok().filter(|t| !t.trim().is_empty()).ok_or_else(|| Problem::new(Code::Signature, format!("{name} holds no key")))?,
    _ => return Err(Problem::new(Code::Signature, "give the key with --key <file> or --key-env <NAME>")),
  };
  SecretKey::from_key_file(&text)
}

/// The public keys given with --key <role>=<public key>.
fn trusted_keys(args: &Args) -> Result<Vec<TrustedKey>> {
  let mut keys = Vec::new();
  for (_, value) in args.options.iter().filter(|(name, _)| name == "--key") {
    let (role, public) = value.split_once('=').ok_or_else(|| Problem::new(Code::Signature, "--key takes <role>=<public key>"))?;
    let public = BASE64.decode(public).ok().filter(|k| k.len() == 32).ok_or_else(|| Problem::new(Code::Signature, "a public key is 32 bytes, in base64"))?;
    keys.push(TrustedKey { role: role.to_owned(), public });
  }
  Ok(keys)
}

fn run(args: &Args) -> Result<()> {
  let plain: Vec<&str> = args.plain.iter().map(String::as_str).collect();
  match plain.as_slice() {
    ["list-sign", list] => {
      let key = secret_key(args)?;
      let bytes = fs::read(list)?;
      // Only what Core would read gets a signature.
      girovo_core::list::parse(&bytes)?;
      fs::write(args.out()?, key.sign_as(girovo_core::sign::LIST, &bytes))?;
      println!("signed by {}", key_id(key.public()));
    }
    ["list-verify", list, signatures] => {
      let keys = trusted_keys(args)?;
      let accept: Vec<String> = keys.iter().map(|k| k.role.clone()).collect();
      let channel = args.option("--channel").ok_or_else(|| Problem::new(Code::Signature, "say which channel's list it is with --channel"))?;
      let (read, signer) = girovo_core::list::verify(&fs::read(list)?, &fs::read(signatures)?, &keys, &accept, channel)?;
      println!("list {} of the {} channel: {} modules, signed by the {} key {}", read.serial, read.channel, read.modules.len(), signer.role, signer.keyid);
    }
    ["manifest", module, files] => {
      let manifest = package::build_manifest(&fs::read(module)?, Path::new(files))?;
      fs::write(args.out()?, manifest)?;
    }
    ["sign", manifest] => {
      let key = secret_key(args)?;
      let bytes = fs::read(manifest)?;
      // Only what Core would read gets a signature.
      girovo_core::manifest::Manifest::parse(&bytes)?;
      fs::write(args.out()?, key.sign(&bytes))?;
      println!("signed by {}", key_id(key.public()));
    }
    ["pack", manifest, files] => {
      let signatures = args.option("--signatures").map(fs::read).transpose()?;
      let out = args.out()?;
      let mut file = BufWriter::new(File::create(out)?);
      let packed = package::pack(&fs::read(manifest)?, signatures.as_deref(), Path::new(files), &mut file);
      drop(file);
      if packed.is_err() {
        let _ = fs::remove_file(out);
      }
      packed?;
    }
    ["verify", file] => {
      let keys = trusted_keys(args)?;
      let policy = Policy { accept: keys.iter().map(|k| k.role.clone()).collect(), keys, unsigned: args.flags.iter().any(|f| f == "--allow-unsigned"), pinned: Vec::new() };
      let mut package = package::open(Path::new(file), &policy)?;
      package.check_files()?;
      let by = match &package.trust {
        Trust::Signed(signer) => format!("signed by the {} key {}", signer.role, signer.keyid),
        Trust::Unsigned => "not signed".to_owned(),
      };
      println!("{} {}: {} files, {by}", package.manifest.id, package.manifest.version, package.manifest.files.len());
    }
    ["show", file] => {
      // Nothing is trusted here: the manifest is printed as the package gives it.
      print!("{}", String::from_utf8_lossy(&package::peek(File::open(file)?)?));
    }
    _ => return Err(Problem::new(Code::Io, USAGE)),
  }
  Ok(())
}

fn main() -> ExitCode {
  let Some(args) = args() else {
    eprintln!("{USAGE}");
    return ExitCode::from(2);
  };
  match run(&args) {
    Ok(()) => ExitCode::SUCCESS,
    Err(problem) => {
      eprintln!("gvm: {}", problem.detail);
      ExitCode::FAILURE
    }
  }
}
