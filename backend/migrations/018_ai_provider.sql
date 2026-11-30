ALTER TABLE admin_provider_secrets
  DROP CONSTRAINT IF EXISTS admin_provider_secrets_provider_check;
ALTER TABLE admin_provider_secrets
  ADD CONSTRAINT admin_provider_secrets_provider_check
  CHECK (provider IN ('sms.ir', 'zarinpal', 'openai'));
