# Windows client lifecycle

HoaxConnect 0.4.4 owns a bounded Windows lifecycle for the packaged client and
its privileged tunnel service.

## Runtime contract

- Only one Electron instance runs. Closing the window hides it to the tray;
  explicit **Quit** performs tunnel cleanup before process exit.
- The packaged client registers a hidden login startup entry and remains
  controllable from the tray.
- Windows suspend disconnects the Backend lease and the local generation.
  Resume runs force-recovery before another connection can be created.
- Every Electron startup invokes the service recovery command. This removes an
  orphaned generation left by an earlier renderer/main-process crash without
  accepting a caller-provided process, route or file target.
- A service stop or Windows shutdown always runs the coordinator recovery path.
  The routing engine is in a kill-on-close Windows Job, so a service crash also
  terminates only its owned engine process.
- Lease expiry remains enforced independently inside the Windows service when
  Electron is unavailable.

## Owned cleanup

Recovery stops the owned routing process and multipath proxy and deletes the
active generated configuration. Process exit removes the engine-owned TUN,
per-application routes, DNS interception and firewall state. The uninstaller
waits for service shutdown, deletes the service, and removes the protected
HoaxConnect tunnel directory on a real uninstall; upgrade installs preserve the
identity directory.

## Verification

The Windows workflow verifies Electron lifecycle behavior, recovery protocol,
service restart, packaged installation, silent uninstall, service removal and
owned-state removal. The release still requires a physical Windows 10 and
Windows 11 pass with real game traffic before public availability.
