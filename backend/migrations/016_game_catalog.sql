CREATE TABLE game_catalog_state (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  generated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO game_catalog_state (singleton) VALUES (true);

CREATE TABLE game_catalog_entries (
  slug text PRIMARY KEY CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,63}$'),
  kind text NOT NULL CHECK (kind IN ('game', 'app')),
  name_en text NOT NULL CHECK (char_length(name_en) BETWEEN 1 AND 120),
  name_fa text CHECK (name_fa IS NULL OR char_length(name_fa) BETWEEN 1 AND 120),
  platforms text[] NOT NULL DEFAULT ARRAY['windows']::text[],
  launcher_ids jsonb NOT NULL DEFAULT '{}'::jsonb,
  executables text[] NOT NULL CHECK (cardinality(executables) BETWEEN 1 AND 16),
  regions text[] NOT NULL DEFAULT '{}'::text[],
  tcp_ports integer[] NOT NULL DEFAULT '{}'::integer[],
  udp_ports integer[] NOT NULL DEFAULT '{}'::integer[],
  destination_cidrs cidr[] NOT NULL DEFAULT '{}'::cidr[],
  route_profile text NOT NULL DEFAULT 'balanced'
    CHECK (route_profile IN ('competitive','resilient','balanced')),
  artwork_url text,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (cardinality(platforms) BETWEEN 1 AND 8),
  CHECK (cardinality(regions) <= 32),
  CHECK (cardinality(tcp_ports) <= 64),
  CHECK (cardinality(udp_ports) <= 64),
  CHECK (cardinality(destination_cidrs) <= 128)
);

CREATE INDEX game_catalog_enabled_idx ON game_catalog_entries (enabled, kind, name_en);

INSERT INTO game_catalog_entries
  (slug, kind, name_en, executables, regions, udp_ports, tcp_ports, route_profile)
VALUES
  ('pubg','game','PUBG: BATTLEGROUNDS',ARRAY['tslgame.exe'],ARRAY['eu','me','asia'],ARRAY[7000,17000],ARRAY[80,443],'competitive'),
  ('warzone','game','Call of Duty: Warzone',ARRAY['cod.exe','cod22-cod.exe'],ARRAY['eu','me'],ARRAY[3074],ARRAY[80,443,3074],'competitive'),
  ('cs2','game','Counter-Strike 2',ARRAY['cs2.exe'],ARRAY['eu','me','asia'],ARRAY[27015,27020],ARRAY[27015],'competitive'),
  ('valorant','game','VALORANT',ARRAY['valorant-win64-shipping.exe'],ARRAY['eu','me'],ARRAY[7000,8088],ARRAY[80,443],'competitive'),
  ('dota2','game','Dota 2',ARRAY['dota2.exe'],ARRAY['eu','me','sea'],ARRAY[27015,27031],ARRAY[27015],'resilient'),
  ('apex-legends','game','Apex Legends',ARRAY['r5apex.exe','r5apex_dx12.exe'],ARRAY['eu','me','asia'],ARRAY[37000,37015],ARRAY[80,443],'competitive');
