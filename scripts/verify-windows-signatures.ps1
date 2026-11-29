param(
  [Parameter(Mandatory = $true)]
  [string[]] $Paths,
  [Parameter(Mandatory = $true)]
  [ValidatePattern('^[A-Fa-f0-9]{40}$')]
  [string] $ExpectedThumbprint,
  [string] $ExpectedSubjectPattern = '',
  [switch] $RequireTimestamp,
  [int] $MinimumValidityDays = 30
)

$ErrorActionPreference = 'Stop'
$expected = $ExpectedThumbprint.Replace(' ', '').ToUpperInvariant()
$results = @()

foreach ($inputPath in $Paths) {
  $resolved = (Resolve-Path -LiteralPath $inputPath -ErrorAction Stop).Path
  $signature = Get-AuthenticodeSignature -LiteralPath $resolved
  if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid) {
    throw "SIGNATURE_INVALID path=$resolved status=$($signature.Status) message=$($signature.StatusMessage)"
  }
  if ($null -eq $signature.SignerCertificate) {
    throw "SIGNER_CERTIFICATE_MISSING path=$resolved"
  }
  $actual = $signature.SignerCertificate.Thumbprint.Replace(' ', '').ToUpperInvariant()
  if ($actual -ne $expected) {
    throw "SIGNER_THUMBPRINT_MISMATCH path=$resolved expected=$expected actual=$actual"
  }
  if ($ExpectedSubjectPattern -and $signature.SignerCertificate.Subject -notmatch $ExpectedSubjectPattern) {
    throw "SIGNER_SUBJECT_MISMATCH path=$resolved subject=$($signature.SignerCertificate.Subject)"
  }
  if ($signature.SignerCertificate.NotAfter.ToUniversalTime() -lt [DateTime]::UtcNow.AddDays($MinimumValidityDays)) {
    throw "SIGNING_CERTIFICATE_EXPIRES_TOO_SOON path=$resolved expires=$($signature.SignerCertificate.NotAfter.ToUniversalTime().ToString('O'))"
  }
  if ($RequireTimestamp -and $null -eq $signature.TimeStamperCertificate) {
    throw "TRUSTED_TIMESTAMP_MISSING path=$resolved"
  }
  $results += [PSCustomObject]@{
    path = $resolved
    status = $signature.Status.ToString()
    subject = $signature.SignerCertificate.Subject
    thumbprint = $actual
    expiresAt = $signature.SignerCertificate.NotAfter.ToUniversalTime().ToString('O')
    timestampSubject = if ($signature.TimeStamperCertificate) { $signature.TimeStamperCertificate.Subject } else { $null }
  }
}

$results | ConvertTo-Json -Depth 4
