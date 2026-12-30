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

- **Modules with a screen**: `girovo-taxyear` (Steuerjahr, on request) and,
  with the installer, `girovo-forecast` (Prognose), `girovo-budgets`
  (Budgets) and `girovo-contracts` (Verträge). In the desktop app these
  screens are the modules'. See "Pages" below.

Not built yet: modules written by others, Android. Android and `next dev` still read `banks-data.json` as before.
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

There are seven kinds of data: `documents`, `bookings`, `accounts`,
`receipts` (the names of the receipts kept with bookings, and their files
only inside a ZIP Girovo writes), `balances` (balances and what Girovo
expects to be booked by the end of the month), `contracts` (the regular
payments Girovo found, with the names and reminders the user gave them)
and `budgets` (the monthly budgets and what was spent against them).

A contract carries data of certain kinds (`CONTRACT_DATA` in
`lib/contracts/index.ts`): `documents.read` carries `documents`,
`bookings.files` carries `bookings` and `accounts`. A page's contract
carries none by itself; a page module gets data by asking Girovo, which is
the section "What a module may ask of Girovo". The kernel asks a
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
hold a copy of the reader, and a test holds the two to the same result.

The installer brings the module, and "Entfernen" takes it out. Import and
export then offer it again.

## Pages

A module can bring a screen of its own. Steuerjahr was the first: its tile
in the Analyse and the drawer behind it are the module's. Prognose, Budgets
and Verträge followed, drawn in line with Girovo's own page.

### The module describes, Girovo draws

A page module is a worker module like any other. Its script never runs in
the page it shows. It describes the page as data, and Girovo draws that
description into a frame of its own:

- The module offers a page contract (`page.analysis` 1.0 and the places
  under "Where a page shows", `lib/contracts/host.ts`): `open({ look })`,
  `event({ key, type, value, checked })`, `changed(...)` and `close()`.
- To show something it asks Girovo for `girovo.page` `draw` with a
  `PageDrawing`: a tree of elements for the body, one for the foot, and a
  style sheet of its own.
- Girovo holds the drawing to a list of what a page may contain
  (`lib/kernel/page-clean.ts`) and hands the rest to its own script
  (`lib/kernel/page-draw.ts`, built as `module-page.js`), which builds the
  elements.
- An element with a `key` and a named event (`click`, `change`, `input`)
  reports back. Girovo passes the report to the module's `event`, and the
  module answers with a new drawing. The frame's script changes only what
  differs, so focus and scroll position stay.
