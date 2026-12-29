# Modules

Girovo 8 is Girovo in modules: a small Core and separate parts, each with a
version of its own. This page says what is built on the branch `girovo-next`
and how it works. The plan behind it is the second investigation of
2026-12-29; where this page and the code disagree, the code is right.

## What is built

- **Core** (`src-tauri/core`, the crate `girovo-core`): the package format,
  the signature check, the store with its generations, and the tool `gvm`.
  It knows nothing of Tauri, the page or FinTS.
- **The first module**, `girovo-bankdata-de`: the bank directory. The desktop
  server's script no longer holds it. The installer brings it as a package,
  Core takes it into the store at the first start, and the server reads it
  from there before it evaluates a route (`desktop/server/modules.ts`).
- **The app's side** (`src-tauri/src/modules.rs`): which keys a build takes
  packages from, the start, and five commands for the page.

- **The console** (`src-tauri/src/console.rs`, `src-tauri/shell/console.html`):
  the window that comes when a needed module cannot be used.

Not built yet: loading and updating modules from a repository, every module
but the bank directory, Android. Android and `next dev` still read
`banks-data.json` as before.

## A package

A module comes as one file, `<id>-<version>.gvm`. It is a ZIP, used only to
carry the files. Core reads a narrow form of it and refuses everything else:
no Zip64, no encryption, no data descriptors, no extra fields, no comments,
stored or deflated entries only, plain ASCII names, at most 2000 entries, the
entries back to back from the first byte, and each local header equal to its
directory record.

Inside:

```
manifest.json      what the module is, and every file with size and SHA-256
signatures.json    who signed the exact bytes of manifest.json
files/…            the files, exactly the ones the manifest lists
```

Trust comes from the manifest. A signature covers `girovo-package/1\n`
followed by the manifest's bytes as they are in the package. Every file is
held to the size and hash the manifest gives. So a package is as good as its
manifest's signature, however it was zipped.

The manifest is strict JSON: no duplicate keys, no floats, no `null`, at most
eight levels, at most 256 KB, no unknown fields. Top-level fields that start
with `x-` are ignored. The fields are in `core/src/manifest.rs`; the ones a
module must give are `format`, `formatVersion`, `id`, `version`, `kind`,
`platform`, `name`, `publisher` and `files`.

A file's path is ASCII letters, digits, `.`, `_` and `-` in folders divided by
`/`, with no leading or trailing dot, no name Windows reserves, and no two
paths that differ only in case.

## Signatures and keys

`signatures.json` holds a list, each entry with the key's id, the algorithm
and the signature. Core needs one Ed25519 signature by a key whose role the
build accepts. Entries with an algorithm it does not know are skipped, so a
second algorithm can be added later without breaking older builds.

The keys are the update keys (`src-tauri/src/updater/trust.rs`), under a
prefix of their own, so a signature for an update is never one for a package.
A dedicated package key comes with the repository stage.

| Build | Takes packages signed by |
| --- | --- |
| Girovo | stable |
| Girovo Nightly | stable, nightly |
| Girovo Next | stable, next |
| Eigener Build | any of the three, and unsigned ones |

A package without a signature is taken by a build from source. An official
build made by hand without a key takes the unsigned packages it was built
with and no other: `build.rs` reads their manifests' SHA-256 from
`src-tauri/modules/seeds.json` and builds them in. An official build in CI
stops when its packages would be unsigned. A package with a signature that
does not hold is refused everywhere, also where unsigned ones are taken.

The build checks its packages with the keys its edition takes, so a package
signed with a key the finished app would refuse stops the build.

## The store

In the data folder, under `modules/`:

```
packages/<id>/<version>/   one unpacked package: manifest.json, signatures.json, files/
generations/<n>.json       which version of which module is in use
current.json               the generation in use, the one before, and the start count
staging/                   packages while they are unpacked
```

Versions lie side by side. Taking a package in never changes one that is
there: a whole package stays as it is, and another package under the same
version is refused. A copy makes way when it no longer passes its check, or when neither the
generation in use nor the way back names it. A
generation names one version per module; changing a module makes a new
generation and leaves the old one.

A version's identifiers after the hyphen are lower case, since a version is
a folder's name and Windows takes `RC` and `rc` for one.

The store's folders are folders of its own, the store's own folder
included. A link or junction in the place of one is taken away before Core
lays out, writes or removes anything through it, so nothing done in the
store reaches a folder outside. Core looks again before each change, since a
link can be put there while Girovo runs.

`current.json` is replaced in one step (written beside, synced, renamed), so
a start finds either the old state or the new one.

Whenever Core hands out a module's file it checks the manifest's signature
again and holds the file to its size and hash. A file changed in the store is
refused.

### The way back

Every start is counted (`begin_start`). The app confirms the generation once
it runs on it (`modules_confirm`, sent when the server has the bank
directory). A generation that was started more than three times without that
word is given up: Core goes back and marks the versions that came new with
it as refused, so the next start does not take them again, also when the
module was not there before. Versions of generations in between that were
never confirmed are refused with them. `modules_repair` clears those marks and takes
the installer's packages again.

The way back leads to the last generation the app confirmed. A generation
that never ran well is not kept as the way back when another change comes on
top of it.

### What the installer brings

