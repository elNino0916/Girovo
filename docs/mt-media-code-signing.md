# MT-Media code signing

Girovo's Windows programs are signed through Microsoft's Azure Artifact
Signing (formerly Trusted Signing) with MT-Media's certificate profile. This
page covers how that works, how builds get signed, how Girovo knows its own
programs by it, and how to take the certificate used up to 7.2 off a PC.

## The profile

| | |
|---|---|
| Account / certificate profile | `MT-Media` / `MT-Media` (Public Trust) |
| Region, endpoint | North Europe, `https://neu.codesigning.azure.net/` |
| Timestamp | `http://timestamp.acs.microsoft.com` (RFC 3161, SHA-256) |
| Who may sign | the Entra app `girovo-github-signing`, role *Artifact Signing Certificate Profile Signer* on the profile alone |
| How it signs in | GitHub OIDC, subject `repo:elNino0916@84574414/Girovo@1311219100:environment:signing` |

There is no private key to keep: it never leaves Azure, and no client secret
exists. Windows trusts the chain without anything being installed. SmartScreen
still goes by reputation, which a new publisher has to earn.

### Who MT-Media is in a signature

Azure signs with certificates that live about 72 hours and change all the
time, so a thumbprint says nothing. What stays is in
`src-tauri/signing/artifact-signing.json`, which the scripts and the app both
read:

- `publisher`: the certificate's common name, as Azure verified it.
- `identityEku`: the profile's durable identity, an extended key usage below
  `1.3.6.1.4.1.311.97.` that only this profile's certificates carry. It is
  compared whole. `1.3.6.1.4.1.311.97.1.0` is on every public Artifact
  Signing certificate and proves nothing.

**While either is `null`, nothing is signed** (the signing job stops before it
signs in to Azure) **and no program counts as MT-Media's.** To fill them in, in
PowerShell 7 on a PC whose `az login` may sign with the profile:

```powershell
pwsh -File scripts/azure-signing-identity.ps1
```

It has a tiny library of its own signed, reads the identity from that and
prints the two values. They are public: every signed program shows them. They
are never taken over from an installer or an update that is being checked.

A profile that is deleted and made anew gets another identity EKU. The app then
needs a release with the new value, so don't recreate the profile without need.

## How a signature is checked

`scripts/sign-windows.mjs` (the build) and `src-tauri/src/api/signature.rs`
(the app, with `WinVerifyTrust`) ask for the same:

1. a valid Authenticode signature, so the file is what was signed;
2. a certificate chain Windows trusts;
3. a valid RFC 3161 timestamp;
4. the expected publisher;
5. the exact identity EKU.

A signature outlives its certificate because of the timestamp: Windows checks
whether the certificate was valid when the file was signed.

The app needs this for one thing: it knows its own helper `girovo-mcp.exe` by
it (`docs/girovo-api.md`). The updater does not look at it (below).

## Signing builds

What gets signed, in order: `Girovo.exe`, `girovo-update.exe`,
`girovo-mcp.exe` and the uninstaller, before NSIS packs them; then the
installer `Girovo-<version>-Setup.exe`. Tauri's bundler does this through its
`signCommand`, which `scripts/dist-desktop.mjs --sign` hands to it in a
temporary config file and which calls `scripts/sign-windows.mjs` for each
file. The committed `tauri.conf.json` never signs, so a build without
`--sign` is exactly the unsigned build. The blockmap, the update manifest and
the checksums are made after signing, so they are those of the signed
installer.

SignTool loads Microsoft's client, `Microsoft.ArtifactSigning.Client` 1.0.151
from nuget.org, which `scripts/artifact-signing.mjs` fetches and holds to a
pinned SHA-512. It needs the x64 .NET 10 runtime and an x64 SignTool from
10.0.22621 on (not 20348). The client may use the Azure CLI's sign-in only.

After each signature the file is checked as above. A file that can't be signed
after three tries, or fails a check, fails the build: there is no fallback to
another certificate or to an unsigned file. A file that already carries a good
signature of ours is not signed again. Every file gets one line in
`dist/signing-log.jsonl`.

### On GitHub

1. The build job (`npm ci`, cargo) builds the programs only
   (`dist-desktop.mjs --no-bundle`). It cannot sign.
2. The signing job (`environment: signing`) is the only one with
   `id-token: write`. It first makes sure that the commit is on `main` (for a
   nightly: on `main`, `nightly` or `girovo-next`), takes
   the programs, and only those (`scripts/take-programs.mjs`), from the build
   job, installs the Tauri CLI alone, signs in with `azure/login`, packs and
   signs, and signs out. Then `scripts/check-installed.mjs` installs the
   Setup.exe on the runner, checks every program it put there, the uninstaller
   included, and uninstalls it. Its actions are pinned to commits.

The `signing` environment needs the owner's approval for every run and accepts
runs from `main` only. The repository secrets `AZURE_CLIENT_ID`,
`AZURE_TENANT_ID` and `AZURE_SUBSCRIPTION_ID` name the Entra app; they are
IDs, not passwords.

