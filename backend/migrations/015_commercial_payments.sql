ALTER TABLE payments
  ADD COLUMN plan_id uuid REFERENCES plans(id) ON DELETE RESTRICT,
  ADD COLUMN provider_code integer,
  ADD COLUMN verified_at timestamptz,
  ADD COLUMN checkout_expires_at timestamptz;

ALTER TABLE payments DROP CONSTRAINT payments_idempotency_key_key;
ALTER TABLE payments ADD CONSTRAINT payments_user_idempotency_unique
  UNIQUE (user_id, idempotency_key);

CREATE INDEX payments_pending_expiry_idx
  ON payments (checkout_expires_at)
  WHERE status = 'pending';

CREATE TABLE payment_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  payment_id uuid NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  provider_code integer,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX payment_events_payment_idx
  ON payment_events (payment_id, created_at);
