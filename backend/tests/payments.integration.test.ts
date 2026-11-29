import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

const databaseUrl = process.env.HC_STAGE5_TEST_DATABASE_URL;

test("verified callback grants an entitlement exactly once", { skip: !databaseUrl }, async (t) => {
  const database = new URL(databaseUrl!);
  assert.ok(["localhost", "127.0.0.1", "::1"].includes(database.hostname));
  assert.match(decodeURIComponent(database.pathname), /(^|[-_/])test($|[-_])/i);
  const encryptionKey = Buffer.alloc(32, 9);
  Object.assign(process.env, {
    NODE_ENV: "test", DATABASE_URL: databaseUrl, DATABASE_SSL: "false", LOG_LEVEL: "silent",
    JWT_ACCESS_SECRET: "a".repeat(128), JWT_ISSUER: "https://api.hoaxconnect.test",
    JWT_AUDIENCE: "hoaxconnect-desktop", REFRESH_TOKEN_PEPPER: "b".repeat(128),
    REFRESH_RECOVERY_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    ADMIN_SECRET_ENCRYPTION_KEY: encryptionKey.toString("base64"),
    PAYMENT_CALLBACK_BASE_URL: "https://api.hoaxconnect.test",
  });
  await import("../src/migrate.js");
  const [{ buildApp }, { pool }, { encryptProviderCredentials }] = await Promise.all([
    import("../src/app.js"), import("../src/db.js"), import("../src/admin-security.js"),
  ]);
  const app = await buildApp();
  const suffix = randomUUID().replaceAll("-", "");
  const ids: Record<string, string> = {};
  const originalFetch = globalThis.fetch;
  t.after(async () => {
    globalThis.fetch = originalFetch;
    if (ids.payment) await pool.query("DELETE FROM payments WHERE id = $1", [ids.payment]);
    if (ids.user) await pool.query("DELETE FROM subscriptions WHERE user_id = $1", [ids.user]);
    if (ids.user) await pool.query("DELETE FROM users WHERE id = $1", [ids.user]);
    if (ids.plan) await pool.query("DELETE FROM plans WHERE id = $1", [ids.plan]);
    await pool.query("DELETE FROM admin_provider_secrets WHERE provider = 'zarinpal'");
    await app.close();
    await pool.end();
  });

  const secret = encryptProviderCredentials({ merchant_id: "merchant-test" }, encryptionKey);
  await pool.query(
    `INSERT INTO admin_provider_secrets (provider, credentials_ciphertext, credentials_nonce, credentials_tag, enabled)
     VALUES ('zarinpal', $1, $2, $3, true)
     ON CONFLICT (provider) DO UPDATE SET credentials_ciphertext=$1, credentials_nonce=$2, credentials_tag=$3, enabled=true`,
    [secret.ciphertext, secret.nonce, secret.tag],
  );
  const user = await pool.query<{ id: string }>(
    `INSERT INTO users (email, email_normalized, username, password_hash)
     VALUES ($1, $1, $2, 'test-hash') RETURNING id`, [`pay-${suffix}@example.test`, `pay_${suffix}`]);
  ids.user = user.rows[0]!.id;
  const plan = await pool.query<{ id: string }>(
    `INSERT INTO plans (code, name, duration_days, traffic_quota_bytes, device_limit,
       concurrent_session_limit, price_minor, currency, enabled)
     VALUES ($1, 'Commercial Test', 30, 50000000000, 3, 2, 100000, 'IRR', true) RETURNING id`,
    [`commercial-${suffix}`]);
  ids.plan = plan.rows[0]!.id;
  const authority = `A${suffix.slice(0, 35)}`;
  const payment = await pool.query<{ id: string }>(
    `INSERT INTO payments (user_id, plan_id, provider, provider_payment_id, idempotency_key,
       amount_minor, currency) VALUES ($1, $2, 'zarinpal', $3, $4, 100000, 'IRR') RETURNING id`,
    [ids.user, ids.plan, authority, `idem-${suffix}`]);
  ids.payment = payment.rows[0]!.id;
  globalThis.fetch = async () => new Response(JSON.stringify({ data: { code: 100, ref_id: 777 } }), {
    status: 200, headers: { "content-type": "application/json" },
  });

  const url = `/api/v1/client/payments/callback/zarinpal?payment_id=${ids.payment}&Authority=${authority}&Status=OK`;
  const first = await app.inject({ method: "GET", url });
  const second = await app.inject({ method: "GET", url });
  assert.equal(first.statusCode, 200, first.body);
  assert.equal(second.statusCode, 200, second.body);
  assert.equal(second.json().data.already_processed, true);
  const state = await pool.query<{ subscriptions: string; grants: string; quota: string }>(
    `SELECT (SELECT count(*)::text FROM subscriptions WHERE user_id=$1 AND status='active') subscriptions,
            (SELECT count(*)::text FROM payment_events WHERE payment_id=$2 AND event_type='entitlement_granted') grants,
            (SELECT traffic_quota_bytes::text FROM subscriptions WHERE user_id=$1 AND status='active') quota`,
    [ids.user, ids.payment]);
  assert.deepEqual(state.rows[0], { subscriptions: "1", grants: "1", quota: "50000000000" });
});
