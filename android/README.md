# Girovo for Android

The Android app is Girovo's own page and Girovo's own server code, on the
phone. Nothing about a session leaves the phone except the FinTS messages to
the bank — the same promise the desktop app makes.

- **The page** is the app's Next.js page, exported ahead of time for the phone
  (`GIROVO_TARGET=android`, `next.config.ts`) and shown in the app's WebView.
- **The server** is the desktop server's route handlers (`app/api/**/route.ts`),
  unchanged, bundled for the WebView by `scripts/build-mobile.mjs` into
  `mobile-runtime.js`. The page's `fetch('/api/…')` is answered inside the page
  (`mobile/server`), and requests to the bank leave through Android's own HTTPS
  stack (`HttpPlugin.java`), which the WebView's CORS rules do not bind.
- **Node's modules** the handlers import are replaced at bundle time
  (`mobile/shims`): `node:fs` by a file tree in memory written through to the
  app's private storage, `node:crypto` by the audited @noble libraries (sealing
  exactly what Node seals — `mobile/shims/crypto.test.ts`). The category
  guess is the one module swapped for another engine: the desktop's e5
  (`lib/category-model.ts`) becomes Gemini Nano through AICore
  (`mobile/server/categories.ts`, `NanoPlugin.java`).
- **What the desktop shell gives the page** — saving a file, a PDF — the
  runtime gives it under the same names (`mobile/bridges`), the Android way:
  the system's "save to" picker, Android's print dialog ("Save as PDF").
- **What only a phone has** — the back gesture, Material You, fingerprint
  login, the share sheet — is in `mobile/bridges` and the plugins here.

```
app/, components/, lib/        the app — the same files as the desktop's
app/android.css                Material 3 Expressive for <html data-platform="android"> only
mobile/runtime.ts              what the Android page loads before the app
  server/                      the route handlers in the page, the fetch router
  shims/                       node:fs, node:crypto, … for the WebView
  bridges/                     files, PDFs, back, Material You, ripple, fingerprint,
                               Gemini Nano's status and progress, updates
android/                       the Capacitor project
  app/src/main/java/…/girovo/  HttpPlugin, DevicePlugin (+ DeviceIntegrity: key attestation, signer), BiometricPlugin
  app/src/gms/…                Play and GitHub builds: Google's code scanner, document scanner, text recognition, Gemini Nano
  app/src/fdroid/…             F-Droid build: ZXing's scanner; no document scanner, text recognition or Nano
  app/src/github/…             UpdaterPlugin: APK updates from GitHub
  app/src/play/…               UpdaterPlugin: Google Play's in-app update
scripts/build-android.mjs      the whole build
scripts/build-m3e-css.mjs      the M3 Expressive springs in app/material.css
```

### Material 3 Expressive

The look is Material 3 Expressive with the values of Compose's material3
token sources (androidx), not an imitation of them: the expressive motion
scheme's springs, the corner scale, the type scale with its emphasized
styles, and the specs of the flexible navigation bar, buttons and their press
shapes, connected button groups, filter chips, outlined text fields, the
switch, menus, dialogs, bottom sheets, the snackbar, the loading indicator
and the wavy progress indicator. They are applied by `app/android.css` to
Girovo's own components, which the desktop shares — `components/ui/` gives
the stylesheet its hooks (`data-size`, `data-segmented`, `data-field`, …).

The colours are the phone's: on Android 14 and later the roles it publishes
(`system_primary_light`, `system_surface_container_high_dark`, …) as they are,
on Android 12 and 13 roles made from its tonal palettes.

## Build

Needs Node, and Android Studio (or the Android SDK with a JDK 21+). The SDK
packages the project names are fetched by Gradle on the first build.

```bash
npm run android
```

builds a debug APK of the GitHub flavour and installs it on the connected
phone or emulator (`adb`). The steps:

