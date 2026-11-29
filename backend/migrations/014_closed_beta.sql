CREATE TABLE beta_campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE CHECK (char_length(name) BETWEEN 3 AND 120),
  status text NOT NULL DEFAULT 'planned'
    CHECK (status IN ('planned', 'running', 'completed', 'cancelled')),
  target_users integer NOT NULL CHECK (target_users BETWEEN 10 AND 20),
  duration_days integer NOT NULL DEFAULT 7 CHECK (duration_days BETWEEN 7 AND 30),
  starts_at timestamptz,
  ends_at timestamptz,
  completed_at timestamptz,
  created_by_admin_id uuid REFERENCES admin_accounts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT beta_campaign_timing_check CHECK (
    (status = 'planned' AND starts_at IS NULL AND ends_at IS NULL) OR
    (status IN ('running', 'completed', 'cancelled') AND
      starts_at IS NOT NULL AND ends_at IS NOT NULL AND ends_at > starts_at)
  )
);

CREATE TABLE beta_campaign_members (
  campaign_id uuid NOT NULL REFERENCES beta_campaigns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enrolled_at timestamptz NOT NULL DEFAULT now(),
  withdrawn_at timestamptz,
  PRIMARY KEY (campaign_id, user_id)
);

CREATE TABLE beta_daily_checkins (
  campaign_id uuid NOT NULL REFERENCES beta_campaigns(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  checkin_day date NOT NULL DEFAULT current_date,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  report_count integer NOT NULL DEFAULT 1 CHECK (report_count > 0),
  PRIMARY KEY (campaign_id, user_id, checkin_day),
  FOREIGN KEY (campaign_id, user_id)
    REFERENCES beta_campaign_members(campaign_id, user_id) ON DELETE CASCADE
);

CREATE INDEX beta_checkins_campaign_day_idx
  ON beta_daily_checkins (campaign_id, checkin_day DESC);

CREATE TRIGGER beta_campaigns_set_updated_at
BEFORE UPDATE ON beta_campaigns
FOR EACH ROW EXECUTE FUNCTION set_updated_at();
