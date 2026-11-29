ALTER TABLE vpn_sessions
  ADD COLUMN route_group_id uuid REFERENCES vpn_route_groups(id) ON DELETE RESTRICT,
  ADD COLUMN multipath_key bytea;

ALTER TABLE vpn_sessions ADD CONSTRAINT vpn_sessions_multipath_key_check
  CHECK (multipath_key IS NULL OR octet_length(multipath_key) = 32);

CREATE INDEX vpn_sessions_route_group_live_idx
  ON vpn_sessions (route_group_id, status, lease_expires_at)
  WHERE route_group_id IS NOT NULL;
