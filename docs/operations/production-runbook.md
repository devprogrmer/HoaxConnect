# Production operations and recovery runbook

This runbook is the release contract for the HoaxConnect control plane. Never
operate production directly from an uncommitted working tree.

## Routine checks

1. Run `sudo scripts/status.sh --json` and require `health=ready`, the API bound
   to `127.0.0.1:3100`, PostgreSQL not published, and the persistent volume
   present.
2. Review Admin alerts, offline nodes, active route groups and audit events.
3. Create `sudo scripts/backup.sh` at least daily and before every update.
   Copy the mode-0600 archive to encrypted off-host storage with restricted
   retention access.
4. Alert before TLS expiry, disk exhaustion, a stale node heartbeat, unhealthy
   route transport, or a failed backup.

## Deployment and rollback

- Install with `scripts/install.sh`; update only with `scripts/update.sh`.
- Updates back up first, activate only after readiness, preserve the PostgreSQL
  volume and restore the previous app and Nginx state on failure.
- A successful migration is not automatically reversed. Use the recorded
  pre-update backup and an explicitly reviewed restore when schema recovery is
  required.

## Restore drill

At least monthly, restore the newest production backup into an isolated host:

1. Verify archive ownership, mode and checksum before copying it to the drill
   host.
2. Run `sudo scripts/restore.sh --backup ARCHIVE --confirm-restore`.
3. Require database restore success and `/api/v1/health/ready` before declaring
   the drill successful.
4. Verify Admin sign-in, node inventory, route groups, audit history and one
   disposable test account.
5. Record backup identifier, release, migration versions, start/end time,
   operator and findings. Never point a drill at production DNS.

## Security incident containment

For suspected control-plane or signing-key compromise:

1. Preserve logs and identify the incident commander.
2. A superadmin may use **Emergency VPN stop** only after typing
   `STOP_ALL_VPN_TRAFFIC` and entering an incident reason. It atomically disables
   staged/active route groups, revokes live VPN sessions and writes an audit
   event.
3. Rotate affected Admin sessions, provider credentials, node credentials and
   application secrets. Revoke the Windows signing certificate if exposed.
4. Restore only from a verified pre-incident backup, then re-enroll nodes and
   re-enable route groups through preflight, staging and activation.
5. Document the timeline, affected identities, containment evidence and the
   exact decision to resume traffic.

Emergency stop is intentionally not a resume button. Recovery requires the
normal audited route-group activation checks so traffic cannot return without
healthy authenticated transport reports.
