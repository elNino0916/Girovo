# Reads who MT-Media is in an Azure Artifact Signing signature: the publisher
# and the durable identity EKU of the certificate profile, for
# src-tauri/signing/artifact-signing.json (docs/mt-media-code-signing.md).
#
#   pwsh -File scripts/azure-signing-identity.ps1
#       makes a tiny library of its own, signs it with the profile named in
#       artifact-signing.json as whoever `az login` is signed in as, and reads
#       that signature. The identity is the profile's own, since this script
#       had the file signed itself. Needs: PowerShell 7, the Azure CLI, the
#       ArtifactSigning module and the role "Artifact Signing Certificate
#       Profile Signer".
#   pwsh -File scripts/azure-signing-identity.ps1 -File <program>
#       reads a program signed before. Only for one you signed with this
#       profile yourself: any other gives somebody else's identity.
#
# It changes nothing: not the config, not the program, nothing in Azure. What
# it prints is public, it is in every signed program.

param([string]$File)

$ErrorActionPreference = 'Stop'
$config = Get-Content -Raw (Join-Path $PSScriptRoot '..\src-tauri\signing\artifact-signing.json') | ConvertFrom-Json
$general = '1.3.6.1.4.1.311.97.1.0'
$temp = $null

try {
  if ($File) {
    $sample = (Resolve-Path -LiteralPath $File).Path
  } else {
    if ($PSVersionTable.PSVersion.Major -lt 7) { throw 'Start this with PowerShell 7 (pwsh).' }
    if (-not (Get-Command Invoke-ArtifactSigning -ErrorAction SilentlyContinue)) {
      throw 'The ArtifactSigning module is missing: Install-Module ArtifactSigning -Scope CurrentUser'
    }
    $temp = Join-Path ([IO.Path]::GetTempPath()) ("girovo-identity-" + [guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory $temp | Out-Null
    $sample = Join-Path $temp 'GirovoIdentitySample.dll'
    Add-Type -TypeDefinition 'public static class GirovoIdentitySample { }' -OutputAssembly $sample -OutputType Library
    Invoke-ArtifactSigning -Endpoint $config.endpoint -CodeSigningAccountName $config.account -CertificateProfileName $config.profile `
      -Files $sample -FileDigest SHA256 -TimestampRfc3161 $config.timestamp -TimestampDigest SHA256 | Out-Host
  }

  $signature = Get-AuthenticodeSignature -LiteralPath $sample
  $certificate = $signature.SignerCertificate
  if ($signature.Status -ne 'Valid') { throw "The signature is not valid: $($signature.Status). $($signature.StatusMessage)" }
  if (-not $signature.TimeStamperCertificate) { throw 'The signature has no timestamp.' }
  $ekus = @($certificate.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' } | ForEach-Object { $_.EnhancedKeyUsages } | ForEach-Object { $_.Value })
  if ($ekus -notcontains $general) { throw 'This is no public Azure Artifact Signing signature.' }
  $identity = @($ekus | Where-Object { $_ -match '^1\.3\.6\.1\.4\.1\.311\.97\.(?!1\.)\d+(\.\d+){2,}$' })
  if ($identity.Count -ne 1) { throw "Expected exactly one identity EKU, found $($identity.Count): $($ekus -join ', ')" }

  Write-Host ''
  Write-Host "Subject:  $($certificate.Subject)"
  Write-Host "Issuer:   $($certificate.Issuer)"
  Write-Host "Valid:    $($certificate.NotBefore) to $($certificate.NotAfter)"
  if ($File) { Write-Warning "Use this only if you signed $File with the profile $($config.account)/$($config.profile) yourself." }
  Write-Host ''
  Write-Host 'For src-tauri/signing/artifact-signing.json:'
  [pscustomobject]@{ publisher = $certificate.GetNameInfo('SimpleName', $false); identityEku = $identity[0] } | ConvertTo-Json
} finally {
  if ($temp) { Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue }
}
