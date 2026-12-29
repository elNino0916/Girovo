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
- **The kernel** (`lib/kernel`): runs a module's script in a worker of its
  own, inside a frame that reaches no address, and carries calls to it. It
  asks a module only for what its manifest was granted. See "Code modules"
  below.
- **The second module**, `girovo-documents`: reads invoices, a PDF's pages
  and text and a picture's text. It is the first module that runs script. The
  installer does not bring it: Girovo installs it on request, and it can be
  removed again.
- **The third module**, `girovo-import-export`: reads a bank's CSV export
  and writes Girovo's CSV. It is the first module that is handed bookings.
  The installer brings it, and it can be removed.
- **The app's side** (`src-tauri/src/modules.rs`): which keys a build takes
  packages from, the start, and eight commands for the page.
- **Updates** (`src-tauri/core/src/list.rs`, the repository
  [GirovoModules](https://github.com/elNino0916/GirovoModules)): a module
  gets a newer version without a new Girovo, through its channel's signed
  list. See "Updates" below.

- **The console** (`src-tauri/src/console.rs`, `src-tauri/shell/console.html`):
  the window that comes when a needed module cannot be used.

Not built yet: every module but these three, modules written by others,
Android. Android and `next dev` still read `banks-data.json` as before.
On Android an invoice is read as before: ML Kit, and Tesseract in the page
in the F-Droid build (`components/transfer/page-ocr.ts`). `next dev`
without the desktop shell has no modules, so it reads no PDF.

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
lists.json                 the highest serial seen of each channel's module list
staging/                   packages while they are unpacked
```

Versions lie side by side. Taking a package in never changes one that is
there: a whole package stays as it is, and another package under the same
version is refused. A copy makes way when it no longer passes its check, or when neither the
generation in use nor the way back names it. A
generation names one version per module; changing a module makes a new
generation and leaves the old one.

A copy that no longer passes is replaced by moving it aside and the fresh one
into its place. Windows does not move a folder that is open somewhere, in an
Explorer window for one. Then the copy is mended where it lies: the files
that do not match are replaced one by one, the manifest last, and the result
is held to its manifest again.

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

Which packages those are: `modules/bundled.json` names the modules the
installer brings (`bring`) and, per channel, the released package of
each, with its address in GirovoModules' releases, its size, its SHA-256 and
its manifest's SHA-256. `scripts/pin-modules.mjs` writes that part from
the channel's signed list, which it checks with `gvm list-verify` and the
keys the build carries. The build (`scripts/build-modules.mjs`) fetches
exactly those packages, holds each to its pin, and has Core's code check the
signature against the keys this build takes. So the installer's copy of a
module is the package its repository released, byte for byte, and a module
is packed and signed in one place only.

A channel with no pins (Nightly and Stabil today) packs the modules in this
repository's `modules/` folder as before. That folder also serves a build
from source that cannot reach the releases: it says so and brings the bank
directory from there. An official build stops instead.

The number of the list the pins came from goes into the build
(`seeds.json`, `listFloor`): see "No older list".

## Code modules

A module of the kind `service` brings script that Girovo runs. Its manifest
says three things more than a data module's:

```json
"kind": "service",
"realm": "worker",
"entry": { "script": "module.js" },
"provides": { "documents.read": "1.0.0" }
```

Every module may also bring an icon and say what data it works with:

```json
"icon": "icon.svg",
"permissions": { "data": ["bookings", "accounts"] }
```

`icon` is one of the package's files, an SVG of at most 16 KB. The page
shows it as a picture (`components/modules/ModuleIcon.tsx`, an `<img>`
with a data address), so nothing in it runs or loads. The channel's list
carries the same text for a module that is not installed yet, and
GirovoModules refuses an icon with script, links, styles or embedded
pictures before it signs.

`permissions.data` names the kinds of the user's data the module is
handed: `documents` (files the user picks), `bookings`, `accounts`
(`DATA_KINDS` in `core/src/manifest.rs`). Core refuses a kind it does
not know. See "What a module is handed".

`realm` is where the script runs, and `worker` is the only one.
`entry.script` is one of the package's files. `provides` names the
contracts the module offers, each with its version. Core refuses a service
module that lacks one of the three (`core/src/manifest.rs`). Core runs
nothing itself: it hands the script out like any other file, held to the
manifest at every read.

### The kernel

It has two halves. `lib/kernel/host.ts` runs in the page. It starts one
worker per module the first time one of its contracts is asked for, sends it
the script, and ends it after three minutes without a call, so a module that
loaded a large library gives the memory back. `lib/kernel/worker.ts` is
that worker's script (`module-worker.js`, which
`scripts/build-kernel.mjs` builds into the desktop export). It closes the
network off, runs the module's script and calls its `activate(ctx)`.

A module's script is a classic script that leaves `girovoModule` on the
worker's global, with a function `activate`. A module that does not come
up within 15 seconds, throws, or offers something other than its manifest
names is ended, and whoever asked gets `kernel.module-ended`. A call that
takes longer than its time (two minutes unless the caller gives another) ends
the module too.

### What a module gets

`ctx`, as `lib/kernel/context.ts` types it (a module copies that file
into its sources):

| | |
| --- | --- |
| `self` | its id, version and realm |
| `core.api` | Core's version |
| `provide(contract, methods)` | offers a contract, and only one its manifest names |
| `files.read(path)` | one file of its own package, as bytes |
| `log(level, message)` | a line in the page's console |

A call carries plain data. Buffers are handed over instead of copied, so the
caller's buffer is empty afterwards. A failure is `{ code, message, retry }`
with `retry` one of `now`, `later` and `never`.

### What a module does not get

The worker has no window, no page, no vault and none of the shell's
commands, and it reaches no address.

The wall is a frame (`lib/kernel/frame.ts`). The kernel starts each
module's worker inside a hidden `<iframe sandbox="allow-scripts">` made
from a text of its own. Such a frame has no origin: no cookies, no storage,
no IndexedDB, and the page's bridges to the shell are not in it. Its content
security policy names no address at all: `default-src 'none'`, script and
workers from `blob:` only, `connect-src` `blob:` and `data:`. A
worker takes the policy of the frame that made it, and so does a worker the
module starts itself. The page and the worker talk over a message port the
page hands in, and that port is the only way out.

Tried in a headless Chrome with a script that had no lockdown at all:
`fetch` (also `no-cors`), `XMLHttpRequest`, `WebSocket`,
`EventSource`, `importScripts`, a dynamic `import()`, a worker by
address, a font by address and `eval` were refused, and the test server
saw no request. A module's own `blob:` addresses and WebAssembly work,
which Tesseract needs.

Below the wall the lockdown from before is still there. Before the module's
script runs, the kernel takes away
`XMLHttpRequest`, `WebSocket`, `WebSocketStream`, `EventSource`,
`WebTransport`, `RTCPeerConnection`, `BroadcastChannel`,
`SharedWorker`, `indexedDB` and `caches`, and lets `fetch`,
`importScripts`, `Worker` and a `FontFace`'s source take `blob:`
and `data:` addresses only. A worker the module starts runs the same
lockdown first.

The lockdown is script, and script written to get around it can: a dynamic
`import()` of an address cannot be closed from script, and `fetch` stays
writable because a module's own worker has to wrap it to hand a library the
module's files. It gives a clear error early and is a second layer. The
frame is what holds.

A module's signature says who released it and says nothing about what its
script does. The wall bounds what a module can do with what it is handed: it
can compute on it and answer. What a module is handed is the next section.

### What a module is handed

A contract carries data of certain kinds (`CONTRACT_DATA` in
`lib/contracts/index.ts`): `documents.read` carries `documents`,
`bookings.files` carries `bookings` and `accounts`. The kernel asks a
module for a contract only when its manifest names every kind the contract
carries. Otherwise the call fails with `kernel.not-granted` before a
worker is started. A contract the table does not know is asked of nobody.

The user sees the kinds before a module is installed: in its line under
"Weitere Module" and where a feature offers it ("Zugriff: deine Umsätze,
Namen und Nummern deiner Konten"). "Installieren" is the yes to that. The
module's information shows it afterwards, with "Internet: Kein Zugriff" for
a module with script. An update that asks for more says "Neuer Zugriff: …"
in its row before it is installed. A feature's line installs the very
version it showed (`installOffered`). Where no look at the list has told
of one yet, the line looks first and shows what it found, and the next press
installs.

The list entry repeats the manifest's `permissions`, and Core holds a
fetched package to it (`store.rs`, `fetched`): a package that asks for
other data than the list named is not installed. So what the user agreed to
is what the package gets.

A version from before modules named their data is granted nothing. The
Documents module 1.0.0 is one: the kernel no longer asks it, its row says
"Girovo nutzt es erst nach dem Update", and the transfer's drop offers the
update.

### Contracts

A feature asks for a contract and never for a module:
`openContract(status, 'documents.read', 1)` in `lib/kernel/modules.ts`
finds the module in use that offers the contract at that major version,
passes its check and has a script. A contract's types are in
`lib/contracts/`, and a module copies the file into its sources.

A contract's version is `major.minor.patch`. A caller built for major 1
takes any 1.x. A module that changes what a method takes or gives raises the
major.

### Installed on request

The installer brings only what Girovo needs to start. Any other module is
named in the channel's list with its name, its summary and its contracts, so
Girovo can offer one that is not installed.

A feature that needs a contract nothing offers says so and has
"Installieren" (`components/modules/ModuleNeeded.tsx`: in the transfer's
drop for an invoice, in the import dialog for a CSV file, and in a small
dialog of its own for the CSV export, `ModuleAsk.tsx`). The same line
serves a module that is in use and not asked: it then offers the update.
Einstellungen → Updates lists the same modules under "Weitere Module".
Nothing of a module is fetched before that button is pressed. The install is
the one an update gets (see "What an install does"), with `store.add` in
place of `store.update`: the module must not be in use, unless its copy
no longer passes its check, and a version a way back once refused is taken
again, since the user asked for it by name. A
module with script is used at once, without a restart: its worker starts at
the next call.

"Reparieren" takes a module from the installer's package, and the installer
brings none of these. A module installed on request whose copy no longer
passes its check is therefore listed like one that is not installed, and
its "Reparieren" installs it anew from the list.

### Removing

A module Girovo runs without has "Entfernen" in its information on
Einstellungen → Updates (`modules_remove`, `store.remove`). A new
generation leaves it out, its worker is ended, and `current.json` notes it
as removed, so no installer's package brings it back by itself. Its files
stay while the way back names them. Installing it again takes the note away.

Girovo starts without such a module as well as with it. A removal from a
state that ran well therefore still counts as one that ran well, and Core
never goes back from it by itself. When Core gives up another change that
came with a removal, it goes back and leaves the removed module out. Only
the way back the user asks for (the console's "Zurück zum …") brings it
back.
Which modules Girovo does not run without is the shell's list (`REQUIRED`
in `src-tauri/src/modules.rs`).

### The Documents module

`girovo-documents` offers `documents.read` 1.0
(`lib/contracts/documents-read.ts`): `pdfPages` gives the first pages of
a PDF, each as a PNG with the text the PDF carries, and `imageText` gives a
picture's text with a box per line. The module brings pdf.js with its parser,
the fonts and image decoders pdf.js needs, and Tesseract with German and
English: 7 MB as a package, 11 MB unpacked. Its sources and its build are in
GirovoModules (`modules/girovo-documents`). Nothing of it is in this
repository or in the installer.

pdf.js runs inside the module's worker and draws on an `OffscreenCanvas`.
Tesseract runs in a worker the module starts from its own files. A file's
bytes go in, pictures and text come back. The transfer's drop is the only
caller (`components/transfer/documents.ts`); a GiroCode on a picture is
still read in the page and needs no module.

### The Import and export module

`girovo-import-export` offers `bookings.files` 1.0
(`lib/contracts/bookings-files.ts`): `read` takes the text of a bank's
CSV export and gives its bookings, the account it names and the rows it left
out. `write` takes a table, a header and rows of typed cells, and gives
Girovo's CSV as text. The module is 8 KB of script. Its sources are in
GirovoModules (`modules/girovo-import-export`).

On the desktop the import dialog and the CSV export ask the module
(`components/modules/files.ts`). The page reads the file and hands its
text over. What the module read goes to `/api/history-import` in the
file's place. There each booking is first held to what a CSV row can say:
two days, an amount, a currency and the texts a CSV has columns for
(`lib/bank-import.ts`, `csvBooking`). Anything else is dropped, and the
rest is cleaned like any booking that comes in, so a module can add nothing
a file could not. For the export the page builds the
table from the bookings, with categories and notes, and the module turns it
into text: the separator, the quoting, and the guard that keeps a
spreadsheet from running a cell that starts like a formula.

MT940 and camt files are still read by Girovo itself. They go through the
banking code's own parsers, the same ones that read a bank's FinTS answers.
A second copy in a module could drift from them, and an imported booking
would then no longer match the one the bank delivers later.

Where there are no modules (Android, a browser) the app's own reader and
writer serve (`lib/csv-read.ts`, `lib/csv.ts`). The module's sources
hold a copy of the reader, and a test holds the two to the same result. The
tax year's CSV is still written by the app.

The installer brings the module, and "Entfernen" takes it out. Import and
export then offer it again.

## Making a module

A module the installer brings is made here. One that is installed on request
is made in GirovoModules alone, sources included.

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
gvm list-sign <list.json> (--key <file> | --key-env <NAME>) --out <signatures.json>
gvm list-verify <list.json> <signatures.json> --channel <name> --key <role>=<base64 public key>…
```

`sign` and `list-sign` take a key file without a password. The stable key has one; signing
with it is not built yet.

## The page's commands

| Command | What it does |
| --- | --- |
| `modules_status` | the modules in use, each `ok`, `missing` or `broken`, with its version, size, file count, publisher, signing key and folder, the contracts it offers and its script, and whether Girovo can run; Einstellungen → Updates shows it |
| `module_read {id, path}` | one file of a module in use, as bytes; a refusal is the reason's name |
| `modules_confirm` | the app's word that it runs on this generation |
| `modules_repair` | takes the installer's packages again; the "Reparieren" of Einstellungen → Updates |
| `modules_rollback` | back to the generation before |
| `modules_check` | reads the channel's module list and answers with the version it names for each module, the newer ones this copy can take, and the modules it has that are not in use here; fetches no package |
| `modules_install {id, version}` | fetches the version the list offers for this module, a newer one or the module itself when it is not in use, and takes it into use; answers with the state |
| `modules_remove {id}` | takes a module out of use that Girovo runs without; answers with the state |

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
modules are on Einstellungen → Updates, drawn by the app
(`components/settings/Updates.tsx`): Girovo itself and each module in use
with the version installed and the newest its channel has, one "Nach Updates
suchen" for all of them, "Installieren" at a newer version, "Reparieren" at
a module that does not pass, and an info button that shows what Core knows
of a module (state, versions, publisher, signature, size, identifier,
folder), with "Entfernen" for one Girovo runs without. Under "Weitere
Module" are the modules the channel has that are not installed. Until 2026-12-29 they had a page "Module" of their own. The desktop
app has the rows; a phone has no modules yet.

## Updates

A module gets a newer version through its channel's module list. The
list says which version of each module is current on that channel and where
its package lies:

```json
{
  "format": "girovo-module-list",
  "formatVersion": 1,
  "channel": "next",
  "serial": 4,
  "issued": 1798560000,
  "modules": [
    {
      "id": "girovo-bankdata-de",
      "version": "1.0.1",
      "name": { "de": "Bankenverzeichnis Deutschland", "en": "German bank directory" },
      "summary": { "de": "…", "en": "…" },
      "manifestSha256": "…",
      "core": "^1.0",
      "package": { "url": "https://github.com/elNino0916/GirovoModules/releases/download/…", "size": 59862, "sha256": "…" }
    }
  ]
}
```

It is signed like a package, by the channel's key over its exact bytes, behind
a prefix of its own (`girovo-module-list/1`). A package's signature never
passes as a list's. The list names its channel, so one signed for Next is not
taken on another channel. Fields a Core does not know are skipped.

`name`, `summary` and, for a module with script, `provides` repeat
what the module's manifest says. They are there for a module that is not
installed, which has no manifest here yet. The modules' repository signs a
list only when they are the manifest's own. Once a package is fetched, its
manifest is what counts.

### Which list

A build follows its own channel: a release the stable list, a
Nightly the nightly list, a Next build the Next list. A build from source
follows none and asks nobody.

### Where it comes from

`https://girovo.de/modules/v1/<channel>.json`
answers with the list and its signatures in one piece, each as its exact text
(`girovo-module-list-signed`; the website's `src/modules.ts`). The website
passes on what the modules' repository has committed and adds nothing that
has to be trusted.

### When Girovo looks

After each of the app's own update checks
(`components/settings/modules-store.ts`), and when the user presses "Nach
Updates suchen" on Einstellungen → Updates. Who turned the app's checks off
is asked nothing by itself here either. The look is one small request. The
page shows the newest version of each module, and a newer one also shows in
Mitteilungen. Girovo only looks and tells: no package is fetched and nothing
is installed without "Installieren".

### What a look does

`modules_check`: the signature is checked first, with the keys this build
takes packages from. The list's serial is held against the highest seen for
that channel (`lists.json`): an older list is refused, so nobody can hand
out a list from before a fix. What is offered is only a newer version of a
module in use, whose Core range holds, and that the way back has not
refused. Beside those the answer names the modules the list has that are not
in use here, or whose copy in use no longer passes its check, and whose Core
range holds. Nothing is offered while the
generation in use has never run and has none behind it: a change on top of
it could not be taken back.

The request follows no redirect, and it has a minute for all of it.

### What an install does

`modules_install`, and only when the user pressed "Installieren": Girovo
asks for the list once more, so what it installs is what the channel offers
at that moment and the version the user saw. The package is fetched from the
modules' repository's releases and from nowhere else, whatever address a
list names, and a redirect is followed only within GitHub. The download is
bounded by the size the list gives and by a time that grows with that size.
The file has to have the size and SHA-256 the list gives, pass as a package
in its own right (signature, manifest, every file), and be exactly the
module, version and manifest the list named. Then it is taken into the
store and a new generation uses it. The version before stays as the way
back: a new version Girovo does not start on three times is given up and
refused, as with any change.

The running app keeps the data it started with. A data module's new version
is used from the next start, and the page says so. A module with script is
started anew at its next call, so its new version is used at once.

### Where lists and packages are made

In [GirovoModules](https://github.com/elNino0916/GirovoModules): the module's
sources, a workflow that prepares a new version as a pull request, and one
that signs, packs, releases and publishes the list when the pull request is
merged. The key is in two jobs that run on Node alone; packing and checking
are done by `gvm`, built from this repository at a commit that repository
names.

### Taken back

A channel's list can take a version back: `withdrawn`, each entry a
module's id, a version and `security` (true or false). GirovoModules
writes it from `withdrawn.json`. Core keeps the entries of the list it
noted last (`lists.json`), and a later list that leaves an entry out gives
the version back. A list shown again under the number seen before gives
nothing back, since two lists of one number are not told apart by age. The
entries are those of the channel the copy is on now, so a copy that changed
channels does not stay bound by the one it left. A version the list takes back is offered to nobody,
neither as an update nor under "Weitere Module". The page reads Core's
status anew after every look and ends a worker that still runs a version
stopped just then.

- Taken back for security: the version is stopped. `module_read` hands
  out none of its files, the kernel does not ask it, its row says "Wegen
  einer Sicherheitslücke angehalten" and offers the update. A module Girovo
  does not start without (the bank directory) is never stopped; it is
  warned of like the next case.
- Taken back for another reason: the version keeps running, and its row says
  "Diese Version hat einen Fehler. Bitte aktualisieren."

Girovo installs nothing by itself here either. A stop needs no download: the
list alone does it, and the same list names the version that helps.

### No older list

A build made with pinned packages carries the number of the list they came
from (`GIROVO_LIST_FLOOR`, `build.rs`). Core takes no list with a lower
number, whatever it has seen before. A fresh copy can therefore not be
handed a signed list from before its own build, and with it not a version
that was taken back by then.

### Not built

Lists for Nightly and Stabil (the stable key is not on GitHub),
a lowest version per module in the list, a date after which a list is
too old, and a way to reinstall a removed module from the installer's
package without the network.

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

- The workflow file `nightly.yml` has to be the same on main, nightly and
  girovo-next before any build.
- `modules/bundled.json` has no channel's pins yet. They are written
  once GirovoModules has released the bank directory 1.0.1 and Import and
  export 1.0.0 with a Core 1.2 `gvm`. Until then a build brings the bank
  directory packed from this repository's `modules/` folder, and Import
  and export comes from the list on request.
- The bank directory lies in two places while that folder stays as the
  build from source's fallback.
- A list never gets too old by itself. Someone who can hold back the network
  can keep a copy on an old list; the copy then misses updates and never
  hears that a version was taken back. A copy that has seen no list yet can
  be handed an older signed one down to its build's floor.
- A release's packages need the stable key, which is not on GitHub: not built.
- Core keeps one generation to go back to.
- Someone who can write into the data folder can point the store at an older
  package that MT-Media once signed, and mark the newer one as refused. Core
  takes it, since its signature holds. Closing that needs either a lowest
  version per module that the build or a signed list gives, or a keyed check
  over the store's own files. Not built.
- Where unsigned packages are taken (a build from source), nothing bounds how
  large a small package may unpack, beyond the 4 GB a package may hold.
- The Documents module has run under the kernel in a headless Chrome only: a
  PDF's pages and text, text recognition, the refusals, the lockdown. Not
  seen yet: the app's own window, WebKitGTK on Linux (a canvas in a worker),
  and a PDF with JBIG2 or JPEG 2000 pictures.
- The frame around a module's worker has run in a headless Chrome only.
  WebKitGTK on Linux may refuse a worker in a frame without an origin. The
  module then does not come up and the feature says so; nothing runs
  outside the frame instead.
- The page itself still sets no content security policy
  (`tauri.conf.json`, `"csp": null`).
- A `lists.json` that is damaged starts the store's memory of lists anew.
  The versions taken back are then forgotten until the next look, and the
  build's floor is all that bounds how old a list may be.
- A module that is handed bookings can keep them in memory while its worker
  lives (three minutes after the last call). It cannot send them anywhere.
- The CSV export of the tax year and the MT940 and camt import are not in a
  module.
- A removed module's files stay in the store until the way back no longer
  names them.
- A module that fails while it reads shows the drop's usual "nothing found"
  line. The reason is in the console only.