- A key is 1 to 120 of the characters `A-Z a-z 0-9 _ . : -` and names one
  element in the whole drawing. An element whose key does not fit, or is
  taken already, has none and reports nothing. An id that comes from
  outside (an account's number) does not belong in a key: Steuerjahr gives
  each account and category a short name of its own (`k1`, `k2`).
- A field the user types in is ahead of the module. While the module has
  not answered the field's newest keystroke, no drawing writes over what
  was typed. Once it has answered, the field takes what a drawing said of
  it in the meantime. So a module that corrects a field or empties it
  draws before it answers the event; one that answers without drawing
  leaves the field as it was typed. Events are answered in the order they
  were told. A list or a tick takes the module's value at once. A field holds at most 2,000
  characters, which is what an event carries back.
- The frame is sent one drawing at a time. Of drawings that come faster
  only the newest is checked and drawn, and `draw` answers once the
  drawing has had its turn.
- A press is a click, a tick or a pick from a list. Typing and leaving a
  field are none.

A frame in which a module's own script ran could send what it was handed
out of the window by loading an address. That is why no script of a module
runs there. The frame (`lib/kernel/page.ts`) is sandboxed without an origin,
its policy allows one script by a random mark (Girovo's, written into the
frame's document) and no address at all, and a drawing cannot contain what
would reach one: no link, image, frame, form, script, `style` attribute or
event attribute, and no `url()` in an SVG shape. A button is always
`type="button"`. The module's style sheet is taken as it is; the frame's
policy keeps it from loading anything.

A drawing has at most 20,000 elements and texts, 40 levels of elements
(a text in the innermost is no level of its own), 40 attributes
per element, 2,000,000 characters of text and attribute values in all and
200,000 characters of style sheet. Checking it looks at no more than
200,000 list entries and attribute names, counting those it throws away. A
value that is looked at and then left out counts like one that is kept. A
drawing past any of these is refused whole (`girovo.page.too-large`) and
what was on the page stays. A single text longer than 20,000 characters is
cut.

A module cannot paint freely: no canvas, no script in the page, no pictures
other than SVG shapes it describes. A chart has to be SVG.

### The kit

None of Girovo's style sheets reach the frame. `lib/kernel/page-kit.ts`
is put into every page instead: classes that begin with `g-` for text
(`g-text`, `g-small`, `g-title`, `g-label`), rows (`g-list`, `g-row`),
amounts (`g-money`), controls (`g-select`, `g-check`, `g-button` with
`--primary`, `--tertiary`, `--danger`), messages (`g-alert` with `--warn`,
`--info`, `--error`) and icons (`g-symbol` with a glyph's name from Girovo's
icon face). `#g-body` scrolls and `#g-foot` stays at the bottom. The icon
face holds only the glyphs Girovo itself names (`components/icons.tsx`,
164 of them); another name shows as its first letter.

For a screen in line there is more: a section's head (`g-head` with
`g-head-title`, `g-head-sub`, `g-head-actions`), a row that is a button
(`g-rowbutton`, `g-chev`), a tag (`g-tag` with `--emphasis`, `--pending`),
a plate with initials (`g-avatar`), a bar (`g-track` with `g-w-0` to
`g-w-100`, since a drawing has no `style` attribute), fields (`g-field`,
`g-input`, `g-input--amount`), a round button for a glyph
(`g-iconbutton`), a menu the kit draws inside the frame (`g-menu-anchor`,
`g-menu`, `g-menu-item`, `g-scrim`), a choice of two or three
(`g-segmented`), figures in columns (`g-num`), one line cut short
(`g-truncate`) and text for screen readers only (`g-sr`).

Girovo hands the frame its colours as custom properties, its text face and
its icon face as bytes (`lib/kernel/page-look.ts`). A page so follows light
and dark and the colour the user picked without knowing either. The look a
module is told has four things: theme, language, locale, and whether amounts
are hidden. With amounts hidden a module draws dots; Girovo's rule is that a
hidden figure is not in the page at all.

### What a module may ask of Girovo

A module names Girovo's own contracts under `requires.contracts` in its
manifest, and the kernel answers only those, only at the major version
named, and only when `permissions.data` covers what the contract carries
(`HOST_DATA`). Everything else is refused with `kernel.not-granted`. The
version is written `^1`, `^1.0` or `1.0.0`; another form names nothing.

A module asks only while Girovo is asking it something or holds it open
for a page. An ask at any other time is refused (`kernel.not-active`), and
so is one past 32 that are not answered yet (`kernel.too-many`). That
includes the time a module starts up: `activate` asks Girovo nothing. A
call is not timed out while Girovo is still answering the module, and the
module's time starts over once Girovo has answered, so a save dialog the
user leaves open does not end it. A failure a module reports reaches
Girovo with a code, a message and an advice whatever the module sent;
without a code of its own it is `module.failed`.

| Contract | What it does | Carries |
|---|---|---|
| `girovo.page` | `draw`, `toast`, `close` for the module's open page; since 1.1 `layer` opens a dialog of Girovo's that the module draws into | nothing |
| `girovo.bookings` | `accounts`, `categories`, `bookings` in a span of days | `bookings`, `accounts` |
| `girovo.receipts` | `names` of the receipts at bookings; `zip` writes a ZIP of texts and receipts through the save dialog | `receipts` |
| `girovo.bank` | `load` asks to read an account's bookings for a span from the bank | `accounts` |
| `girovo.files` | `save` writes a table as a `.csv` file through the save dialog | nothing |
| `girovo.print` | `sheet` hands rows to Girovo's own document sheet for a PDF | nothing |
| `girovo.forecast` | `monthEnd`: the balance day by day to the end of the month and what is due | `balances`, `contracts` |
| `girovo.budgets` | `status` for the month on view, `form`, `set`; `show` and `showMonth` lead to the bookings | `budgets` |
| `girovo.contracts` | `list`; `rename`, `hide`, `restore`, `remind`; `candidates`, `preview`, `add` for a contract made by hand; `letter`, `letterOut` for a cancellation letter; `show` leads to the bookings | `contracts`, `bookings`, `accounts` |
| `girovo.storage` | `get`, `set` for the module's own small notes | nothing |

The answers come from `components/modules/ModuleBroker.tsx` and the pure
part in `lib/module-data.ts`. What it holds to:

- Nothing is answered while no profile is signed in. When a profile signs
  out, every module's worker is ended, so nothing a module read for one
  profile is there for the next.
- A booking reaches a module under a name made for the session (`b4kq2x-1`,
  `b4kq2x-2`, ...). Girovo's own key contains the bank's reference and
  stays in Girovo. Two bookings the bank reports alike get two names. A
  module gets day, amount, currency, name, IBAN, purpose, category, split
  parts and the note.
- A module never gets a receipt's file. It names receipts by id and Girovo
  writes them into the ZIP itself, each with the ending of the file Girovo
  keeps. A text in the ZIP ends in `.csv` or `.txt`, and the ZIP's own name
  in `.zip`, whatever the module calls them; a name is cut before its
  ending, never through it. A ZIP holds at most 100 MiB, texts and
  receipts as the bytes they are, every entry counted as often as it is
  named (`girovo.receipts.too-large`). A receipt
  kept with a booking the bank reports twice alike is listed with both.
- Whatever puts something of Girovo's in front of the user takes a press:
  the save dialog, the ZIP, the print and the question before a load are
  answered only while the module's page is open and the user has pressed
  or picked something on it within the last minute. Each press stands for
  one of them, and one is shown at a time. Without a press the answer is
  `girovo.no-press`, while another is showing `girovo.busy`, and the press
  that met something showing is spent, also where a load is asked for
  while another question stands (`lib/kernel/pages.ts`). A ZIP that took a
  while to read is saved only for the page that asked: one closed and
  opened again in between gets `girovo.page.not-open`.
- `girovo.bank` `load` only asks. Girovo shows its own dialog ("Umsätze
  für Steuerjahr laden?" with the account and the span), and the bank is
  asked after "Laden". The dialog takes no "Laden" in its first half
  second and goes when the page does. Only an account with Umsätze can be
  named. PIN and TAN stay Girovo's as with every load.
- A file is saved where the user says, through the system's dialog. A
  module names no path.
- A sheet is printed by Girovo in its own form, and says whose rows it
  holds: the foot names the module and its version, the reference begins
  with `MB-` where Girovo's own documents have `SK-`, and a file name that
  begins like one of Girovo's own documents gets `Modul_` before it. The
  module gives title, facts, rows and notes as text, cut to bounded
  lengths; more than 50,000 rows are refused. The seal covers every text
  on the sheet.
- A toast is shown under the module's name ("Steuerjahr: ..."), three in
  ten seconds at most.
- Texts of a module for the screen, the paper or a file's name lose
  control characters, the marks that turn a text's direction and the blank
  without width. What joins letters or emoji stays.
- What Girovo works out stays Girovo's. The forecast, the budgets and the
  contracts are found and kept by Girovo (`lib/forecast.ts`,
  `lib/budgets.ts`, `lib/recurring.ts`), since the alerts, the AI, the API
  and the phone use them too. A module is handed the result and draws it
  (`lib/module-screens.ts`).
- A write takes a press like a save dialog does: `set` for budgets,
  `rename`, `hide`, `restore`, `remind` and `add` for contracts, `letterOut`,
  `layer`, and every `show` that leaves the module's screen. What is
  written is read as someone else's words: a budget is whole cents of a
  category that can have one, a name loses control characters and is cut,
  a reminder's day is not in the past.
- A contract reaches a module under a name made for the session, like a
  booking. Girovo's own key for it contains the payee's account or creditor
  id and stays in Girovo. A module gets the creditor id and the mandate
  for the cancellation letter, and no IBAN of a payee.
- `girovo.budgets` answers for the month the Analyse shows, so it is
  answered only while the Analyse is there (`girovo.budgets.not-shown`
  otherwise).
- A cancellation letter is written by Girovo (`lib/cancel-letter.ts`). The
  module gets its text to show, and `letterOut` prints it through Girovo's
  sheet, copies it or opens the mail program. The letter carries the
  account holder's name, which no data kind hands out: both are answered
  only while the module has a layer open, which takes a press of the user.

### A module's own notes

`girovo.storage` keeps texts under keys for the module that asks: `get`
answers the text or nothing, `set` writes one or, with nothing, removes
it. A key is 1 to 64 of `A-Z a-z 0-9 _ . -`. A text has at most 16,000
bytes, a module at most 64 keys and 64,000 bytes in all, and all modules
together 128,000; past that `set` answers `saved: false`. A size is what
the text takes in the vault's file (its JSON in UTF-8), so a module's
notes never stand in the way of saving the vault. A module is answered 30
writes a minute (`girovo.storage.too-often`).

The notes lie in the profile (`moduleData`, `lib/module-store.ts`), under
the module's id, so they are encrypted with everything else, go into a
backup and travel with the sync. A module reads and writes only its own.
They stay when the module is removed and are there again when it comes
back. The module's information in Einstellungen → Updates says how many
entries there are, and "Daten löschen" removes them.

Verträge uses this for one thing, which groups are folded. Budgets and
contracts themselves are Girovo's data and are not kept here.

### Where a page shows

`page.analysis` is a place in the Analyse: one tile per module in use that
offers it, with the module's name and summary and "Öffnen"
(`components/modules/ModuleTiles.tsx`). The page opens in Girovo's drawer
(`components/modules/ModulePage.tsx`), which keeps the title bar, the
close button and Escape. The title bar says "Modul" beside the name: what
is under it is the module's, and Girovo asks for a PIN or a TAN only in
dialogs of its own. A module that is not installed has no tile. The worker
stays alive while its page is open.

Where there are no modules (Android, a browser) the app's own Steuerjahr
tile and drawer serve as before (`components/insights/TaxYear.tsx`).

Three more places are drawn in line, as part of Girovo's page
(`components/modules/ModuleSurface.tsx`). The frame is as tall as what the
module drew (the frame's script tells its height, at most 60,000 pixels),
has no ground of its own and does not scroll; Girovo's page does.

| Place | Where | What Girovo adds |
|---|---|---|
| `tile.analysis` | the Analyse, under the categories | nothing; `open` and `changed` carry the month on view |
| `tile.payments` | Zahlungen, beside paying | nothing |
| `page.payments` | Zahlungen: a row that leads to the module's view | the row (the module's name, and a line and a glyph the module may give with `line`), the title and the way back |

A module drawn in line has no dialog and no drawer of its own. For a form
it asks `girovo.page` `layer({ title, description, size })`: Girovo
opens its own dialog with a second frame, and the module draws into it
with `draw({ surface: 'layer', ... })`. Events from there carry
`surface: 'layer'`. The module closes it with `close({ surface: 'layer' })`,
and when the user closes it the module is told `changed({ what: 'layer',
open: false })`. One layer at a time, and opening one takes a press.
A drawing into the layer that says `keep: true` holds it open against a
press beside it, for a form with something typed in it.
Escape on a screen in line is told as an event of the type `escape`.

A menu is drawn by the module inside its frame with the kit's classes; it
cannot reach past the frame's edge. A module shows no logo of a company:
it has no pictures, so a contract has a plate with initials.

In the desktop app these screens are only the modules'. With a module
removed its place is empty: no Prognose, no Monatsbudgets, no row to
Verträge. What Girovo found and what the user set stays, and so do the
alerts and reminders. On Android and in a browser the built-in screens
serve (`components/insights/Forecast.tsx`, `components/Analysis.tsx`,
`components/Contracts.tsx`).

### The Prognose, Budgets and Verträge modules

All three come with the installer and can be removed.

- `girovo-forecast` offers `tile.payments` 1.0 and asks `girovo.forecast`
  with `balances` and `contracts`: the figure for the end of the month, the
  curve as SVG, the lowest day and what is still due.
- `girovo-budgets` offers `tile.analysis` 1.0 and asks `girovo.budgets`
  with `budgets`: the month's budgets with a bar each, and the form for
  setting them in a layer.
- `girovo-contracts` offers `page.payments` 1.0 and asks
  `girovo.contracts`, `girovo.bank` and `girovo.storage` with `contracts`,
  `bookings` and `accounts`: the list by group, a contract's bookings,
  renaming, hiding, the reminder, a contract made from a booking and the
  cancellation letter.

### The Steuerjahr module

`girovo-taxyear` offers `page.analysis` 1.0 and asks for all six of
Girovo's contracts with `accounts`, `bookings` and `receipts`. It is 19 KB
of script, installed on request, and its sources are in GirovoModules
(`modules/girovo-taxyear`). It puts a year's bookings together by
category, with split parts and the days each account has loaded, and gives
the result as CSV, as ZIP with receipts, or as PDF.

Someone who had Steuerjahr built in is told once in Mitteilungen
("Steuerjahr ist jetzt ein Modul" with "Installieren"). The note is for a
device that had Girovo before: one that has signed in to a bank, or that
Girovo 6 or 7 left its mark on (`components/settings/modules-store.ts`,
`MOVED`). It does not wait for a look at the channel's list. Where none
was made yet, the first "Installieren" only looks and shows what the
module is handed, and the second installs. The note goes away once the
module is installed or with "Ausblenden", and is not shown while a look
found no such module on the channel. The bell marks it until Mitteilungen
has shown it once; after that it stays in Mitteilungen without a mark.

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
- The MT940 and camt import are not in a module.
- A module's page has run in a headless Chrome only: the frame, the drawing,
  the events, a hostile drawing, and the Steuerjahr module in the design
  preview. Not seen yet: the app's own window and WebKitGTK on Linux.
- A module's page and its toasts are in the module's own words. The
  drawer's title bar marks the page as a module's and a toast begins with
  the module's name; nothing checks what the words say.
- The press that a save, a print or a load takes is any press or pick on
  the module's page within a minute. Girovo does not know which button it
  was.
- A module's frame title keeps the language the page was opened in.
- A page module's exports are not counted in the usage data.
- A module that is a whole tab of its own has no place yet.
- Which contract a module may write to is not shown before it is installed.
  The line names the data it reads; that it can rename a contract, set a
  budget or set a reminder after a press is said nowhere.
- The screens in line (their height, the layer, the menus) have run in a
  headless Chrome only.
- A module's notes travel with the sync as one field. A device with an
  older Girovo that syncs the same profile is expected to pass a field it
  does not know on untouched; that was not tried.
- With amounts hidden, what a module is handed still holds the figures:
  the module is told to draw dots and Girovo does not check that it does.
- A removed module's files stay in the store until the way back no longer
  names them.
- A module that fails while it reads shows the drop's usual "nothing found"
  line. The reason is in the console only.
