# Updater 2: signed manifests on girovo.de

Status: plan, 2026-11-07, for 6.0.2 (branch `nightly`). The owner's picks are
in the "Decisions" section; this page says how they fit together and in what
order they are built. `docs/tauri-updater.md` describes the updater as it is.

## Why

Today the desktop app and the GitHub APK ask `api.github.com` themselves:

- GitHub allows 60 unauthenticated requests an hour per public IP, shared by
  every device at home; a 304 still counts (measured 2026-11-07).
- Clients order versions by parsing their names, so renaming nightlies
  stranded old copies until a bridge release (6.0.0-preview.202611071208).
- The only check of a download is GitHub's own SHA-256: whoever controls the
  GitHub account or the download host controls the update.
- There is no way to install an update from a file, and the install window is
  Girovo.exe itself on WebView2, so a broken app can't update itself.

## Decisions (owner, 2026-11-07)

| Question | Pick |
|---|---|
| Scope for 6.0.2 | manifest on girovo.de, install from a file, a small update helper (the model stays in the installer for now) |
| Signing | Girovo's own Ed25519 keys: the stable key on the owner's PC, password-protected, in the keys folder beside the Android keystore; nightlies with a separate key as a GitHub Actions secret |
| Manifest source | girovo.de's Worker builds it |
| Controls | a halt switch and staged rollout, in Cloudflare KV (editable in the dashboard, also from a phone) |
| Install from a file | older versions allowed too (rollback), with a warning |
| Staged rollout and manual checks | a setting like Windows' "Erhalte die neuesten Updates, sobald sie verfügbar sind": on, the device skips the rollout wait; off, every check waits for its bucket |

## How it fits together

```
release (CI or local)                 girovo.de Worker                   app
─────────────────────                 ────────────────                   ───
girovo-update.json  ─┐                 /updates/v1/stable.json            reads girovo.de first,
girovo-update.json.sig├─ release ──►   /updates/v1/nightly.json  ──────►  checks the signature,
Setup.exe, AppImage… ─┘   assets       (+ KV: halted, rollout %)          orders by build number,
                                                                          falls back to GitHub's API
```

### 1. The release manifest (`girovo-update.json`)

One per release, uploaded as a release asset beside the files it describes,
with a detached Ed25519 signature `girovo-update.json.sig`:

- `version` (display only), `build` (one increasing number, Android's
  versionCode scheme times 10000 plus a nightly counter, so 6.0.2 > every
  6.0.2-nightly > 6.0.1), `channel` (`stable` | `nightly`), `published`
- `files`: for each file its name, kind (`setup` | `appimage` | `deb` |
  `apk`), size, SHA-256, URL, and the blockmap's URL and SHA-256
- `updater` (from 7.2 on, optional): name, size, SHA-256 and URL of the
  release's own update program (section 4). A field of its own, never one of
  `files`: 7.1 and older refuse a manifest with a file they do not know there,
  and pass over a field they do not know
- `minimum`: the oldest Windows / Android version it runs on
- `notes`: the release notes' first lines, German and English

`scripts/update-manifest.mjs` writes it from the release folder;
`scripts/sign-update.mjs` signs it. The stable key file is encrypted
(scrypt + AES-256-GCM, @noble); signing asks for its password in a terminal,
which only the owner types. Nightlies are signed in `nightly.yml` with the
nightly key from the Actions secret `GIROVO_NIGHTLY_SIGNING_KEY`.

Both public keys are built into the app. A stable manifest must carry the
stable key's signature; the Nightly channel accepts either.

### 2. The Worker (`girovo-website/src/worker.ts`)

No GitHub token and no API calls:

- stable: `github.com/elNino0916/Girovo/releases/latest` redirects to the
  newest stable tag;
- nightly: `github.com/elNino0916/Girovo/releases.atom` lists the ten newest
  releases, pre-releases included;
- per tag it fetches `releases/download/<tag>/girovo-update.json` and `.sig`
  (downloads, not the API).

It answers `/updates/v1/<channel>.json` with the newest signed manifest of
that channel, bytes and signature unchanged, plus the controls from KV
(`update-controls`: `{"halted": [...], "rollout": {"6.0.3": 20}}`). Halted
versions are skipped (the one before is offered). Responses are cached for a
few minutes and carry an ETag; invalid KV JSON keeps the last good value.

### 3. The clients (desktop Rust updater, GitHub APK)

- Check `girovo.de/updates/v1/<channel>.json` (ETag), verify the signature
  with the built-in key, compare `build`, not version names.