1. `GIROVO_TARGET=android next build` exports the page into `.next-android/`
2. `scripts/build-mobile.mjs` writes `mobile-runtime.js` beside it
3. `npx cap sync android` copies both into the Android project
4. Gradle builds the app

`node scripts/build-android.mjs --web-only` stops after step 3, for Android
Studio to build and run from there. `--flavor play` builds the Google Play
flavour.

Gradle runs on Android Studio's own JDK (`jbr`) unless `JAVA_HOME` says
otherwise. Since 5.9.0 the Android Gradle plugin is 9.4 on Gradle 9.8
(AGP 9.4 needs Gradle 9.6 or later; the wrapper pins the distribution's
SHA-256).

### The Android look in a browser

```bash
npm run android:preview
```

serves the Android build of the page at <http://localhost:3100>. With the
design preview (`/design-preview`) and the browser at phone width it shows the
Material 3 Expressive layer on the preview's mock data. Material You's colours come from
the phone; in the browser the page shows Girovo's palette unless a palette is
injected (`mobile/bridges/material-you.ts` writes the stylesheet the phone uses).

### Inside the running app

A debug build's WebView can be inspected from Chrome on the computer:
`chrome://inspect` lists it while the phone is connected over `adb`.

### Runtime integrity

At start, `RuntimeIntegrity.java` reads `/proc/self/mountinfo`, the hosts
file's metadata, the names of what is loaded into its own process
(`/proc/self/maps`), a fixed set of root-interface path metadata, `su` and
the root tools' own programs in every `PATH` folder, the SELinux mode and
exact manager-package queries, all from Girovo's own process. It never
executes a root binary, requests root, reads the manager's private files or
inventories apps. The mount-table read is bounded to 256 KiB. The manifest
declares only the nine manager packages being queried (KernelSU, KernelSU
Next, SukiSU Ultra, Magisk, Magisk Alpha, Kitsune, APatch, SuperSU, LSPosed).

Each check returns `found`, `nothing seen` or `unavailable`, with a bounded
explanation. `EACCES`/`EPERM`, failed reads and incomplete mount tables are
unavailable, not clean. A negative package query is scoped to the current
profile and declared query. A missing path is scoped to the app's own view.
These local probes cannot prove the absence of root on a modified kernel.

Any `found` result of the system checks overrides even a verified, locked
boot in `lib/device-integrity.ts` (`strongSigns`): the device is `modified`,
the settings row shows the red cross, the login warns, and the existing
storage refusal applies. These are `mounts`, `hosts`, the `su` paths, and
since November 2026:

- `tools`: `su`, `magisk`, `resetprop`, `magiskpolicy`, `supolicy`, `ksud` or
  `apd` in a folder a shell searches. A folder the app may not look into
  counts as nothing.
- `maps`: code of a root framework in Girovo's own process (Zygisk, Magisk,
  LSPosed, Xposed, Riru, Frida, Substrate, anything loaded from `/data/adb`).
  That is the hook that would read a PIN as it is typed. Only a mapping's own
  name is matched, never the folders above it: an installed app's folder ends
  in random letters, and the system has `libvndksupport.so`.
- `selinux`: the kernel enforces no access rules. On an enforcing phone the
  app is refused the answer, which is the normal `unavailable`.

Some signs prove nothing alone (`weakSigns`): a root manager app (it is an
app, and runs without root), memory mounted over an app folder (`covers`: a
module hides a preinstalled app that way, and it gives no app root),
Samsung's Knox bit, and an attestation key Google has revoked. One of them
never makes a phone `modified`. Two of different kinds do, where one is a
root tool's (`modifiedByPair`): a manager app or a cover, beside each other
or beside the Knox bit or a revoked key. The Knox bit beside a revoked key is
no such pair; a second-hand Galaxy back on Samsung's system can have both. A
tmpfs over `bin` or `lib` folders is a finding by itself, as before. The
keys a system is signed with (`Build.TAGS`) are only logged: the emulator's
Play image is `user` with `dev-keys`.

