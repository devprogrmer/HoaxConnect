# Commercial release runbook

The desktop reads enabled plans from the Backend. Prices and entitlements are
never accepted from the renderer. Checkout creates a pending payment, Zarinpal
is verified server-to-server, and the subscription is created or extended in
the same database transaction that marks the payment paid.

## Enable Zarinpal

1. Set `PAYMENT_CALLBACK_BASE_URL` to the public HTTPS API origin and set a
   random 32-byte base64 `ADMIN_SECRET_ENCRYPTION_KEY`.
2. In Admin → Integrations, rotate the `zarinpal` credential named
   `merchant_id`.
3. Review the masked value, then explicitly enable the provider. Credential
   rotation always disables it again.
4. Create enabled plans in IRR. The desktop displays IRR plans in toman but the
   provider request remains IRR.

## Reconciliation check

For every provider settlement, match the authority to
`payments.provider_payment_id`, the amount to `payments.amount_minor`, and the
immutable grant to `payment_events`. A payment may have exactly one
`entitlement_granted` event. Provider verification code 101 and repeated
callbacks return the existing paid result without extending the subscription.

Never manually mark a pending payment as paid. Investigate failed verification
records and use a separate, audited refund workflow before launch.