The packages lie in the program's resources, `modules/*.gvm`. At each start
Core takes one in when the store lacks the module, holds an older version of
it, or the version in use no longer passes its check. A version marked as
refused is left out as long as the one in use works. A fresh install
therefore starts without any download.

## Making a module

```
modules/<id>/module.json     the manifest without its files
modules/<id>/sources.json    path in the package → path in the project
modules/<id>/released.json   version → SHA-256 of that version's manifest
```

`node scripts/build-modules.mjs` packs every folder in `modules/` into
`src-tauri/modules/`. `scripts/build-desktop.mjs` runs it at the end. Text
files go in with plain line feeds, so Windows and Linux make the same
package.

One version is one content. `released.json` holds a version to the manifest
it was first built with. When a module's files change, raise the version in
its `module.json`, build once locally and commit the new line in
`released.json`. In CI a version that is not in the file stops the build.

Signing: `--key <file>` or `--key-env <NAME>`. Without either, a Next build
takes `GIROVO_NEXT_SIGNING_KEY` and any other pre-release
`GIROVO_NIGHTLY_SIGNING_KEY` when the variable is set.

On GitHub no build job holds a key (`.github/workflows/nightly.yml`). The
plan job runs `scripts/sign-modules.mjs` before anything is installed or
built. That script uses Node alone. It makes each module's manifest from
`modules/<id>/`, holds it to the SHA-256 that `released.json` names for the
version, and signs those bytes, so the key signs only what the repository
has released under a version. The build jobs get the signatures as files
(`GIROVO_MODULE_SIGNATURES`, or `--signatures <dir>`), pack the packages
with them, and `gvm verify` reads each one back with the keys the build
takes. A signature for another manifest or by another key stops the build.

The script writes the manifest a second time, in JavaScript, where
`gvm manifest` is Core's own code. The two must give the same bytes; the
check against `released.json` stops the run when they do not.

## gvm

Core's own code as a command, built from `src-tauri/core`:

```
gvm manifest <module.json> <files dir> --out <manifest.json>
gvm sign <manifest.json> (--key <file> | --key-env <NAME>) --out <signatures.json>
gvm pack <manifest.json> <files dir> [--signatures <file>] --out <package.gvm>
gvm verify <package.gvm> [--key <role>=<base64 public key>]… [--allow-unsigned]
gvm show <package.gvm>
```

`sign` takes a key file without a password. The stable key has one; signing
with it is not built yet.

## The page's commands

| Command | What it does |
| --- | --- |
| `modules_status` | the modules in use, each `ok`, `missing` or `broken`, and whether Girovo can run; Einstellungen → Module shows it |
| `module_read {id, path}` | one file of a module in use, as bytes; a refusal is the reason's name |
| `modules_confirm` | the app's word that it runs on this generation |
| `modules_repair` | takes the installer's packages again; the "Reparieren" of Einstellungen → Module |
| `modules_rollback` | back to the generation before |

## The console

When a module Girovo cannot run without is missing or does not pass its
check, the start does not go on. The app's window is not made and nothing of
the app runs. Core's console comes in the start window's place: the start
window's card with the start's path kept. Each module is a station in the
order they start, the way on sits at the station where the start stopped,
what comes after it waits, and what is not needed to start stands apart.

- **Reparieren** takes the installer's packages again (`repair`).
- **Zurück zum …** goes back to the state before the last change, when there
  is one (`rollback`).
- When the modules pass afterwards, Girovo starts again from the beginning.
- A start with Windows that nobody asked to see ends quietly instead.

The console is served from the binary and gets everything it says as data
(`console.rs` `model`), so it draws without the app's page and without any
module. Its commands answer only its own window.

The console is only for a start that cannot go on. While Girovo runs, the
modules have a page in Einstellungen, drawn by the app
(`components/settings/Modules.tsx`): the core and the modules in use, their
versions, "Erneut prüfen", and "Reparieren" at a module that does not pass.
The desktop app has the page; a phone has no modules yet.

## Where the modules lie

The `.gvm` files in the installation (`resources/modules`) are the
installer's packages. Girovo does not run from them. The first start unpacks
each into the store in the data folder
(`modules/packages/<id>/<version>/`), and from then on Girovo reads that
copy and checks it at every read.

So a `.gvm` deleted from the installation changes nothing while the copy in
the store passes: the module is still installed and Girovo runs. What is gone
is the source for a repair. Only when the copy in the store is damaged too
does the start stop at the console, and "Reparieren" then has nothing to take
from until Girovo is installed again.

Most damage never reaches the console: each start takes a needed module from
the installer's package again when the copy in the store no longer passes.
The console comes when that did not help, when the way back took a module
out, or when the store's folder cannot be opened.

## Open

- Official builds in CI: the signing step is written
  (`scripts/sign-modules.mjs`, the plan job in `nightly.yml`) and has not run
  on GitHub yet. The workflow file has to be the same on main and nightly
  before any build.
- A release's packages need the stable key, which is not on GitHub: not built.
- Core keeps one generation to go back to.
- Someone who can write into the data folder can point the store at an older
  package that MT-Media once signed, and mark the newer one as refused. Core
  takes it, since its signature holds. Closing that needs either a lowest
  version per module that the build or a signed list gives, or a keyed check
  over the store's own files. Not built.
- Where unsigned packages are taken (a build from source), nothing bounds how
  large a small package may unpack, beyond the 4 GB a package may hold.