A manager app, alone beside an attestation that passes, makes the phone
`inconclusive` (`doubtSigns`): its boot is proven, and what runs on it now
is not. That is neither a verified phone nor a modified one. Girovo handles
it as a phone that cannot prove itself: nothing is kept until the user
allows it, no PIN goes behind the fingerprint, and the login shows no red
warning. `docs/integrity-verdicts.md` has the three answers, the other ways
to handle this one, and what each costs.

A cover alone changes no verdict yet. No stock phone is known to mount
memory over an app folder, and none is proven not to; a wrong guess would
mark a whole model line, as the overlay rule did with HyperOS. It is logged
(`covers` in the `GirovoIntegrity` lines), and can join `doubtSigns` once
logs from stock phones show it never appears there.

An overlay over a system partition counts only when a root tool made it: its
source names one (KSU, Magisk, APatch), a layer lies in writable storage or
memory (`/data`, `/debug_ramdisk`, `/sbin`, `/dev`, `/mnt` …), or it has a
writable upper layer. Phone makers overlay their own read-only partitions —
Xiaomi's HyperOS mounts its `mi_ext` partition at `/mnt/vendor/mi_ext` and
stacks it onto `/product`, OPPO and OnePlus their `my_*` partitions — so a
layer under `/mnt/vendor`, where vendor init mounts the maker's partitions,
is the maker's. Every stock HyperOS phone read as rooted (and so could not
use fingerprint login) until 5.14.1; 5.9.1 had only allowed `/mi_ext` at the
root, which no phone uses.
Likewise a writable ext4 or EROFS mount counts only on a partition root or
its `bin`/`lib` folders, not on vendor firmware or persist folders.
Debug builds cannot bypass storage refusal for a modified device. The debug
exception for an emulator with unknown attestation and no finding remains.
The new runtime probe is read-only; the pre-existing boot-attestation check
still creates and deletes its temporary AndroidKeyStore key.

The native `GirovoIntegrity` log tag reports the app PID/UID, each check and
the attested boot, in release builds too. It contains no banking data or
hosts-file content:

```bash
adb logcat -d -s GirovoIntegrity:I '*:S'
```

On the owner's SM-S948B (Android 17, 21 October 2026), the signed release ran
as UID 10453 in `untrusted_app_34`. It found three tmpfs covers over
`/product/app/YouTube` and `me.weishu.kernelsu`, despite hardware attestation
reporting `boot=verified locked=true`. In that app's view, hosts had normal
metadata and `su` was absent; `/data/adb/ksu/bin/ksud` returned permission
denied and was correctly reported as unavailable. ADB's privileged view
must not be substituted for these app-process results.

That phone is rooted through a kernel exploit, without unlocking the
bootloader, so its attestation is true. A manager app and a cover are the
two weak signs that now read as `modified` together.

### Forged attestation

Root tools answer the attestation themselves, with a leaked key, and report
a locked, verified boot on a phone that has neither. Two things are held
against that, both on the phone:

- Google's list of revoked attestation keys, as a copy inside the app
  (`res/raw/attestation_revoked.txt`, 2,222 serial numbers in November 2026).
  `DeviceIntegrity.java` looks up every certificate of the chain
  (`RevokedKeys.java`). A listed key makes the phone `unknown`: it can prove
  nothing. It does not make it `modified`, because factory keys are shared by
  a batch of phones and a revoked batch has honest phones in it. The phone
  asks Google nothing. The copy is as old as the release, so refresh it
  before one with

  ```bash
  npm run android:revoked
  ```

  and commit the file. A release build warns when the copy is older than 45
  days. Serials are matched as Google lists them, in lowercase hex. Close to
  half the entries are digits only and look decimal; Google's documentation
  says they are hex as well ("in base 16, not base 10").
