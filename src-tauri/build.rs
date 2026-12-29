use serde_json::Value;

/// The official Girovo's identifier (official/tauri.conf.json).
const OFFICIAL_ID: &str = "de.elnino0916.sooskasse-fints";

fn main() {
  let official = official_values();
  println!("cargo:rustc-env=GIROVO_BUILD={}", if official.is_some() { "official" } else { "source" });
  // For src/telemetry.rs, the only part of the shell that needs one of them.
  let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap());
  let telemetry = official.as_ref().map_or(Value::Null, |v| v["telemetry"].clone());
  std::fs::write(out.join("telemetry.json"), telemetry.to_string()).unwrap();
  identity(official.is_some());
  // The app's version as package.json has it (tauri.conf.json's comes from
  // there too), for src/edition.rs: Girovo, Girovo Nightly or Girovo Next.
  println!("cargo:rerun-if-changed=../package.json");
  let pkg = std::fs::read_to_string("../package.json").expect("package.json");
  let version = pkg.split("\"version\"").nth(1).and_then(|rest| rest.split('"').nth(1)).unwrap_or("0.0.0").to_string();
  println!("cargo:rustc-env=GIROVO_VERSION={version}");
  // The packages this build brings without a signature (scripts/build-modules.mjs
  // writes modules/seeds.json), for src/modules.rs: each by its manifest's
  // SHA-256, so the build takes exactly these unsigned and no other. None when
  // they are signed. The folder is a bundle resource, so it is there for
  // tauri-build even before the first packing.
  println!("cargo:rerun-if-changed=modules/seeds.json");
  std::fs::create_dir_all("modules").unwrap();
  let seeds: Value = std::fs::read_to_string("modules/seeds.json").ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
  let unsigned: Vec<&str> = seeds["modules"]
    .as_array()
    .map(|modules| modules.iter().filter(|m| m["signed"] != true).filter_map(|m| m["manifest"].as_str()).filter(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).collect())
    .unwrap_or_default();
  println!("cargo:rustc-env=GIROVO_SEED_PINS={}", unsigned.join(","));
  // The serial of the channel's module list this build was made with (the
  // same file): a copy takes no list from before its own build.
  println!("cargo:rustc-env=GIROVO_LIST_FLOOR={}", seeds["listFloor"].as_u64().unwrap_or(0));
  // The icons the program, its windows and tray carry: scripts/dist-desktop.mjs
  // swaps in src-tauri/icons-nightly for a nightly and src-tauri/icons-next for
  // a Next build, and tauri-build doesn't watch them itself, so a build with the other set must recompile.
  println!("cargo:rerun-if-changed=icons");
  println!("cargo:rerun-if-changed=icons-source");
  // girovo-update.exe (update-helper/, docs/updater-v2.md step 4): built here
  // so it is there before tauri-build looks for it (official/windows.conf.json
  // externalBin), into binaries/ under the name Tauri expects.
  // girovo-cert.exe (cert-helper/, docs/mt-media-code-signing.md) likewise:
  // the MT-Media certificate in and out of the machine's trust stores.
  // girovo-mcp (mcp-helper/, docs/girovo-api.md phase 3), on Windows and
  // Linux: the MCP server an AI assistant starts, a client of the Girovo API.
  let os = std::env::var("CARGO_CFG_TARGET_OS");
  // A source build has neither of the first two (no updates, no MT-Media
  // certificate), and its MCP helper has a name of its own.
  if os.as_deref() == Ok("windows") && official.is_some() {
    // The update program takes this one in as its own module.
    println!("cargo:rerun-if-changed=src/updater/shared.rs");
    build_helper("update-helper", "girovo-update", "girovo-update", "official");
    build_helper("cert-helper", "girovo-cert", "girovo-cert", "official");
  }
  if os.as_deref() == Ok("windows") || os.as_deref() == Ok("linux") {
    let (name, build) = if official.is_some() { ("girovo-mcp", "official") } else { ("eigener-build-mcp", "source") };
    build_helper("mcp-helper", "girovo-mcp", name, build);
  }
  // Girovo's own manifest: Tauri's plus the supported Windows versions (windows-app-manifest.xml).
  let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("windows-app-manifest.xml"));
  tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows)).expect("failed to run tauri-build");
}

