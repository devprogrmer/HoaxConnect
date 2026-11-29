$ErrorActionPreference = 'Stop'
$verifier = Join-Path $PSScriptRoot 'verify-windows-signatures.ps1'
$signedSystemBinary = Join-Path $env:SystemRoot 'System32\where.exe'
$signature = Get-AuthenticodeSignature -LiteralPath $signedSystemBinary
if ($signature.Status -ne 'Valid') { throw 'Windows test fixture is not Authenticode-valid.' }
$thumbprint = $signature.SignerCertificate.Thumbprint

& $verifier -Paths $signedSystemBinary -ExpectedThumbprint $thumbprint -MinimumValidityDays -36500 | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'Valid signed fixture was rejected.' }

$temporary = Join-Path $env:RUNNER_TEMP 'hoaxconnect-signature-policy.exe'
Copy-Item -LiteralPath $signedSystemBinary -Destination $temporary -Force
[IO.File]::OpenWrite($temporary).Dispose()
Add-Content -LiteralPath $temporary -Value 'tampered-after-signing' -NoNewline

$failed = $false
try { & $verifier -Paths $temporary -ExpectedThumbprint $thumbprint -MinimumValidityDays -36500 | Out-Null }
catch { $failed = $true }
if (-not $failed) { throw 'Tampered Authenticode fixture was accepted.' }

$wrong = ('0' * 40)
$failed = $false
try { & $verifier -Paths $signedSystemBinary -ExpectedThumbprint $wrong -MinimumValidityDays -36500 | Out-Null }
catch { $failed = $true }
if (-not $failed) { throw 'Wrong publisher thumbprint was accepted.' }

Write-Host 'WINDOWS_SIGNATURE_POLICY_VERIFIED'