- What the system says of itself (`system` in the facts). The boot state in
  `ro.boot.verifiedbootstate` and `ro.boot.vbmeta.device_state` comes from
  the bootloader, as the attested record does. Where the attestation reads
  locked or verified and the properties say unlocked, orange, yellow or red,
  the phone is `modified`. So is a system that is not a `user` build, or is
  debuggable (not in a debug build of Girovo, which runs on the emulator). A
  phone that leaves a property out says nothing.

### What the check cannot see

Everything above is read on the phone that is being judged. On 24 November
2026 the same SM-S948B was rooted again through a kernel exploit (KernelSU
loaded into the running kernel), with no modules installed. Read over adb
from the running app's own process (UID 10460, `untrusted_app_34`):

- the attestation was true (locked, verified), and every property was clean
  (`user`, `release-keys`, green, locked, Knox bit 0);
- its mount table had no tmpfs, overlay or module mount in a system partition;
- its 4,209 mappings held no root framework;
- KernelSU showed `su` to root only, and kept its kernel module out of
  `/sys/module`;
- the phone's policy refuses an app `/sys/fs/selinux` (so it cannot ask
  whether the `ksu` domain exists, which it does), `/data/adb`, and
  `ro.debuggable`. The build and boot properties it may read.

All that was left in the app's view was the manager app. That is one weak
sign: no proof of root, so the phone is not `modified`, and reason enough
not to call it verified, so it reads as `inconclusive`. With the manager app
removed it would read as `trusted`, and nothing on the phone would say
otherwise.
A verdict made off the phone (Play Integrity, read on a server) reaches
further against forged attestations, and a kernel exploit on a locked phone
can pass that one too.

## Release builds

A release needs the official values ([docs/source-builds.md](../docs/source-builds.md)):
`npm run android:release` stops without them. Any other build without them is
a source build, `local.eigenerbuild.android`, called "Eigener Build", and
installs beside Girovo.

Stable releases are built and signed on GitHub, with a copy of this key
(docs/release-on-github.md). What follows is the way on your own PC.

A release is signed with your own upload key. Create it once and keep it
safe — Google Play and every installed GitHub APK are tied to it:

```bash
keytool -genkeypair -v -keystore girovo-upload.jks -alias girovo -keyalg RSA -keysize 4096 -validity 10000
```

and put `android/keystore.properties` (never committed) beside this file:

```properties
storeFile=../girovo-upload.jks
storePassword=…
keyAlias=girovo
keyPassword=…
```

Then

```bash
npm run android:revoked
npm run android:release
```

The first refreshes the list of revoked attestation keys the app ships
(Runtime integrity, above); commit it with the release. The second writes
the releases to `dist/`:

| File | Where it goes |
|------|---------------|
| `Girovo-<version>-android.apk` | GitHub release, beside `Setup.exe`. arm64-v8a, every current phone. The name is what the app's updater looks for. |
| `Girovo-<version>-fdroid.apk` | Girovo's F-Droid repository (`npm run android:fdroid-repo`, below); not the release page, where Obtainium would have to choose between two APKs. The F-Droid build, arm64-v8a. |
| `Girovo-<version>-play.aab` | GitHub release. From there `google-play.yml` brings a stable release to Google Play once it is approved (docs/store-releases.md); previews go to the Play Console by hand. Play serves each device its own ABI. |

The version is `package.json`'s; the version code counts it as `MMmmpp × 10`
(5.2.2 → 502020), so every release is higher than the last.

A preview of a release (a GitHub pre-release, for the app's "6.0-Vorschau"
update channel) is versioned `X.Y.Z-preview.N`, N from 1 to 99. Its code sits
just below the release's: the release's code − 100 + N, so 6.0.0-preview.3 →
599903 — above every 5.x, each preview above the one before, and 6.0.0
(600000) above all of them. Name every preview `preview.N` and keep counting
up: an `rc.1` after `preview.12` would get a lower code, which Android refuses
to install over it, so `app/build.gradle` refuses every other pre-release
name. CI's development builds (`-dev.<run>`) count as the version they are
numbered after. Previews go to the GitHub release page (as pre-releases) and
Play's closed testing track only — never into the F-Droid repository, which
hands the highest code to everyone.

