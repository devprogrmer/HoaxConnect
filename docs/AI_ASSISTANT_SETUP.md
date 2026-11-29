# AI assistant setup

The instant route controller runs without a cloud API. This integration lets
a superadmin request an on-demand Persian explanation of a bounded, manually
entered network symptom in Admin > Integrations. It cannot modify routes.

1. Create an OpenAI API key in the provider dashboard. Never send it in chat.
2. Configure the existing `ADMIN_SECRET_ENCRYPTION_KEY` (32-byte canonical
   base64) on Backend and keep its backup securely. Restart Backend.
3. Apply migration 018, then sign in as superadmin. In Integrations, choose
   OpenAI > Rotate secret. Credential name must be `api_key`; paste the secret
   and an audit reason. The encrypted value is never sent back to the browser.
4. Enable OpenAI with an audit reason. Choose Luna or Sol under AI
   troubleshooting, enter a sanitized issue and press Analyze.
5. Disable the provider in Integrations to stop new requests. Rotation disables
   it automatically. API access, quota, and billing must be configured with
   the provider separately.

Limits: at most five diagnosis requests per minute per admin route, 12-second
upstream timeout, 500 output tokens, no upstream response bodies in error
messages, `store=false`. Only superadmins can invoke this endpoint. The
operator must not paste user identifiers, IPs or credentials. No user-facing
assistant, automatic route action, per-user budget enforcement, or model
training is included in this first integration.
