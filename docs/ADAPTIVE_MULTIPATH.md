# Adaptive multipath transport (option 3)

Option 3 adds a separate authenticated UDP framing layer around the existing
WireGuard UDP transport. It does not replace WireGuard encryption. A frame has
a random logical session id, a 64-bit monotonic sequence, direction and path
id, payload length, and a truncated HMAC-SHA256 tag. Its fixed overhead is 50
bytes. Payloads larger than the bounded UDP frame are rejected.

Normal traffic uses the best healthy path. When the selected path reaches 2%
loss, 10 ms jitter, or 120 ms RTT, a packet is replicated over the two best
independent paths. Replication is capped at two copies. The selected egress maintains one
upstream UDP socket per logical session so the upstream NAT tuple stays stable.
Both directions use an independent 256-packet replay window; reordered packets
are accepted once and duplicate or stale packets are discarded.

Agents receive short-lived per-connection session keys only through the signed
desired-state endpoint. Route Group reconciliation owns the shared relay port,
starts the correct entry or gateway role, rotates the in-memory keyring and
closes the socket on withdrawal. The explicit CLI remains available for an
isolated diagnostic lab:

```sh
HC_MULTIPATH_KEY_FILE=/var/lib/hoaxconnect/route.key \
  node dist/multipath-relay-cli.js entry 0.0.0.0 45910 EGRESS_IP 45910

HC_MULTIPATH_KEY_FILE=/var/lib/hoaxconnect/route.key \
  node dist/multipath-relay-cli.js gateway 0.0.0.0 45910 127.0.0.1 51820
```

Use a dedicated random 32-byte binary key and firewall the gateway to the Route
Group members. This CLI is a diagnostic surface, not permission to deploy it on
a shared production host. Production clients use one egress WireGuard identity
and assigned address; the Windows service places its local outer-WireGuard UDP
behind the adaptive proxy and never exposes the key to the Renderer. Field
validation remains required before release.