Since 5.8.0 a release is shrunk and obfuscated by R8 (`minifyEnabled`,
`shrinkResources`; Play flagged 5.7.0's 1 % obfuscation). The plugins the
page calls keep their names through Capacitor's own keep rules for
`@CapacitorPlugin` classes; `app/proguard-rules.pro` keeps line numbers for
Play's crash reports, and Play receives the mapping inside the bundle. A new
plugin needs nothing extra as long as it is a `@CapacitorPlugin`; anything
reached by reflection or by name from elsewhere needs a `-keep` rule there. A
debug build is not minified — test a release build on a phone after such a
change (`build-android.mjs --release`, then `adb install -r`).

AGP 9 reads keep rules strictly by default: `-keep class X` no longer keeps
X's default constructor. The libraries' own rules predate that — ML Kit's
component registrars lost theirs and the code scanner and Gemini Nano
failed (`NoSuchMethodException … Registrar.<init>`, NanoPlugin's variants a
NullPointerException) — so `gradle.properties` sets
`android.r8.strictFullModeForKeepRules=false`. `EdgeToEdge`, and the names of
its parameter types, are kept so Play's scan still sees the
`EdgeToEdge.enable()` call; renamed, Play reported the app as not edge to
edge. Look for both in `adb logcat` / `dexdump` after a toolchain update.

## Distribution

The app ID is `de.elnino0916.android.girovo` in every flavour. It can never
change on Google Play.

### GitHub (the `github` flavour)

The app checks the repository's latest release at start and every six hours
(Sitzung → Updates can turn that off), with the same rules as the desktop
(`mobile/updates/update-logic.cjs`). It downloads `Girovo-<version>-android.apk`,
keeps it only when its size and SHA-256 are what GitHub published for it, and
hands it to Android's installer — which refuses it unless it is signed with
the same key as the installed app. The first time, Android asks to allow
Girovo to install apps (`REQUEST_INSTALL_PACKAGES`, in this flavour only).

Einstellungen → Update-Kanal (this flavour and the desktop app only) switches
to "6.0-Vorschau": the app then reads the list of releases and offers the
highest version above the installed one, pre-releases included. Back on
"Stabil" it waits for the next stable release above the installed version —
Android installs no older version over a newer one.

### F-Droid (the `fdroid` flavour)

The GitHub build without Google Play services, signed with the GitHub APK's
key and served by Girovo's own F-Droid repository, https://girovo.de/fdroid/repo
(since 5.16.0). IzzyOnDroid turns down apps written in part with generative
AI, and F-Droid's own repository builds from source and signs with its own
key; neither carries Girovo (2026-11-02).

- **No Google Play services.** The one Google library inside is LiteRT-LM
  (Apache 2.0, open source, prebuilt by Google), which runs Girovo AI's own
  model on the phone (`GemmaPlugin`, since 7.0.0). ML Kit's plugins live in `app/src/gms` (Play and
  GitHub builds); `app/src/fdroid` has its own of the same names. "GiroCode
  scannen" is ZXing's camera screen (`zxing-android-embedded`, Apache 2.0),
  which asks for the camera permission itself. The document scanner is
  "unavailable", so the page opens the system's picker. Text recognition is
  "unavailable" too, and the page reads an invoice with Tesseract — the
  desktop's offline reader — whose files `scripts/build-android.mjs` copies
  into this flavour's assets alone (Android's packaging unpacks the `.gz`
  language files and drops the suffix, so the page asks for them unpacked).
  Gemini Nano is "unsupported": the keyword rules sort the categories.
- **No updater.** The repository brings the updates; a repository's app must
  not install code past it. No `REQUEST_INSTALL_PACKAGES`.