/// The official values, or None for a source build: scripts/official.ts's rule,
/// from the same three sources. Never prints a value.
fn official_values() -> Option<Value> {
  for name in ["GIROVO_SOURCE_BUILD", "GIROVO_OFFICIAL_JSON", "GIROVO_REQUIRE_OFFICIAL", "GITHUB_ACTIONS", "GITHUB_REPOSITORY"] {
    println!("cargo:rerun-if-env-changed={name}");
  }
  let env = |name: &str| std::env::var(name).unwrap_or_default();
  let file = std::path::Path::new("../official.json");
  // Only while it is there: a watched path that does not exist reruns this script on every build.
  if file.exists() {
    println!("cargo:rerun-if-changed=../official.json");
  }
  let text = if env("GIROVO_SOURCE_BUILD") == "1" {
    None
  } else if !env("GIROVO_OFFICIAL_JSON").trim().is_empty() {
    Some(env("GIROVO_OFFICIAL_JSON"))
  } else {
    std::fs::read_to_string(file).ok()
  };
  let required = env("GIROVO_REQUIRE_OFFICIAL") == "1" || (env("GITHUB_ACTIONS") == "true" && env("GITHUB_REPOSITORY") == "elNino0916/Girovo");
  let Some(text) = text else {
    assert!(!required, "this has to be the official Girovo, and its values are missing: official.json, or the secret GIROVO_OFFICIAL_JSON (docs/source-builds.md)");
    return None;
  };
  let values: Value = serde_json::from_str(&text).unwrap_or_else(|_| panic!("the official values are not valid JSON"));
  for path in ["/productId", "/brandfetchClientId", "/telemetry/endpoint", "/telemetry/key"] {
    let given = values.pointer(path).and_then(Value::as_str).is_some_and(|v| !v.trim().is_empty());
    assert!(given, "the official values lack {path}");
  }
  Some(values)
}

/// The app's identity must fit the build. tauri.conf.json has a source
/// build's; scripts/dist-desktop.mjs lays official/*.conf.json over it, which
/// arrives here as TAURI_CONFIG. An official build without them (cargo test,
/// cargo check) gets them here, for tauri-build and generate_context!.
fn identity(official: bool) {
  println!("cargo:rerun-if-changed=official");
  let given: Value = std::env::var("TAURI_CONFIG").ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
  let girovo = given["identifier"] == OFFICIAL_ID;
  assert!(official || !girovo, "a source build cannot carry Girovo's identity (docs/source-builds.md)");
  if !official || girovo {
    return;
  }
  let mut config = given;
  let os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
  for file in ["tauri".to_string(), os] {
    if let Ok(text) = std::fs::read_to_string(format!("official/{file}.conf.json")) {
      merge(&mut config, serde_json::from_str(&text).expect("official/*.conf.json"));
    }
  }
  // SAFETY: a build script's only thread.
  unsafe { std::env::set_var("TAURI_CONFIG", config.to_string()) };
  println!("cargo:rustc-env=TAURI_CONFIG={config}");
}

/// Tauri's way to lay one configuration over another (JSON Merge Patch).
fn merge(into: &mut Value, from: Value) {
  let Value::Object(from) = from else {
    *into = from;
    return;
  };
  if !into.is_object() {
    *into = Value::Object(Default::default());
  }
  for (key, value) in from {
    merge(&mut into[key], value);
  }
}

/// Builds one of the small helper crates (update-helper/, cert-helper/,
/// mcp-helper/) in release (its own target folder, so this build's lock is not
/// in the way) and copies it to binaries/<name>-<target>(.exe), the name Tauri
/// expects. `build` (official or source) is what the helper itself goes by.
fn build_helper(dir: &str, exe: &str, name: &str, build: &str) {
  let root = std::path::PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap());
  // Only what the helper has: Cargo counts a watched path that does not exist
  // as changed, which reran this script (and rebuilt Girovo) on every build.
  for watched in ["src", "fonts", "Cargo.toml", "Cargo.lock", "app.manifest", "build.rs", "MT-Media-CodeSigning.cer"] {
    if root.join(dir).join(watched).exists() {
      println!("cargo:rerun-if-changed={dir}/{watched}");
    }
  }
  let helper = root.join(dir);
  let target = std::env::var("TARGET").unwrap();
  let cargo = std::env::var("CARGO").unwrap_or_else(|_| "cargo".into());
  let status = std::process::Command::new(cargo)
    .args(["build", "--release", "--target", &target, "--manifest-path"])
    .arg(helper.join("Cargo.toml"))
    .arg("--target-dir")
    .arg(helper.join("target"))
    // The outer build's flags are for the app, not for this.
    .env_remove("CARGO_ENCODED_RUSTFLAGS")
    .env_remove("RUSTFLAGS")
    .env_remove("CARGO_TARGET_DIR")
    .env("GIROVO_BUILD", build)
    .status()
    .unwrap_or_else(|e| panic!("cargo for {dir}: {e}"));
  assert!(status.success(), "{dir} did not build");
  let suffix = if target.contains("windows") { ".exe" } else { "" };
  let built = helper.join("target").join(&target).join("release").join(format!("{exe}{suffix}"));
  let out = root.join("binaries");
  std::fs::create_dir_all(&out).unwrap();
  let to = out.join(format!("{name}-{target}{suffix}"));
  // Only when it changed: an unchanged copy keeps tauri-build from rebuilding the app.
  let same = std::fs::read(&built).ok() == std::fs::read(&to).ok();
  if !same {
    std::fs::copy(&built, &to).unwrap_or_else(|e| panic!("copy {exe}{suffix}: {e}"));
  }
}
