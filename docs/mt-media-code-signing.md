# MT-Media code signing

Girovo's Windows programs are signed with MT-Media's own code-signing
certificate. This page covers what that certificate is, how to take it off a
PC that has it installed, how builds get signed and what to do when it
expires or leaks.

## The certificate

| | |
|---|---|
| Subject | CN=MT-Media, O=MT-Media, OU=Software Development, L=Mömlingen, S=Bayern, C=DE |
| Key | RSA 3072, signed with SHA-256 |
| Use | Code Signing only (EKU 1.3.6.1.5.5.7.3.3), key usage Digital Signature |
| Basic constraints | end entity (not a CA), marked critical |
| Valid | 2026-11-14 to 2028-11-14 |
| Thumbprint (SHA-1) | `07995B7408F1482085F8DC239DEC4294F0CAF149` |
| Fingerprint (SHA-256) | `0F12F14D595982FF1B017F860169A51EBD464CEAA60230E04192B7E2E0895AB5` |

The public part is in the repository at
`src-tauri/signing/MT-Media-CodeSigning.cer`. Girovo knows it by its
thumbprint (`src-tauri/src/api/mt_media.rs`).
The private key (`MT-Media-CodeSigning.pfx`) exists in two places only: the
owner's PC (`Cert:\CurrentUser\My`, plus a password-protected backup outside
the repository) and the `signing` environment on GitHub. It must never be in
the repository, the app, the installer, an update or a release asset: anyone
holding it can sign programs that every PC with the certificate installed
accepts as MT-Media's.

### Why it is self-signed

A certificate from a public certification authority would be trusted by
every Windows PC without any installing, but it needs a verified company
and costs money every year. MT-Media issued this one itself. Windows
therefore trusts it only on PCs where someone installed it on purpose. On
every other PC, a signed Girovo shows the signature in the file's
properties, but Windows reports the publisher as unverified.

Because the certificate is an end entity and allows Code Signing only,
putting it into the trusted root store does not let it vouch for other
certificates: what it can sign is code, with this one key.

## Girovo no longer installs it

Up to 7.2, Einstellungen → Sicherheit → Signatur could put the certificate
into `LocalMachine\Root` and `LocalMachine\TrustedPublisher` through a small
program of its own, `girovo-cert.exe`. Both are gone: an antivirus product
flagged that program (`Gen:Variant.Fugrafa.379584`, 2027-01-01). The installer
deletes `girovo-cert.exe` from an earlier version's folder
(`src-tauri/windows/installer-hooks.nsh`).

Girovo works the same with and without the certificate. SmartScreen and
antivirus products judge by reputation and their own rules, not by a
self-signed certificate.

### Removing it from a PC

An update to Girovo leaves an installed certificate where it is. To remove it,
in an elevated PowerShell:

```powershell
'Root', 'TrustedPublisher' | ForEach-Object { "Cert:\LocalMachine\$_\07995B7408F1482085F8DC239DEC4294F0CAF149" } | Where-Object { Test-Path $_ } | Remove-Item
```

This deletes the certificate with exactly this thumbprint and no other.

## Signing builds

Signing uses Microsoft's SignTool (Authenticode): a SHA-256 file digest, an
RFC 3161 timestamp with a SHA-256 digest (DigiCert's server, Sectigo's as a
second), and the certificate found by thumbprint in `Cert:\CurrentUser\My`.
`scripts/sign-windows.mjs` does the signing. After each signature it checks
the file with `signtool verify /pa` and `Get-AuthenticodeSignature`: the
signer must be this certificate, and the timestamp must be there. A file
that fails either check, or that could not be timestamped, fails the build.
Every file gets one line in `dist/signing-log.jsonl` with its name, SHA-256,
thumbprint, publisher, result and timestamp.

What gets signed, in order: `Girovo.exe`, `girovo-update.exe`,
`girovo-mcp.exe` and the uninstaller, before NSIS packs them; then the
installer `Girovo-<version>-Setup.exe`. Tauri's bundler does this through
its `signCommand`, which `scripts/dist-desktop.mjs --sign` hands to it in a
temporary config file. The committed `tauri.conf.json` never signs, so a
build without `--sign` is exactly the unsigned build. The blockmap and the
update manifest are made after signing, so their hashes are those of the
signed installer.

### On the owner's PC

```bash
node scripts/sign-windows.mjs --check     # SignTool there, certificate with key in CurrentUser\My?
npm run desktop:dist -- --sign            # build, sign, check: dist/Girovo-<version>-Setup.exe
node scripts/sign-windows.mjs --sign dist/release-7.0.0     # sign Girovo's release files in a folder
node scripts/sign-windows.mjs --verify dist/release-7.0.0   # check them, sign nothing
```

`--sign` and `--verify` accept only Girovo's own file names
(`Girovo-*-Setup.exe`, `Girovo*.msi`, `Girovo.exe`, `girovo-update.exe`,
`girovo-mcp.exe`) in the folders you give. Everything else in those folders
is left alone. Tauri's `signCommand` signs only files inside this checkout,
the temp folder (the uninstaller) and Tauri's own NSIS folder.