- **Free.** Girovo Plus is the Play build's; its `PlusPlugin` answers "free".
- **Anti-features, declared:** error reports always go to the developer's
  server (Tracking, owner's choice, 2026-11-02), and company logos come from
  Brandfetch after a yes (NonFreeNet).
- **Metadata:** the texts, pictures and each version's changelog
  (`changelogs/<versionCode>.txt`, at most 500 bytes, in the tagged commit) are
  in `fastlane/metadata/android`; categories, links, anti-features and the one
  APK signing key the repository accepts in
  `fdroid/metadata/de.elnino0916.android.girovo.yml`.

`npm run android:release` builds it between the GitHub APK and the Play
bundle. Check after a toolchain or dependency change that it still holds none
of Google's code: `dexdump` the APK and look for `com/google/android/gms`,
`com/google/mlkit`, `com/android/billingclient` and `com/google/android/play`.

#### The repository

After `npm run android:release`, `npm run android:fdroid-repo`
(`scripts/fdroid-repo.mjs`) adds `dist/Girovo-<version>-fdroid.apk` to
`fdroid/repo/`, signs the index with the repository key (fdroidserver's
`fdroid update`) and copies the repository into the girovo-website checkout's
`public/fdroid/repo/` (gitignored there); `npm run build` and
`npx wrangler deploy` in that checkout publish it. The three newest versions
stay in it, older ones go to an archive that is never published.

- **Once per computer:** `python -m venv fdroid/.venv`, then
  `fdroid/.venv/Scripts/pip install fdroidserver`. fdroidserver splits paths on
  "/", so it runs through `scripts/fdroid-update.py`, which hands its update
  module "/" paths on Windows.
- **The repository key** is not the app's: `girovo-fdroid-repo.p12`, beside
  the app's keystore, named by `fdroid/repo-key.properties` (`storeFile`,
  `storePassword`, `keyAlias`; never committed). Clients pin its fingerprint
  from the address they added (`528444df…04067974`): without the key the
  repository cannot publish again, and every user would have to add a new
  one. Back up both files.
- `fdroid/` is the workspace; only `config.yml` and the metadata file are
  committed.

### Google Play (the `play` flavour)

Play installs the updates; this build has no updater of its own (Play does not
allow one) and offers Play's in-app update in the Sitzung panel when Play has
a newer version.

A stable release on GitHub goes to production by itself, after an approval:
`.github/workflows/google-play.yml`, described in docs/store-releases.md. Its
notes are `android/store/whats-new-<version>.txt`, which has to be in the
release's commit.

Before the first upload:

