# Android handoff — 2026-11-30

## Starting point

The consolidated Windows/Backend work was merged to `main` as
`aa6b47c0763413d7527e8d7d61f706d16b982ace`. Windows has an Electron UI,
signed device authentication, split routing, WireGuard/UDP transport, 2–5 Iran
entries, adaptive relay and a selectable non-Iran egress. All 12 CI checks on
the pre-merge head passed. Physical Windows and Iran/egress field acceptance,
trusted signing certificate, payment drill and closed beta are open in
`RELEASE_CHECKLIST.md`. The managed catalog has a starter dataset and import
support, not a verified multi-thousand-title dataset.

There was no Android application in `main`. This branch adds only a separate
Java Android development shell with no Internet/VPN permission. It does not
connect, authenticate, route, or claim any field test. The repository's CI
does not build Android yet.

## Contract and implementation order

1. Create Android-only device enrollment, signed device proof, refresh and
   protected token/key storage using Android Keystore. Reuse Backend contracts
   rather than desktop's Electron secrets. Test revocation and replay.
2. Expose authenticated `POST /api/v1/vpn/nodes`,
   `/api/v1/vpn/authorize-multi` and `/api/v1/vpn/disconnect`. Multi-authorize
   accepts `client_public_key`, `path_count` 2–5, optional `country_code`
   and `region`. It returns a logical group with multiple Iran entry
   endpoints, one egress WireGuard identity/IP, relay port, and a short lease.
3. Implement `VpnService` with explicit user consent, foreground notification,
   safe TUN lifecycle and an audited, pinned WireGuard userspace engine.
   Protect local private keys. Never send them to Backend.
4. Implement Android multipath framing compatible with the existing agent:
   authenticated session identifier, sequence number, bounded deduplication
   and stable egress NAT tuple. Plain parallel WireGuard peers are not a
   compatible substitute for the current shared-session relay design.
5. Apply per-app allow/disallow routing through Android VpnService, IPv4/IPv6
   and DNS leak policy, metered-network handling, sleep/roaming recovery,
   reconnect/lease renewal and clean stop. Decide whether to include launchers
   and updates as separate user-selectable apps; no traffic blocking policy
   has been specified.
6. Integrate catalog search, countries/regions, account/subscription status,
   diagnostics and explicit error states. Add Android unit/instrumented tests,
   emulator and physical device smoke tests, then signed release pipeline.

## Release acceptance

Prove authenticated enroll/revoke, handshake and bidirectional TCP/UDP through
Iran entry and foreign egress, route switch on loss without changing gateway
IP, recovery on Wi-Fi/mobile change, DNS/IPv6 behavior, app-only routing and
cleanup after service death. Test at least one physical Android device and two
independent Iran paths. No Android beta is ready until these are complete.

## Current result

Branch: `codex/android-client-foundation`.
Files: `android/` starter and this handoff. Build/test status: not run because
the local execution environment was unavailable. No Android VPN is claimed.