If the certificate is missing from `CurrentUser\My`, import the backup:

```powershell
Import-PfxCertificate -FilePath <backup>\MT-Media-CodeSigning.pfx -CertStoreLocation Cert:\CurrentUser\My
```

PowerShell asks for the PFX password itself.

### On GitHub

The private key is in the repository's `signing` environment as two secrets:
`MT_MEDIA_PFX_BASE64` (the PFX, base64) and `MT_MEDIA_PFX_PASSWORD`. The
environment needs the owner's approval for every run and accepts runs from
`main` only. Both workflows run from `main`.

The Windows build is split so that no third-party package runs next to the
key:

1. The build job (`npm ci`, cargo, no secrets) builds the programs only:
   `dist-desktop.mjs --no-bundle`. It uploads `Girovo.exe`, the two helpers,
   ONNX Runtime, the category model and `package.json`.
2. The signing job (`environment: signing`) checks out the same commit and
   downloads those programs. It installs the Tauri CLI alone into a temp
   folder (`--ignore-scripts`), with no `npm ci` and no cargo build.
   `scripts/ci-signing-cert.ps1 import` puts the key into the runner's
   `CurrentUser\My` (not exportable) and the public certificate into the
   runner's Root and TrustedPublisher, so the checks can pass. Then
   `dist-desktop.mjs --bundle-only --sign` packs and signs, and the step
   `ci-signing-cert.ps1 forget` takes the key out again. The signing log is
   kept as an artifact for 30 days.

Which runs sign:

- `nightly.yml` started by hand (nightly, Next, preview), on a branch that
  has `scripts/sign-windows.mjs`. Scheduled nights build unsigned, so a night
  never waits for an approval.
- `build-development.yml` with `release=true`, the stable release build.
  Development builds of every push stay unsigned.

Branches without `scripts/sign-windows.mjs` (5.x, 6.x) build as before.

#### Setting up the environment (once)

Repository → Settings → Environments → New environment `signing`:

- Required reviewers: the owner.
- Deployment branches and tags: selected, `main`.
- Secrets: `MT_MEDIA_PFX_BASE64` and `MT_MEDIA_PFX_PASSWORD`.

In a terminal, from the folder with the PFX:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$PWD\MT-Media-CodeSigning.pfx")) | gh secret set MT_MEDIA_PFX_BASE64 --env signing
gh secret set MT_MEDIA_PFX_PASSWORD --env signing    # gh asks for the value; type the PFX password
```

## The updater

An update is checked before anything runs it, signed or not: the installer's
SHA-256 must match the update manifest, and the manifest must carry a valid
Ed25519 signature from Girovo's update keys (`docs/updater-v2.md`).
`girovo-update.exe` checks the hash once more right before it starts the
installer. Requiring the Authenticode signature as well would break every
PC without the certificate, where Windows reports a self-signed signature as
untrusted, and every unsigned nightly. So the updater does not require it.

## Checking a signature by hand

```powershell
Get-AuthenticodeSignature .\Girovo-7.0.0-Setup.exe | Format-List Status, SignerCertificate, TimeStamperCertificate
& "C:\Program Files (x86)\Windows Kits\10\bin\10.0.26100.0\x64\signtool.exe" verify /pa /v .\Girovo-7.0.0-Setup.exe
```

The signer's thumbprint must be `07995B7408F1482085F8DC239DEC4294F0CAF149`.
On a PC without the certificate installed, `Status` is `UnknownError` and
SignTool reports an untrusted root. The signature is still intact. Windows
just does not trust its issuer. Right-click → Properties → Digital
Signatures shows the same thing.

## Expiry and renewal

The certificate is valid until **2028-11-14**. Signatures made before then
stay valid after it, because each carries an RFC 3161 timestamp. Before it
expires:

1. Make a new certificate (same subject, RSA 3072, Code Signing, end entity).
2. Put its `.cer` at `src-tauri/signing/MT-Media-CodeSigning.cer` and update
   `THUMBPRINT` in `src-tauri/src/api/mt_media.rs`, `scripts/sign-windows.mjs`
   and `scripts/ci-signing-cert.ps1`.
3. Replace the two secrets in the `signing` environment and the certificate
   in `CurrentUser\My`.

## If the private key leaks

1. Delete the two secrets from the `signing` environment at once, and the
   certificate from `CurrentUser\My` on every machine that has it.
2. Tell users who installed the certificate to remove it (the PowerShell
   line above), say why on girovo.de, and
   ship a release that marks the old certificate as no longer trusted.
3. Make a new certificate as under renewal, and sign the next release with it.
4. Anything signed with the old key after the leak must be treated as not
   from MT-Media, even though its signature looks valid.

Girovo's updates do not depend on this certificate. They are protected by
the Ed25519 update keys, so a leaked code-signing key cannot push an update
to anyone.