- **Play App Signing.** Let Google create the app signing key, or upload your
  own. If both the GitHub APK and the Play app should update over each other,
  the GitHub APK must be signed with the same key Play uses to sign — upload
  your own key to Play App Signing for that. Otherwise switching between them
  means uninstalling (and with it the phone's remembered device and vault).
  The app's own integrity check (`lib/device-integrity.ts`) knows Girovo's
  release key; a Play build signed with Google's key counts as genuine when
  Google Play installed it.
- **Developer account.** Google asks developers of apps that offer financial
  services, banking included, to register as an organisation (D-U-N-S
  number). A personal account may be refused for this app. A personal account
  created after November 2023 also has to run a closed test with at least 12
  testers for 14 days before the first production release.
- **App content declarations:**
  - *Financial features:* the app shows bank accounts and makes transfers
    through the user's own bank (FinTS); it offers no financial products of
    its own.
  - *Data safety:* nothing is collected by the developer. Account data goes
    from the phone straight to the user's bank at the user's request. With
    the user's consent, counterparty names that look like companies go to
    Brandfetch for logos (lib/merchants.ts). The category guess runs on
    Gemini Nano inside the phone's own AICore; nothing of it leaves the
    phone. No analytics and no crash reporting in the Android app.
  - *Target API level:* the project targets SDK 36.
  - *Foreground service:* one, of type `shortService`, only while the user
    approves an order in their bank's app (see "On the phone" below).
- **Store listing:** the icon is `android/store/icon-512.png`
  (`scripts/build-android-assets.mjs` draws it, and the launcher icon, from
  `lib/brand-mark.ts`).

#### Girovo Plus

The Play build's supporter subscription (docs/plus-plan.md, `lib/plus.ts`):
the month-end forecast, Frag deine Umsätze, Aufteilen and Sparziele, and a
gold app icon on request (several banks are free since 6.3). The GitHub build's `PlusPlugin` (src/github) answers "free".

- **Play Console:** a subscription `girovo_plus` with the base plans
  `monthly` (0,99 €) and `yearly` (9,99 €), each with a 3-day free-trial
  offer. Play shows its own localised prices; nothing is hard-coded. Add
  licence testers to buy without being charged.
- **Proof:** Play Billing's purchase state on the phone (no server). A
  subscription confirmed within the last 7 days stands while Play cannot be
  asked or takes no purchases (signed out, updating); only Play's own "no
  purchase" ends it.
- **The icon:** two launcher entries in the manifest, `.LauncherStandard`
  (navy, enabled) and `.LauncherPlus` (gold, disabled), both for
  MainActivity. PlusPlugin enables one and disables the other; the gold one
  is switched back when Plus ends. Since 5.10.1 MainActivity itself is no
  launcher entry — launchers may drop the old home-screen icon once with that
  update.
- **Testing without Play:** the emulator without a Google account answers
  `BILLING_UNAVAILABLE` (state `unavailable`); the design preview has
  `?plus=free|active|inactive|unavailable`.

#### Rating card

Google Play's own rating card (In-App Review: `lib/play-review.ts`,
`mobile/bridges/review.ts`, `ReviewPlugin`), asked for after a good moment and
at most once per version: a transfer that just went through, or a bank read
once there have been five, on a phone used for at least seven days. Never
within ten minutes of an error or an approval that ran out, never for a read
that needed an approval, never on a phone the integrity check warns about.
Girovo shows nothing of its own before or around it — Play's guidelines forbid
asking first. Play decides whether the card shows (it has its own quota) and
never says; the count is kept in the WebView's storage (`girovo.review`).

Only the Play build has the library (`playImplementation`). The GitHub build's
`ReviewPlugin` answers "unavailable" and is never asked; its APK holds none of
the review library's code.

- **Testing:** an app not installed by Play gets no card — install it through
  Play's internal app sharing or a testing track to see it. On the emulator
  image without the Play Store, `adb logcat -s GirovoReview` says
  "not asked: … Failed to bind to the service".

## On the phone

- **Storage.** The remembered device profiles, the vault and the kept Umsätze
  are the desktop's files, sealed with the PIN, in the app's private storage
  (`files/fints-state`). No backup or device transfer carries them
  (`res/xml/data_extraction_rules.xml`).
- **Recent apps.** The overview shows a blank card for Girovo (Android 13+).
  Screenshots stay possible; "Beträge ausblenden" is there for showing the
  screen to someone.
- **Network.** Only https leaves the app, against the system's certificate
  authorities (`res/xml/network_security_config.xml`).
- **Approving in the bank's app.** From Android 15 an app in the background
  has no network: about five seconds after the user switches to S-pushTAN,
  Android destroys Girovo's connections and every "approved yet?" to the bank
  would fail. While an approval is awaited, Girovo therefore runs a short
  foreground service (`ApprovalService`, type `shortService`, at most about
  three minutes) with a quiet "Warte auf deine Freigabe" notification, which
  keeps its network. A bank request that still fails before it leaves the
  phone (no address, no connection) is sent again, byte for byte, once
  Girovo is back in front (`mobile/server/fetch.ts`); and the bank's minute
  to start answering is timed natively (`HttpPlugin.java`), not by a page
  timer that stops in the background.
