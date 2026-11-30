# HoaxConnect 0.0.1 Beta for invited Windows testers

This beta is an **unsigned, manual Windows installer**. A GitHub pre-release
in this public repository is publicly visible even if its intended audience
is a small group of friends. It is not the signed commercial release.

## Before creating the tag

1. Merge the reviewed version and workflow changes to `main`. Require the
   Windows and Backend jobs to pass on that exact commit.
2. Bring up the Backend and Admin on `api.hoaxnet.ir`; confirm its TLS
   certificate, readiness, and a disposable account. Verify the actual VPN
   node and route group before asking testers to connect.
3. From the reviewed `main` commit, create and push the exact tag
   `beta/v0.0.1`. This runs the Windows workflow and publishes a GitHub
   pre-release named **HoaxConnect 0.0.1 Beta** only after the installer smoke
   test, Backend tests, and differential package check succeed.
4. Download `HoaxConnect-0.0.1-Setup.exe` and its `.sha256` from that release.
   In PowerShell, run `Get-FileHash .\HoaxConnect-0.0.1-Setup.exe -Algorithm
   SHA256` and compare it with the release checksum.

## Installing on a friend's PC

- Windows 10/11 x64 is required. The installer adds a privileged tunnel
  service and requires an administrator to approve installation. Windows may
  show an unknown-publisher warning because this build has no code-signing
  certificate. Only download from the project's own GitHub release.
- Exit HoaxConnect before installing. If a version newer than 0.0.1 is already
  installed, back up user settings and uninstall it first; automatic updates
  never downgrade. Then run the 0.0.1 installer manually.
- This beta deliberately does not query or install updates from the older
  `hoaxnet.ir/updates/` feed. Future beta builds also require manual install.
- Check the installed app version, sign in with a test account, and verify
  connection and disconnection. Record failures without sharing credentials
  or private keys.

Do not tag or publish the installer while the Backend is unavailable. This
workflow does not publish the updater's `latest.yml` or blockmap to the live
update feed. A later signed release needs the separate signing workflow and
certificate.
