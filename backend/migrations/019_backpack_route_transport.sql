ALTER TABLE vpn_route_groups
  ADD COLUMN transport_mode text NOT NULL DEFAULT 'wireguard'
    CHECK (transport_mode IN ('wireguard', 'backpack')),
  ADD COLUMN backpack_entry_interface text,
  ADD COLUMN backpack_gateway_interface text,
  ADD COLUMN backpack_entry_peer inet,
  ADD COLUMN backpack_gateway_peer inet,
  ADD COLUMN backpack_tunnel_name text,
  ADD CONSTRAINT backpack_route_configuration_check CHECK (
    transport_mode = 'wireguard' OR (
      backpack_entry_interface ~ '^[A-Za-z0-9_.-]{1,15}$' AND
      backpack_gateway_interface ~ '^[A-Za-z0-9_.-]{1,15}$' AND
      family(backpack_entry_peer) = 4 AND
      family(backpack_gateway_peer) = 4 AND
      char_length(backpack_tunnel_name) BETWEEN 1 AND 120
    )
  );

ALTER TABLE vpn_nodes
  ADD COLUMN backpack_links jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD CONSTRAINT backpack_links_bounded CHECK (
    jsonb_typeof(backpack_links) = 'array' AND jsonb_array_length(backpack_links) <= 32
  );