- **Fingerprint login** (opt-in, Einstellungen → Sicherheit) keeps the PIN of
  the login the app opens with and those of the further banks beside it
  (`BiometricPlugin.java`, `mobile/bridges/biometric.ts`). A Keystore key that
  only a strong biometric opens, for every use, and that Android destroys when
  a fingerprint is added seals a random data key; the data key seals each PIN
  on its own, so one bank's can be deleted without a fingerprint. One
  fingerprint at login opens them all, and the remembered further banks log
  in one after another in the add sheet (approvals as each bank asks; closing
  the sheet stops the rest). A further bank logged in with its PIN typed is
  sealed after a fingerprint of its own ("Nicht jetzt" skips it for the
  session). A stored PIN the bank refuses is deleted at once, so it is never
  tried twice; "Bank entfernen" deletes that bank's; nothing is sealed on a
  phone the integrity check calls unsafe. Without the switch the PINs live
  only in memory, as on the desktop.
- **Categories with Gemini Nano.** What the keyword rules leave as
  "Sonstiges" goes to Gemini Nano, the language model Android's AICore runs on
  the phone for every app (ML Kit's Prompt API, `NanoPlugin.java`), in place
  of the desktop's e5:
  - *Which phones:* those whose AICore offers Nano (recent Pixel and Galaxy
    flagships among them); Einstellungen shows "Nicht unterstütztes Telefon"
    elsewhere, and there the rules sort alone. Where AICore offers it as a
    download, the app asks AICore for it at start; AICore picks the moment.
    The client asks for the fast, released variant (`ModelConfig` FAST,
    STABLE): on the S26 the default client waited for a download that never
    came, while that variant was there at once.
  - *How it decides:* one prompt per counterparty — the calibrated
    instruction and category list (`lib/nano-categories.ts`, temperature 0),
    then the name and Verwendungszweck. A counterparty the user filed under a
    nearly identical name takes that rule's category before Nano is asked;
    examples in the prompt made Nano copy look-alikes. Answers are kept for as
    long as the app runs, in memory only.
  - *AICore's limits:* under sustained use AICore refuses about every 14th
    request as busy, and none while the app is in the background. Both are
    waited out — the booking is asked again after a growing pause, or once
    the app is back — so every booking gets its answer. The Umsätze and the
    Analyse show "Kategorien werden zugeordnet · 120 von 300" meanwhile.
  - *Calibration:* on the owner's Galaxy S26 Ultra (nano-v4-fast), tuned on
    hand-made bookings and measured once on others: of 115 with a category,
    104 right and 12 wrong guesses, where e5 had 85 and 13; about 0.24 s a
    booking. Its weak spot is money between people whose purpose names
    something ("Familie Braun – Urlaubskasse" → Freizeit).
  - The e5 model of 5.6 and before (an optional 280 MB download) is deleted
    from the phone at the first start of this version.
- **Material You** wherever the phone has wallpaper colours (Android 12+),
  Girovo's navy and blue before that, and always the phone's light or dark —
  neither is a setting. The colours that mean something — credit, negative,
  vorgemerkt — never follow the wallpaper.
- **Back** closes the topmost sheet or dialog, then returns to the Übersicht,
  then sends the app to the background. It never logs out. From Android 14
  the sheet follows the gesture (predictive back).
- **Shortcuts and sharing:** long-press the icon for Überweisen, GiroCode
  scannen, Geld anfordern (LaunchPlugin); share an invoice (image or PDF) with
  Girovo and its GiroCode opens a transfer — a PDF's first pages are drawn on
  the phone (PdfRenderer) and read like an image.
- **GiroCode scannen** is Google's code scanner from Play services
  (ScannerPlugin): no camera permission, only the code's text comes back.
  Without Play services the page offers an image or a PDF instead.
- **Telemetry** follows the desktop's rules (mobile/bridges/telemetry.ts runs
  mobile/telemetry/telemetry.cjs): error reports always, usage only after the user's
  yes. A debug build sends nothing unless `localStorage['fints.telemetry.debug']`
  is `'1'`, and then as "development".
- **Store listing:** texts, Data safety draft, feature graphic and phone
  screenshots are in `android/store/`.
