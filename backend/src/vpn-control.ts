import { randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";

import { ApiError } from "./errors.js";

export type VpnAuthorization = {
  vpn_session_id: string;
  node: { id: string; endpoint: string; public_key: string };
  client: { assigned_ip: string; dns_servers: string[] };
  lease_expires_at: string;
};

export type VpnMultiAuthorization = {
  connection_group_id: string;
  paths: VpnAuthorization[];
  multipath: { session_id: string; key: string; relay_port: number };
  lease_expires_at: string;
};

type AuthIdentity = { userId: string; deviceId: string; sessionId: string };

const liveStatuses = "('provisioning', 'active', 'disconnecting')";

type NodeRow = {
  id: string;
  public_endpoint: string;
  public_key: string;
  tunnel_cidr: string;
  dns_servers: string[];
  agent_config_version: string;
  client_endpoint?: string;
  route_group_id?: string;
};

function result(row: NodeRow & {
  vpn_session_id: string;
  assigned_ip: string;
  lease_expires_at: Date;
}): VpnAuthorization {
  return {
    vpn_session_id: row.vpn_session_id,
    node: { id: row.id, endpoint: row.client_endpoint ?? row.public_endpoint, public_key: row.public_key },
    client: { assigned_ip: row.assigned_ip, dns_servers: row.dns_servers },
    lease_expires_at: row.lease_expires_at.toISOString(),
  };
}

export async function revokeVpnSessions(
  client: PoolClient,
  filter: { userId?: string; deviceId?: string; authSessionId?: string },
  reason: string,
): Promise<number> {
  const clauses: string[] = [];
  const values: string[] = [];
  if (filter.userId) { values.push(filter.userId); clauses.push(`user_id = $${values.length}`); }
  if (filter.deviceId) { values.push(filter.deviceId); clauses.push(`device_id = $${values.length}`); }
  if (filter.authSessionId) { values.push(filter.authSessionId); clauses.push(`auth_session_id = $${values.length}`); }
  if (!clauses.length) throw new Error("A VPN session revocation scope is required");
  values.push(reason);
  const reasonParameter = `$${values.length}`;
  const revoked = await client.query<{ vpn_peer_id: string | null }>(
    `UPDATE vpn_sessions
     SET status = 'revoked', disconnected_at = COALESCE(disconnected_at, now()),
         disconnect_reason = ${reasonParameter}
     WHERE ${clauses.join(" AND ")}
       AND status IN ('provisioning', 'active', 'disconnecting')
     RETURNING vpn_peer_id`,
    values,
  );
  const peerIds = revoked.rows.flatMap((row) => row.vpn_peer_id ? [row.vpn_peer_id] : []);
  if (peerIds.length) {
    await client.query(
      `UPDATE vpn_peers SET status = 'revoked', revoked_at = COALESCE(revoked_at, now()),
         revoke_reason = $2, updated_at = now()
       WHERE id = ANY($1::uuid[]) AND status IN ('pending', 'active')`,
      [peerIds, reason],
    );
  }
  return revoked.rowCount ?? 0;
}

export async function authorizeVpnSession(
  client: PoolClient,
  auth: AuthIdentity,
  input: { clientPublicKey: string; countryCode?: string; region?: string },
): Promise<VpnAuthorization> {
  const account = await client.query(
    `SELECT id FROM users
     WHERE id = $1 AND status = 'active' AND deleted_at IS NULL
     FOR UPDATE`,
    [auth.userId],
  );
  if (!account.rowCount) {
    throw new ApiError(403, "ACCOUNT_UNAVAILABLE", "The account is not available for VPN access.");
  }

  const device = await client.query(
    `SELECT id FROM devices WHERE id = $1 AND user_id = $2
       AND revoked_at IS NULL AND banned_at IS NULL FOR UPDATE`,
    [auth.deviceId, auth.userId],
  );
  if (!device.rowCount) throw new ApiError(401, "SESSION_INVALID", "The device is no longer authorized.");

  const subscription = await client.query<{
    id: string; starts_at: Date | null; ends_at: Date | null;
    traffic_quota_bytes: string; used_rx_bytes: string; used_tx_bytes: string;
    concurrent_session_limit: number;
  }>(
    `SELECT id, starts_at, ends_at, traffic_quota_bytes::text,
            used_rx_bytes::text, used_tx_bytes::text, concurrent_session_limit
     FROM subscriptions WHERE user_id = $1 AND status = 'active'
     ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
    [auth.userId],
  );
  const entitlement = subscription.rows[0];
  if (!entitlement) {
    throw new ApiError(403, "VPN_SUBSCRIPTION_REQUIRED", "An active subscription is required.");
  }
  const now = Date.now();
  if ((entitlement.starts_at && entitlement.starts_at.getTime() > now) ||
      (entitlement.ends_at && entitlement.ends_at.getTime() <= now)) {
    throw new ApiError(403, "VPN_SUBSCRIPTION_EXPIRED", "The subscription is not currently valid.");
  }
  if (BigInt(entitlement.used_rx_bytes) + BigInt(entitlement.used_tx_bytes) >=
      BigInt(entitlement.traffic_quota_bytes)) {
    throw new ApiError(403, "VPN_QUOTA_EXHAUSTED", "The subscription traffic quota is exhausted.");
  }

  const live = await client.query<NodeRow & {
    vpn_session_id: string; assigned_ip: string; lease_expires_at: Date;
    client_public_key: string; node_available: boolean;
  }>(
    `SELECT s.id AS vpn_session_id, host(s.assigned_ip) AS assigned_ip,
            s.lease_expires_at, s.client_public_key, n.id, n.public_endpoint,
            n.public_key, n.tunnel_cidr::text,
            COALESCE(ingress.public_endpoint, n.public_endpoint) AS client_endpoint,
            s.route_group_id,
            ARRAY(SELECT host(value) FROM unnest(n.dns_servers) AS value) AS dns_servers,
            n.agent_config_version::text,
            (n.enabled AND n.status = 'online' AND
             n.last_seen_at > now() - interval '90 seconds') AS node_available
     FROM vpn_sessions s JOIN vpn_nodes n ON n.id = s.vpn_node_id
     LEFT JOIN vpn_route_groups rg ON rg.id = s.route_group_id
     LEFT JOIN LATERAL (
       SELECT entry_node.public_endpoint FROM vpn_route_group_entries route_entry
       JOIN vpn_nodes entry_node ON entry_node.id = route_entry.entry_node_id
       WHERE route_entry.group_id = rg.id ORDER BY route_entry.priority LIMIT 1
     ) ingress ON true
     WHERE s.device_id = $1 AND s.status IN ${liveStatuses}
       AND s.lease_expires_at > now()
     FOR UPDATE OF s`,
    [auth.deviceId],
  );
  const existing = live.rows[0];
  if (existing && existing.client_public_key === input.clientPublicKey && existing.node_available) {
    const renewed = await client.query<{ lease_expires_at: Date }>(
      `UPDATE vpn_sessions SET lease_expires_at = now() + interval '5 minutes',
         auth_session_id = $2 WHERE id = $1 RETURNING lease_expires_at`,
      [existing.vpn_session_id, auth.sessionId],
    );
    return result({ ...existing, lease_expires_at: renewed.rows[0]!.lease_expires_at });
  }
  if (existing) await revokeVpnSessions(client, { deviceId: auth.deviceId }, "client_reconfigured");

  const activeCount = await client.query<{ count: number }>(
    `SELECT count(*)::int AS count FROM vpn_sessions
     WHERE subscription_id = $1 AND status IN ${liveStatuses}
       AND lease_expires_at > now()`,
    [entitlement.id],
  );
  if ((activeCount.rows[0]?.count ?? 0) >= entitlement.concurrent_session_limit) {
    throw new ApiError(409, "VPN_CONCURRENT_LIMIT", "The concurrent VPN session limit is reached.");
  }

  const node = await client.query<NodeRow>(
    `SELECT gateway.id, gateway.public_endpoint, gateway.public_key,
            gateway.tunnel_cidr::text,
            ARRAY(SELECT host(value) FROM unnest(gateway.dns_servers) AS value) AS dns_servers,
            gateway.agent_config_version::text, ingress.public_endpoint AS client_endpoint,
            route.id AS route_group_id
     FROM vpn_route_groups route
     JOIN vpn_nodes gateway ON gateway.id = route.gateway_node_id
     JOIN LATERAL (
       SELECT entry_node.id, entry_node.public_endpoint
       FROM vpn_route_group_entries route_entry
       JOIN vpn_nodes entry_node ON entry_node.id = route_entry.entry_node_id
       WHERE route_entry.group_id = route.id AND entry_node.enabled = true
         AND entry_node.status = 'online' AND entry_node.last_seen_at > now() - interval '90 seconds'
       ORDER BY route_entry.priority LIMIT 1
     ) ingress ON true
     WHERE route.transport_mode = 'backpack' AND route.enabled = true AND route.phase = 'active'
       AND gateway.enabled AND gateway.status = 'online'
       AND gateway.last_seen_at > now() - interval '90 seconds'
       AND (gateway.current_peers < gateway.capacity_peers OR EXISTS (
         SELECT 1 FROM vpn_sessions stale
         WHERE stale.vpn_node_id = gateway.id
           AND stale.status IN ${liveStatuses}
           AND stale.lease_expires_at <= now()
       ))
       AND gateway.tunnel_cidr IS NOT NULL AND gateway.listen_port IS NOT NULL
       AND ($1::text IS NULL OR gateway.country_code = $1)
       AND ($2::text IS NULL OR gateway.region = $2)
       AND (SELECT count(*) FROM vpn_route_group_reports report
         WHERE report.group_id = route.id AND report.config_version = route.config_version
           AND report.healthy = true AND report.reported_at > now() - interval '90 seconds') = 2
     ORDER BY gateway.load_percent, gateway.current_peers, gateway.last_seen_at DESC
     LIMIT 1 FOR UPDATE OF gateway SKIP LOCKED`,
    [input.countryCode ?? null, input.region ?? null],
  );
  const selected = node.rows[0];
  if (!selected) throw new ApiError(503, "VPN_NODE_UNAVAILABLE", "No healthy VPN node is currently available.");

  const address = await client.query<{ assigned_ip: string }>(
    `SELECT host(network($1::cidr)::inet + candidate.host_index::bigint) AS assigned_ip
     FROM generate_series(
       2::bigint,
       ((1::bigint << (32 - masklen($1::cidr))) - 2)::bigint
     ) AS candidate(host_index)
     WHERE NOT EXISTS (
       SELECT 1 FROM vpn_sessions s
       WHERE s.vpn_node_id = $2
         AND s.assigned_ip = network($1::cidr)::inet + candidate.host_index::bigint
         AND s.status IN ${liveStatuses}
         AND s.lease_expires_at > now()
     )
     ORDER BY candidate.host_index LIMIT 1`,
    [selected.tunnel_cidr, selected.id],
  );
  if (!address.rows[0]) throw new ApiError(503, "VPN_ADDRESS_POOL_EXHAUSTED", "The VPN node address pool is exhausted.");

  const stale = await client.query<{ id: string; vpn_peer_id: string | null }>(
    `SELECT id, vpn_peer_id FROM vpn_sessions
     WHERE lease_expires_at <= now() AND status IN ${liveStatuses}
       AND (device_id = $1 OR (vpn_node_id = $2 AND assigned_ip = $3::inet))
     ORDER BY id FOR UPDATE`,
    [auth.deviceId, selected.id, address.rows[0].assigned_ip],
  );
  const staleSessionIds = stale.rows.map((row) => row.id);
  if (staleSessionIds.length) {
    await client.query(
      `UPDATE vpn_sessions SET status = 'expired', disconnected_at = now(),
         disconnect_reason = 'lease_expired'
       WHERE id = ANY($1::uuid[])`,
      [staleSessionIds],
    );
    const stalePeerIds = stale.rows.flatMap((row) => row.vpn_peer_id ? [row.vpn_peer_id] : []);
    if (stalePeerIds.length) {
      await client.query(
        `UPDATE vpn_peers SET status = 'revoked', revoked_at = COALESCE(revoked_at, now()),
           revoke_reason = 'lease_expired', updated_at = now()
         WHERE id = ANY($1::uuid[]) AND status IN ('pending', 'active')`,
        [stalePeerIds],
      );
    }
  }

  const peer = await client.query<{ id: string }>(
    `INSERT INTO vpn_peers (user_id, device_id, subscription_id, vpn_node_id,
       public_key, assigned_ip, status, config_version)
     VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7) RETURNING id`,
    [auth.userId, auth.deviceId, entitlement.id, selected.id, input.clientPublicKey,
      address.rows[0].assigned_ip, Number(selected.agent_config_version)],
  );
  const session = await client.query<{ id: string; lease_expires_at: Date }>(
    `INSERT INTO vpn_sessions (user_id, device_id, auth_session_id, subscription_id,
       vpn_node_id, vpn_peer_id, client_public_key, assigned_ip, status,
       config_version, lease_expires_at, route_group_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'provisioning', $9,
       now() + interval '5 minutes', $10) RETURNING id, lease_expires_at`,
    [auth.userId, auth.deviceId, auth.sessionId, entitlement.id, selected.id,
      peer.rows[0]!.id, input.clientPublicKey, address.rows[0].assigned_ip,
      Number(selected.agent_config_version), selected.route_group_id],
  );
  return result({ ...selected, vpn_session_id: session.rows[0]!.id,
    assigned_ip: address.rows[0].assigned_ip,
    lease_expires_at: session.rows[0]!.lease_expires_at });
}

export async function authorizeVpnMultiSession(
  client: PoolClient,
  auth: AuthIdentity,
  input: { clientPublicKey: string; pathCount: number; countryCode?: string; region?: string },
): Promise<VpnMultiAuthorization> {
  const account = await client.query(`SELECT id FROM users
    WHERE id = $1 AND status = 'active' AND deleted_at IS NULL FOR UPDATE`, [auth.userId]);
  if (!account.rowCount) throw new ApiError(403, "ACCOUNT_UNAVAILABLE", "The account is not available for VPN access.");
  const device = await client.query(`SELECT id FROM devices WHERE id = $1 AND user_id = $2
    AND revoked_at IS NULL AND banned_at IS NULL FOR UPDATE`, [auth.deviceId, auth.userId]);
  if (!device.rowCount) throw new ApiError(401, "SESSION_INVALID", "The device is no longer authorized.");
  const subscriptions = await client.query<{
    id: string; starts_at: Date | null; ends_at: Date | null; traffic_quota_bytes: string;
    used_rx_bytes: string; used_tx_bytes: string; concurrent_session_limit: number;
  }>(`SELECT id,starts_at,ends_at,traffic_quota_bytes::text,used_rx_bytes::text,
      used_tx_bytes::text,concurrent_session_limit FROM subscriptions
    WHERE user_id = $1 AND status = 'active' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [auth.userId]);
  const entitlement = subscriptions.rows[0];
  if (!entitlement) throw new ApiError(403, "VPN_SUBSCRIPTION_REQUIRED", "An active subscription is required.");
  const now = Date.now();
  if ((entitlement.starts_at && entitlement.starts_at.getTime() > now) ||
      (entitlement.ends_at && entitlement.ends_at.getTime() <= now)) {
    throw new ApiError(403, "VPN_SUBSCRIPTION_EXPIRED", "The subscription is not currently valid.");
  }
  if (BigInt(entitlement.used_rx_bytes) + BigInt(entitlement.used_tx_bytes) >=
      BigInt(entitlement.traffic_quota_bytes)) {
    throw new ApiError(403, "VPN_QUOTA_EXHAUSTED", "The subscription traffic quota is exhausted.");
  }
  const activeConnections = await client.query<{ count: number }>(
    `SELECT count(DISTINCT COALESCE(connection_group_id, id))::int AS count
     FROM vpn_sessions WHERE subscription_id = $1 AND status IN ${liveStatuses}
       AND lease_expires_at > now() AND device_id <> $2`, [entitlement.id, auth.deviceId]);
  if ((activeConnections.rows[0]?.count ?? 0) >= entitlement.concurrent_session_limit) {
    throw new ApiError(409, "VPN_CONCURRENT_LIMIT", "The concurrent VPN session limit is reached.");
  }
  await revokeVpnSessions(client, { deviceId: auth.deviceId }, "multi_entry_reconfigured");
  const candidates = await client.query<NodeRow & { priority: number; route_group_id: string;
    gateway_id: string; gateway_public_key: string; gateway_tunnel_cidr: string;
    gateway_dns_servers: string[]; gateway_config_version: string; relay_port: number }>(
    `WITH chosen_group AS (
       SELECT g.id FROM vpn_route_groups g
       JOIN vpn_nodes preferred_gateway ON preferred_gateway.id = g.gateway_node_id
       WHERE g.enabled = true AND g.phase = 'active' AND g.transport_mode = 'wireguard'
         AND preferred_gateway.country_code <> 'IR'
         AND ($2::text IS NULL OR preferred_gateway.country_code = $2)
         AND ($3::text IS NULL OR preferred_gateway.region = $3)
         AND (SELECT count(*) FROM vpn_route_group_entries eligible
           JOIN vpn_nodes candidate ON candidate.id = eligible.entry_node_id
           WHERE eligible.group_id = g.id AND candidate.enabled = true
             AND candidate.status = 'online' AND candidate.last_seen_at > now() - interval '90 seconds'
             AND candidate.current_peers < candidate.capacity_peers
             AND candidate.tunnel_cidr IS NOT NULL AND candidate.listen_port IS NOT NULL) >= $1
         AND (SELECT count(*) FROM vpn_route_group_reports r WHERE r.group_id = g.id
           AND r.config_version = g.config_version AND r.healthy = true
           AND r.reported_at > now() - interval '90 seconds') =
           (SELECT count(*) + 1 FROM vpn_route_group_entries members WHERE members.group_id = g.id)
       ORDER BY preferred_gateway.load_percent, preferred_gateway.current_peers,
         g.updated_at DESC LIMIT 1
     )
     SELECT n.id,n.public_endpoint,n.public_key,n.tunnel_cidr::text,
       ARRAY(SELECT host(value) FROM unnest(n.dns_servers) AS value) AS dns_servers,
       n.agent_config_version::text,e.priority,g.id AS route_group_id,
       gateway.id AS gateway_id,gateway.public_key AS gateway_public_key,
       gateway.tunnel_cidr::text AS gateway_tunnel_cidr,
       ARRAY(SELECT host(value) FROM unnest(gateway.dns_servers) AS value) AS gateway_dns_servers,
       gateway.agent_config_version::text AS gateway_config_version,g.link_port + 1 AS relay_port
     FROM chosen_group chosen JOIN vpn_route_groups g ON g.id = chosen.id
     JOIN vpn_nodes gateway ON gateway.id = g.gateway_node_id
     JOIN vpn_route_group_entries e ON e.group_id = g.id
     JOIN vpn_nodes n ON n.id = e.entry_node_id
     WHERE n.enabled = true AND n.status = 'online'
       AND n.last_seen_at > now() - interval '90 seconds'
       AND n.current_peers < n.capacity_peers
       AND n.tunnel_cidr IS NOT NULL AND n.listen_port IS NOT NULL
       AND gateway.enabled = true AND gateway.status = 'online'
       AND gateway.last_seen_at > now() - interval '90 seconds'
       AND gateway.tunnel_cidr IS NOT NULL AND gateway.listen_port IS NOT NULL
       AND g.link_port < 65535
     ORDER BY e.priority, n.load_percent, n.current_peers
     LIMIT $1 FOR UPDATE OF n SKIP LOCKED`,
    [input.pathCount, input.countryCode ?? null, input.region ?? null]);
  if (candidates.rowCount !== input.pathCount ||
      new Set(candidates.rows.map((row) => row.route_group_id)).size !== 1) {
    throw new ApiError(503, "VPN_MULTI_ENTRY_UNAVAILABLE",
      "The requested number of healthy Iran entry paths is not available in one active route group.");
  }
  const connectionGroupId = randomUUID();
  const multipathKey = randomBytes(32);
  const gateway = candidates.rows[0]!;
  const address = await client.query<{ assigned_ip: string }>(
      `SELECT host(network($1::cidr)::inet + candidate.host_index::bigint) AS assigned_ip
       FROM generate_series(2::bigint,
         ((1::bigint << (32 - masklen($1::cidr))) - 2)::bigint) AS candidate(host_index)
       WHERE NOT EXISTS (SELECT 1 FROM vpn_sessions s WHERE s.vpn_node_id = $2
         AND s.assigned_ip = network($1::cidr)::inet + candidate.host_index::bigint
         AND s.status IN ${liveStatuses} AND s.lease_expires_at > now())
       ORDER BY candidate.host_index LIMIT 1`, [gateway.gateway_tunnel_cidr, gateway.gateway_id]);
  if (!address.rows[0]) throw new ApiError(503, "VPN_ADDRESS_POOL_EXHAUSTED", "The egress gateway address pool is exhausted.");
  const peer = await client.query<{ id: string }>(`INSERT INTO vpn_peers
      (user_id,device_id,subscription_id,vpn_node_id,public_key,assigned_ip,status,config_version)
      VALUES ($1,$2,$3,$4,$5,$6,'pending',$7) RETURNING id`,
      [auth.userId,auth.deviceId,entitlement.id,gateway.gateway_id,input.clientPublicKey,
        address.rows[0].assigned_ip,Number(gateway.gateway_config_version)]);
  const session = await client.query<{ id: string; lease_expires_at: Date }>(`INSERT INTO vpn_sessions
      (user_id,device_id,auth_session_id,subscription_id,vpn_node_id,vpn_peer_id,
       client_public_key,assigned_ip,status,config_version,lease_expires_at,connection_group_id,
       route_group_id,multipath_key)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'provisioning',$9,now() + interval '5 minutes',$10,$11,$12)
      RETURNING id,lease_expires_at`, [auth.userId,auth.deviceId,auth.sessionId,entitlement.id,
        gateway.gateway_id,peer.rows[0]!.id,input.clientPublicKey,address.rows[0].assigned_ip,
        Number(gateway.gateway_config_version),connectionGroupId,gateway.route_group_id,multipathKey]);
  const authorizations = candidates.rows.map((entry): VpnAuthorization => ({
    vpn_session_id: session.rows[0]!.id,
    node: { id: entry.id, endpoint: entry.public_endpoint.replace(/:\d+$/, `:${entry.relay_port}`),
      public_key: gateway.gateway_public_key },
    client: { assigned_ip: address.rows[0]!.assigned_ip, dns_servers: gateway.gateway_dns_servers },
    lease_expires_at: session.rows[0]!.lease_expires_at.toISOString(),
  }));
  return { connection_group_id: connectionGroupId, paths: authorizations,
    multipath: { session_id: connectionGroupId, key: multipathKey.toString("base64"),
      relay_port: gateway.relay_port },
    lease_expires_at: authorizations[0]!.lease_expires_at };
}

