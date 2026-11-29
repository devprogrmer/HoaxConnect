# Windows release checklist

1. Field staging on two Iran hosts and at least one fixed non-Iran egress — BLOCKED.
2. TCP and UDP session continuity through path loss, failback and complete entry loss — IN_PROGRESS.
3. Adaptive multi-path with bidirectional deduplication and bounded overhead — IMPLEMENTED_AND_INTEGRATION_TESTED. Field validation on independent Iran/egress hosts remains a release gate.
4. Windows 10/11 packaged client, split routing, sleep/restart and cleanup — IMPLEMENTED_AND_INTEGRATION_TESTED. Final physical Windows 10/11 validation remains a release gate.
5. PUBG and Warzone on at least two Iran ISPs at peak hours — AUTOMATED_FIELD_HARNESS_READY. Four passing physical match reports (two games × two independent Iran ISPs) remain the release gate.
6. Signed installer and verified updater — SIGNING_PIPELINE_READY. A trusted HoaxConnect code-signing certificate and the first successful signed release run remain the release gate.
7. Operations, admin controls, security review and recovery — IMPLEMENTED_AND_INTEGRATION_TESTED. The first isolated restore drill using a real production backup remains the release gate.
8. Closed beta with 10–20 users for at least seven days — AUTOMATED_COHORT_GATE_READY. A real 10–20-user campaign must run for seven days and satisfy the authenticated participation gate.
9. Subscription, authoritative Zarinpal verification, idempotent entitlement grants and commercial client flow — IMPLEMENTED_AND_INTEGRATION_TESTED. A real merchant credential and one production payment/refund reconciliation drill remain the release gate.
10. Game-aware route policy — IMPLEMENTED_AND_TESTED. Auto mode classifies selected executable paths locally and chooses bounded competitive, resilient or balanced multi-entry policies without uploading the installed-app inventory. Live per-game comparison still depends on field infrastructure.
11. Versioned game catalog and routing profiles — IMPLEMENTED_AND_TESTED. Backend stores audited executable, launcher, region, TCP/UDP port and destination-CIDR metadata; the authenticated Windows client validates and atomically caches bounded manifests with offline fallback. Production destination datasets still require field verification.
12. Country-agnostic egress routing — IMPLEMENTED_AND_TESTED. Route Groups accept any non-Iran gateway, the client lists only active egress locations and sends country/region preferences for multi-entry authorization, and Backend selects the lowest-load capable gateway among multiple groups in the requested location. Seamless migration of an already-established NAT session between different egress gateways remains physically impossible without an application reconnect and is not claimed.
