# Adaptive multipath transport (option 3)

Option 3 adds a separate authenticated UDP framing layer around the existing
WireGuard UDP transport. It does not replace WireGuard encryption. A frame has
a random logical session id, a 64-bit monotonic sequence, direction and path
id, payload length, and a truncated HMAC-SHA256 tag. Its fixed overhead is 50
bytes. Payloads larger than the bounded UDP frame are rejected.

Normal traffic uses the best healthy path. When the selected path reaches 2%
loss, 10 ms jitter, or 120 ms RTT, a packet is replicated over the two best
independent paths. Replication is capped at two copies. Turkey maintains one
upstream UDP socket per logical session so the upstream NAT tuple stays stable.
Both directions use an independent 256-packet replay window; reordered packets
are accepted once and duplicate or stale packets are discarded.

The agent exposes explicit `entry` and `gateway` processes for isolated staging:

```sh
HC_MULTIPATH_KEY_FILE=/var/lib/hoaxconnect/route.key \
  node dist/multipath-relay-cli.js entry 0.0.0.0 45910 TURKEY_IP 45910

HC_MULTIPATH_KEY_FILE=/var/lib/hoaxconnect/route.key \
  node dist/multipath-relay-cli.js gateway 0.0.0.0 45910 127.0.0.1 51820
```

Use a dedicated random 32-byte binary key and firewall the gateway to the Route
Group members. This CLI is an integration surface, not permission to deploy it
on a shared production host. Automatic lifecycle wiring to Route Group desired
state and the Windows outer-WireGuard datagram adapter are the remaining parts
of option 3. Until those are complete, the release checklist stays IN_PROGRESS.