| Run | Windows installer |
|---|---|
| `build-development.yml`, every push | unsigned |
| `build-development.yml` by hand, `sign` | development version, signed, **published nowhere** |
| `build-development.yml` by hand, `release` | release version, signed, published nowhere |
| `nightly.yml`, every night | unsigned, published as a nightly |
| `nightly.yml` by hand | unsigned, published |
| `nightly.yml` by hand, `sign` | signed, **published** |

Nothing is signed unless someone ticks `sign` (or `release`) when starting the
run. Nightlies and Girovo Next are started from `main` as always, with the
branch to build in the `branch` field; with `sign`, a commit that is on none of
`main`, `nightly` and `girovo-next` stops the run at once. Whoever may push to
these branches can have code signed once the owner approves the run, so look at
what is built before approving. A branch needs this page's scripts to be signed.

### A signed test build, published nowhere

Actions → *Build development artifacts* → *Run workflow*, branch `main`,
`sign` on, `release` off. Approve the `signing` environment when the run asks
for it. The run's artifacts then hold
`Girovo-<version>-dev.<run>-windows` (the installer) and
`…-windows-signing-log`.

### On a PC

Anyone with the Signer role on the profile, the Azure CLI and the .NET 10
runtime can sign, but releases come from GitHub.

```powershell
az login
node scripts/artifact-signing.mjs install "$env:LOCALAPPDATA\artifact-signing"
$env:ARTIFACT_SIGNING_DLIB = "$env:LOCALAPPDATA\artifact-signing\client\bin\x64\Azure.CodeSigning.Dlib.dll"
node scripts/sign-windows.mjs --check     # tools and identity there?
npm run desktop:dist -- --sign            # build, sign, check: dist/Girovo-<version>-Setup.exe
node scripts/sign-windows.mjs --verify dist/release-7.3.0   # check release files, sign nothing (needs no sign-in)
```

`--sign` and `--verify` accept only Girovo's own file names
(`Girovo-*-Setup.exe`, `Girovo*.msi`, `Girovo.exe`, `girovo-update.exe`,
`girovo-mcp.exe`) in the folders you give. Tauri's `signCommand` signs only
files inside this checkout, the temp folder (the uninstaller) and Tauri's own
NSIS folder.

## The updater

An update is checked before anything runs it, signed or not: the installer's
SHA-256 must match the update manifest, and the manifest must carry a valid
Ed25519 signature from Girovo's update keys (`docs/updater-v2.md`).
`girovo-update.exe` checks the hash once more right before it starts the
installer. Neither looks at the Authenticode signature, and no released
version ever did, so copies signed with the old certificate take updates
signed through Azure **without a release in between**.

The old thumbprint was compared in one place, where the app recognises
`girovo-mcp.exe`. Both come from the same installer, so they always match.

## Checking a signature by hand

```powershell
$s = Get-AuthenticodeSignature .\Girovo-7.3.0-Setup.exe
$s | Format-List Status, SignerCertificate, TimeStamperCertificate
($s.SignerCertificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' }).EnhancedKeyUsages.Value
```

`Status` must be `Valid`, and the last list must hold the `identityEku` from
`artifact-signing.json`.

## If signing is misused

1. In Azure, take the Signer role from `girovo-github-signing` (or delete its
   federated credential) at once.
2. Revoke the certificates in question on the profile. A revocation date before
   the misuse makes everything signed from then on invalid, good files included.
3. Find out how it happened, then give the role back and ship a new release.

Girovo's updates do not depend on any of this: they are protected by the
Ed25519 update keys, so nobody can push an update with a signature alone.

## The certificate used up to 7.2

Until 7.2 the programs carried a self-signed certificate of MT-Media
(thumbprint `07995B7408F1482085F8DC239DEC4294F0CAF149`, valid until
2028-11-14), which Windows trusts only where someone installed it. Nothing in
Girovo uses or accepts it any more. The secrets `MT_MEDIA_PFX_BASE64` and
`MT_MEDIA_PFX_PASSWORD` are unused; delete them by hand once a build signed
through Azure has been tested.

Einstellungen → Sicherheit → Signatur could put it into `LocalMachine\Root`
and `LocalMachine\TrustedPublisher` through a small program of its own,
`girovo-cert.exe`. Both are gone: an antivirus product flagged that program
(`Gen:Variant.Fugrafa.379584`, 2027-01-01). The installer deletes
`girovo-cert.exe` from an earlier version's folder
(`src-tauri/windows/installer-hooks.nsh`). An installed certificate stays where
it is. To remove it, in an elevated PowerShell:

```powershell
'Root', 'TrustedPublisher' | ForEach-Object { "Cert:\LocalMachine\$_\07995B7408F1482085F8DC239DEC4294F0CAF149" } | Where-Object { Test-Path $_ } | Remove-Item
```

This deletes the certificate with exactly this thumbprint and no other.
