# The official Girovo and source builds

A build made from the source alone is a source build. It is a working app with
an identity of its own, and it says so. The official Girovo is the same source
plus a few private values that are not in this repository.

| | Official | Source build |
|---|---|---|
| Name | Girovo, Girovo Nightly | Eigener Build |
| Icon | the G€ mark | code brackets on grey |
| Label | none | "Selbst gebaut. Kein offizielles Girovo." on the login, under Über and on every PDF |
| Bank login | with Girovo's FinTS product ID | only with your own, else the demo alone |
| Bank and shop logos from Brandfetch | yes | only with your own client ID |
| Error reports and usage data | as the README's [Telemetry](../README.md#telemetry) says | none, the code never starts |
| Updates | yes | never looks for any, and no release installs over it |
| MT-Media certificate, "Neu in Girovo", sponsor link | yes | no |
| Windows data folder | `%APPDATA%\Girovo` | `%APPDATA%\Eigener Build` |
| Linux data folder | `~/.config/Girovo` | `~/.config/Eigener Build` |
| Desktop identifier | `de.elnino0916.sooskasse-fints` | `local.eigenerbuild.fints` |
| Android application ID | `de.elnino0916.android.girovo` | `local.eigenerbuild.android` |
| iPhone bundle ID | `de.mtmedia.apple.girovo` | `local.eigenerbuild.ios` |
| Files in `dist/` | `Girovo-<version>-…` | `Eigener-Build-<version>-…` |

Both install side by side and never see each other's data. The app still
opens girovo.de for the terms of use and the privacy policy, and asks it once
at every start whether the terms changed.

The name and the logo are not part of the licence: [TRADEMARK.md](../TRADEMARK.md).

## Building one yourself

1. Get a FinTS product ID, free of charge, at
   <https://www.fints.org/de/hersteller/produktregistrierung>.
2. Put it into `config.json`: `"productId": "YOURID"`. For logos, put your own
   Brandfetch client ID into `"brandfetchClientId"`.
3. Build: `npm run desktop:dist`, `npm run android:build` or `npm run ios:build`.

Step 1 and 2 can wait: without an ID the app opens the demo.

## Building the official one

The private values are one JSON object:

```json
{
  "productId": "…",
  "fallbackProductId": "…",
  "brandfetchClientId": "…",
  "telemetry": { "endpoint": "…", "key": "…" }
}
```

A build looks for it in this order (`scripts/official.ts`; `src-tauri/build.rs`
and `android/app/build.gradle` follow the same rule):

1. `GIROVO_SOURCE_BUILD=1` makes a source build whatever else is there. Use it
   to try one on the PC that has the values.
2. `GIROVO_OFFICIAL_JSON`, the JSON itself. GitHub's builds get it from the
   repository secret of that name.
3. `official.json` in the project root. Git ignores it.
4. None of them: a source build.

A release cannot become a source build by accident. With `--official`, with
`GIROVO_REQUIRE_OFFICIAL=1` and in every GitHub run of `elNino0916/Girovo`, a
build without the values stops with an error. `npm run android:release` and
`npm run store:dist` always ask for them. The F-Droid build is official too.

The secret is set once, and again whenever a value changes:

```powershell
Get-Content official.json -Raw | gh secret set GIROVO_OFFICIAL_JSON
```

The signing job never sees the values. It reads from the finished program
which kind it is (`girovo-build:official`, `src-tauri/src/edition.rs`) and
refuses to sign a source build.

## Where the two part

| Place | What it decides |
|---|---|
| `scripts/official.ts` | which kind this build is |
| `lib/edition.ts`, `lib/brand-mark.ts` | name, mark and colour in the page |
| `lib/i18n/messages/source.ts`, `source-name.ts` | the label, and the own name in every text that says Girovo |
| `src-tauri/tauri.conf.json` | the source build's identity; `src-tauri/official/*.conf.json` lays Girovo's over it |
| `src-tauri/src/edition.rs`, `paths.rs` | names, data folder and secrets of the shell |
| `android/app/build.gradle`, `android/app/src/source/res` | application ID, name and icon on Android |
| `scripts/ios-edition.mjs` | bundle ID, name and icon on the iPhone |
| `scripts/source-build.test.mjs`, `scripts/official.test.mjs` | that all of these agree |

`npx tauri build` by itself makes no official Girovo: only
`scripts/dist-desktop.mjs` lays the official identity over the other one.

## What this cannot do

The source is public, so somebody can take these checks out again. The licence
and the name still bind them. Releases before 7.2 carry the values in the open,
in their programs and in this repository's history.
