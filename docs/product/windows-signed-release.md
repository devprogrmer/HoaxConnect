# Signed Windows release

HoaxConnect release artifacts are built by the `Signed Windows release`
workflow. The workflow refuses to build a release when signing credentials are
missing and never falls back to an unsigned or self-signed public installer.

## Required GitHub Actions secrets

- `WINDOWS_CERTIFICATE_BASE64`: base64 representation of the password-protected
  PFX code-signing certificate;
- `WINDOWS_CERTIFICATE_PASSWORD`: PFX password;
- `WINDOWS_CERTIFICATE_THUMBPRINT`: the 40-character SHA-1 certificate
  thumbprint, without spaces.

The certificate subject must contain `HoaxConnect`. Use an organization or EV
code-signing certificate from a Windows-trusted certificate authority for a
public release. Store the private key only in GitHub Secrets or a supported
hardware/cloud signing service; never commit the PFX or its password.

On a trusted Windows machine, the PFX can be encoded for the secret with:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes('HoaxConnect-signing.pfx')) |
  Set-Clipboard
```

## Enforced release checks

The workflow builds the service, helper, application and NSIS installer and
then requires all HoaxConnect executables to have:

- a valid Authenticode signature;
- the configured certificate thumbprint;
- a subject containing `HoaxConnect`;
- at least 30 days of certificate validity remaining;
- a trusted timestamp.

It separately verifies `latest.yml`, installer size and SHA-512, and the
differential blockmap. The desktop updater accepts only NSIS differential
updates and Electron Builder embeds the expected publisher identity so Windows
rejects an installer signed by another publisher.

Regular pull-request CI tests the policy against an Authenticode-valid Windows
binary and proves that post-signing modification and a wrong thumbprint are
rejected. Tagging `vX.Y.Z` publishes artifacts only after every signing and
update-integrity check passes.
