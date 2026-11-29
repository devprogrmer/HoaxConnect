# Security review record

The automated release boundary covers the following controls:

- Admin sessions are hashed, scoped, CSRF-protected, HTTPS-only in production,
  rate-limited and revocable. Sensitive actions require least-privilege RBAC and
  an audit reason.
- The global emergency stop is superadmin-only, exact-confirmation-gated and
  transactional. There is no unaudited mass-resume operation.
- VPN nodes enroll with individual identities; signed requests reject replay,
  expired leases are removed, and agents own only their managed interface and
  routing table.
- Provider credentials use authenticated encryption. Private keys, PFX files,
  tokens and passwords are not repository artifacts.
- Deployment secrets are generated with restrictive permissions. PostgreSQL is
  not published and the API is exposed through the TLS reverse proxy only.
- Backups contain checksums and release/schema metadata, reject archive links,
  create a pre-restore backup and require post-restore readiness.
- Windows release verification pins the publisher thumbprint, requires a trusted
  timestamp and verifies update metadata, hash and differential blockmap.
- CI rejects high/critical production dependency advisories and runs the full
  Admin, deployment, rollback, backup and restore contract suite.

Before commercial release, record a successful isolated restore drill, complete
the physical multi-path/game validation gates, configure the trusted Windows
signing certificate, and review any accepted dependency or infrastructure risk.