- Staged rollout: a random installation ID (its own pref, not telemetry's)
  hashed with the version gives a bucket 0–99; the update is offered when the
  bucket is below the percentage, or when "Updates sofort erhalten" is on.
- Every download is checked against the signed SHA-256 (the blockmap too).
- girovo.de unreachable: fall back to today's GitHub API path, and still
  require the signed manifest asset when the release has one. GitHub knows
  nothing of a halt or a staged rollout, so the desktop updater notes after
  every good answer from girovo.de (200 or 304) what it was offered there,
  per channel (`fints.updates.listed`: the build number and the time, plus
  `downSince`, the first failed ask since that answer), and during an outage
  offers GitHub's release only up to that build. A newer one waits ("nothing
  new for now": what was on offer, downloaded or not, stays) until girovo.de
  answers again, or until the outage this copy has seen is 72 hours old, so a
  girovo.de that stays away strands nobody. The 72 hours run from the first
  failed ask, not from the last answer: a copy opened after a long break
  during an outage waits too. A copy that never reached girovo.de takes
  GitHub's release as before. The GitHub APK reads the same note the same way
  (`mobile/updates/update-logic.cjs`).
- No bridge release is needed: older copies find 6.0.2 through GitHub's API,
  and from 6.0.2 on they read girovo.de.

### 4. The update helper (`girovo-update.exe`, Windows)

A small Rust program with a plain Win32 window (no WebView2), shipped beside
Girovo.exe and copied to `%TEMP%` before use. Girovo hands it the installer,
its signed SHA-256 and the arguments, then quits; the helper waits for the
exit, checks the file again, runs the installer with progress, and starts
Girovo. It replaces today's install window (`install_window.rs`).

**The new release's own program does the installing** (7.2). Girovo downloads
`updater` along with the installer and starts it in place of the installed one,
so a fix to the update program helps the very update that brings it. The order
when Girovo quits (`updater/mod.rs` `hand_over`): the downloaded one, checked
against its signed hash; the installed one; the installer without either. It
moves on when one is missing, changed, does not start or ends at once. The way
back to an older release and a `.girovoupdate` go with the installed one (for
the bundle unless the download is there already).

**The arguments are a contract.** An older Girovo starts a newer program, so
`Plan::parse` in `update-helper/src/main.rs` must read what every Girovo since
7.1 passes. Never rename, drop or repurpose an argument; a new one takes a
value and is optional; an unknown one is passed over. The test
`girovo_7_1_can_start_every_later_copy` holds 7.1's list and never changes.

**The file is held.** From the hash check until the program has started, the
installer and the downloaded update program stay open so that nobody can write
to, move or delete them (`updater/shared.rs` `LockedFile`, used by both programs).

**A slow installer is waited for.** After 15 minutes the window says "Die
Installation läuft noch …" and can be closed; the program waits on either way,
then starts Girovo.

**The log** is `%LOCALAPPDATA%\sooskasse-fints-updater\update-log.txt`: download,
handover, installer, result, with times in UTC, versions and codes. No paths,
addresses or account data, 64 KB at most. "Details" in the update window opens
it after a failure.

### 5. Install from a file (Windows)

Einstellungen → Updates → "Update aus Datei installieren …" or dropping a
Setup.exe on the window. Girovo accepts the file when its SHA-256 is listed in
a signed release manifest (fetched from girovo.de, or from GitHub when
offline from girovo.de), older versions included after a warning that data a
newer version wrote may not open. The helper installs it.

A `.girovoupdate` needs no connection at all. It is a plain ZIP with stored
entries, holding the release's `girovo-update.json`, its signature and its
Setup.exe (`src-tauri/src/updater/bundle.rs`). Girovo checks the signature
against the keys built into the app and the installer against the signed
manifest, then installs through the same path. Nothing in the bundle is
believed unless the signature covers it. There is no such file on the release
page: "Als Datei speichern" in the update dialog downloads the update and
makes one. Opening one by double-click only checks it and shows the dialog;
installing still takes a yes. Windows only: an APK is signed by its own key.

### 6. Interrupted downloads

When the connection goes during a download of the whole installer,
`<name>.partial` stays, also across a restart, and the next try asks for the
rest with a Range request, hashing what is there first. A server that sends the
whole file, a wrong hash or a partial as long as the installer means starting
over. Cancelling deletes it, a check deletes other versions' partials. A
differential download is put together in `<name>.diff.partial`, which has its
full length from the start: it is never continued, only planned anew. If going
on with a partial costs less than the differential download, it goes on.

## Releasing with it

- **Nightlies:** `nightly.yml` (on main) builds and signs the manifest in its
  publish job when the branch has `scripts/sign-update.mjs`, then checks the
  signature before the checksums; it uploads both with the other files.
- **Stable releases:** GitHub does it (docs/release-on-github.md): the release
  run signs the manifest with a copy of the stable key and makes the draft. By
  hand, after the files are collected in `dist/release-X/`:

  ```
  node scripts/update-manifest.mjs dist/release-X --version X --notes dist/release-X/release-notes-X.md
  node scripts/sign-update.mjs sign dist/release-X/girovo-update.json --key "C:/Users/ninob/Desktop/Codes  - Keys/Girovo Updates/girovo-update-stable.key"
  node scripts/sign-update.mjs verify dist/release-X/girovo-update.json
  ```

  The owner types the key's password. `girovo-update.json` and its `.sig` go
  into the release with the other files (and into SHA256SUMS.txt).
- **The update program:** `update-manifest.mjs` cuts the signed
  `girovo-update.exe` out of the Setup.exe and writes it beside it as
  `Girovo-X-Updater.exe`, so it needs the final, signed installer in the folder.
  Upload it with the release: nine files now. `nightly.yml` uploads all of
  `out/`, so nothing changed there. When the script does not find it, it warns
  and the manifest has no `updater`: the installed program does the update.
- **Halting or staging a release:** edit the KV entry `update-controls` of
  girovo.de's Worker (Cloudflare dashboard → Storage & Databases → KV →
  `girovo-updates`), e.g. `{"halted": ["6.0.3"], "rollout": {"6.0.4": 20}}`.
  A change reaches every app within about six minutes (one minute in KV, five
  in the Worker's cache).

## Order of work

1. Manifest format, `update-manifest.mjs`, `sign-update.mjs`, the keys
   (owner types the stable password), signing in `nightly.yml`.
2. The Worker endpoint and the KV namespace (`update-controls`).
3. The desktop updater on the manifest: signature, build numbers, rollout,
   the setting, the fallback; then the GitHub APK.
4. The update helper.
5. Install from a file.

Each step lands on `nightly` and goes out as a 6.0.2 nightly when it works.

## State

- **1 and 2** live since 2026-11-07: nightlies sign their manifest in CI,
  girovo.de serves it, KV `update-controls` holds the switches.
- **3** built 2026-11-07: `src-tauri/src/updater/trust.rs` (the Rust copy of
  update-trust.ts, tested against the same numbers, buckets and a signature
  made in Node), `engine.rs` asks girovo.de first and offers only signed
  manifests (GitHub's API as the fallback, with the release's signed
  manifest), orders by build number, applies the rollout with a random
  installation id (`fints.updates.installId`) and the switch
  `fints.updates.early` (Einstellungen → Über Girovo → "Neueste Updates sofort
  erhalten"); the GitHub APK does the same in `mobile/bridges/updates.ts`
  with `?kind=apk`. An ignored test asks the real girovo.de:
  `cargo test --lib live_girovo_de -- --ignored`.
- **4** built 2026-11-07: `src-tauri/update-helper/` (crate `girovo-update`,
  plain Win32, ~240 KB, embedded manifest for Common Controls 6 and
  per-monitor DPI; `--quiet` runs without a window for the tests).
  `src-tauri/build.rs` builds it in release into `binaries/` (gitignored) and
  `official/windows.conf.json` ships it beside Girovo.exe. At exit
  `updater/mod.rs` hands the install to a copy in `%TEMP%\girovo-update\`
  (`updater/helper.rs`) with the installer's signed hash; without the helper
  (debug, Linux) the installer starts from the app with the install window,
  as before. The helper's window stays at least 10 s and starts Girovo only
  after it has closed: it drops `/R` and `--force-run` from the installer's
  arguments and starts the app itself with what `/ARGS` had (`--updated`).
  Its window since 7.1 (2026-12-25; DESIGN.md "The Update Window"):
  `src/motion.rs` says when what moves (tested without a window),
  `src/card.rs` draws it with GDI+ in Girovo's font (`fonts/make.py` cuts the
  two files), `src/main.rs` holds the window. A debug build draws any moment
  into a picture: `--snapshot out.bmp --light --at 6 [--failed] [--calm]
  [--dpi 144]` and the usual arguments.
- **5** built 2026-11-07: Einstellungen → Über Girovo → "Update aus Datei
  installieren" (the installed Windows app) or a `Girovo-*-Setup.exe` dropped
  on the window. `check_file` hashes it and looks for it in girovo.de's
  listings, else in the signed manifest its name points to on GitHub; an
  older release is allowed with a warning (FileUpdateDialog), anything else
  refused. `install_file` installs it through the normal `install()` and the
  helper. A `.girovoupdate` is opened the same three ways and by double-click
  (`bundle.fileAssociations`, `lib.rs`'s single-instance callback); its
  installer is unpacked to `from-bundle/<round>/` under the download folder,
  where `clear_cache` does not reach, and goes when the dialog closes or at
  the next start.
