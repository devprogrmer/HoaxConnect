import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";

import { decryptProviderCredentials } from "./admin-security.js";
import { authenticate } from "./auth.js";
import { config } from "./config.js";
import { pool } from "./db.js";
import { ApiError } from "./errors.js";

const checkoutSchema = z.object({
  plan_id: z.string().uuid(),
  idempotency_key: z.string().min(16).max(128).regex(/^[A-Za-z0-9_.:-]+$/),
});

const callbackSchema = z.object({
  payment_id: z.string().uuid(),
  Authority: z.string().min(8).max(128),
  Status: z.string().max(20),
});

type ProviderSecretRow = {
  credentials_ciphertext: Buffer;
  credentials_nonce: Buffer;
  credentials_tag: Buffer;
};

type ZarinpalResponse = {
  data?: { code?: number; authority?: string; ref_id?: number };
  errors?: unknown;
};

export async function zarinpalCall(
  path: "request.json" | "verify.json",
  body: Record<string, unknown>,
): Promise<ZarinpalResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`https://payment.zarinpal.com/pg/v4/payment/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json() as ZarinpalResponse;
  } catch {
    throw new ApiError(502, "PAYMENT_PROVIDER_UNAVAILABLE", "The payment provider is temporarily unavailable.");
  } finally {
    clearTimeout(timeout);
  }
}

async function merchantId(): Promise<string> {
  const key = config.adminSecretEncryptionKey;
  if (!key) throw new ApiError(503, "PAYMENT_PROVIDER_NOT_CONFIGURED", "Payment credential encryption is not configured.");
  const result = await pool.query<ProviderSecretRow>(
    `SELECT credentials_ciphertext, credentials_nonce, credentials_tag
     FROM admin_provider_secrets WHERE provider = 'zarinpal' AND enabled = true`,
  );
  const row = result.rows[0];
  if (!row) throw new ApiError(503, "PAYMENT_PROVIDER_NOT_CONFIGURED", "Zarinpal is not enabled.");
  const credentials = decryptProviderCredentials({
    ciphertext: row.credentials_ciphertext,
    nonce: row.credentials_nonce,
    tag: row.credentials_tag,
  }, key);
  const value = credentials.merchant_id?.trim();
  if (!value || value.length > 128) throw new ApiError(503, "PAYMENT_PROVIDER_NOT_CONFIGURED", "The Zarinpal merchant_id is missing.");
  return value;
}

async function listPlans() {
  const result = await pool.query(
    `SELECT id, code, name, duration_days, traffic_quota_bytes::text,
            device_limit, concurrent_session_limit, price_minor::text, currency, metadata
     FROM plans WHERE enabled = true ORDER BY price_minor, created_at`,
  );
  return result.rows;
}

async function checkout(request: FastifyRequest) {
  const auth = await authenticate(request);
  const input = checkoutSchema.parse(request.body);
  if (!config.paymentCallbackBaseUrl) {
    throw new ApiError(503, "PAYMENT_PROVIDER_NOT_CONFIGURED", "PAYMENT_CALLBACK_BASE_URL is not configured.");
  }
  const planResult = await pool.query<{
    id: string; name: string; price_minor: string; currency: string;
  }>("SELECT id, name, price_minor::text, currency FROM plans WHERE id = $1 AND enabled = true", [input.plan_id]);
  const plan = planResult.rows[0];
  if (!plan) throw new ApiError(404, "PLAN_NOT_FOUND", "The selected plan is unavailable.");
  if (plan.currency !== "IRR") throw new ApiError(409, "PLAN_CURRENCY_UNSUPPORTED", "Zarinpal plans must use IRR.");
  const amount = Number(plan.price_minor);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ApiError(409, "PLAN_PRICE_INVALID", "The selected plan has an invalid provider amount.");
  }

  const existing = await pool.query<{
    id: string; provider_payment_id: string | null; status: string;
  }>("SELECT id, provider_payment_id, status::text FROM payments WHERE idempotency_key = $1 AND user_id = $2", [input.idempotency_key, auth.userId]);
  if (existing.rows[0]) {
    const payment = existing.rows[0];
    return {
      payment_id: payment.id,
      status: payment.status,
      redirect_url: payment.provider_payment_id && payment.status === "pending"
        ? `https://www.zarinpal.com/pg/StartPay/${payment.provider_payment_id}` : null,
      reused: true,
    };
  }

  const created = await pool.query<{ id: string }>(
    `INSERT INTO payments (user_id, plan_id, provider, idempotency_key, amount_minor, currency,
       checkout_expires_at)
     VALUES ($1, $2, 'zarinpal', $3, $4, $5, now() + interval '30 minutes')
     ON CONFLICT (user_id, idempotency_key) DO NOTHING RETURNING id`,
    [auth.userId, plan.id, input.idempotency_key, plan.price_minor, plan.currency],
  );
  if (!created.rows[0]) {
    const raced = await pool.query<{ id: string; provider_payment_id: string | null; status: string }>(
      "SELECT id, provider_payment_id, status::text FROM payments WHERE user_id = $1 AND idempotency_key = $2",
      [auth.userId, input.idempotency_key],
    );
    const payment = raced.rows[0]!;
    return {
      payment_id: payment.id,
      status: payment.status,
      redirect_url: payment.provider_payment_id && payment.status === "pending"
        ? `https://www.zarinpal.com/pg/StartPay/${payment.provider_payment_id}` : null,
      reused: true,
    };
  }
  const paymentId = created.rows[0].id;
  try {
    const response = await zarinpalCall("request.json", {
      merchant_id: await merchantId(),
      amount,
      currency: "IRR",
      callback_url: `${config.paymentCallbackBaseUrl}/api/v1/client/payments/callback/zarinpal?payment_id=${paymentId}`,
      description: `HoaxConnect ${plan.name}`,
      metadata: {},
    });
    const code = response.data?.code;
    const authority = response.data?.authority;
    if (code !== 100 || !authority) throw new ApiError(502, "PAYMENT_REQUEST_REJECTED", "The payment provider rejected the request.");
    await pool.query(
      `UPDATE payments SET provider_payment_id = $2, provider_code = $3 WHERE id = $1;
       INSERT INTO payment_events (payment_id, event_type, provider_code) VALUES ($1, 'checkout_created', $3)`,
      [paymentId, authority, code],
    );
    return { payment_id: paymentId, status: "pending", redirect_url: `https://www.zarinpal.com/pg/StartPay/${authority}`, reused: false };
  } catch (error) {
    await pool.query(
      `UPDATE payments SET status = 'failed', failure_code = 'provider_request_failed' WHERE id = $1;
       INSERT INTO payment_events (payment_id, event_type) VALUES ($1, 'checkout_failed')`,
      [paymentId],
    );
    throw error;
  }
}

async function callback(request: FastifyRequest) {
  const input = callbackSchema.parse(request.query);
  const paymentResult = await pool.query<{
    id: string; plan_id: string; provider_payment_id: string; amount_minor: string; currency: string; status: string;
  }>(
    `SELECT id, plan_id, provider_payment_id, amount_minor::text, currency, status::text
     FROM payments WHERE id = $1 AND provider = 'zarinpal'`, [input.payment_id],
  );
  const payment = paymentResult.rows[0];
  if (!payment || payment.provider_payment_id !== input.Authority) throw new ApiError(404, "PAYMENT_NOT_FOUND", "Payment was not found.");
  if (payment.status === "paid") return { payment_id: payment.id, status: "paid", already_processed: true };
  if (input.Status !== "OK") {
    await pool.query(
      `UPDATE payments SET status = 'cancelled', failure_code = 'customer_cancelled' WHERE id = $1 AND status = 'pending';
       INSERT INTO payment_events (payment_id, event_type) VALUES ($1, 'callback_cancelled')`, [payment.id],
    );
    return { payment_id: payment.id, status: "cancelled", already_processed: false };
  }

  const verified = await zarinpalCall("verify.json", {
    merchant_id: await merchantId(), amount: Number(payment.amount_minor), authority: input.Authority,
  });
  const code = verified.data?.code;
  if (code !== 100 && code !== 101) {
    await pool.query(
      `UPDATE payments SET status = 'failed', provider_code = $2, failure_code = 'verification_failed' WHERE id = $1 AND status = 'pending';
       INSERT INTO payment_events (payment_id, event_type, provider_code) VALUES ($1, 'verification_failed', $2)`, [payment.id, code ?? null],
    );
    throw new ApiError(409, "PAYMENT_VERIFICATION_FAILED", "Payment could not be verified.");
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query<{ status: string; user_id: string; plan_id: string }>(
      "SELECT status::text, user_id, plan_id FROM payments WHERE id = $1 FOR UPDATE", [payment.id],
    );
    const current = locked.rows[0]!;
    if (current.status !== "paid") {
      const plan = await client.query<{
        duration_days: number; traffic_quota_bytes: string; device_limit: number; concurrent_session_limit: number;
      }>("SELECT duration_days, traffic_quota_bytes::text, device_limit, concurrent_session_limit FROM plans WHERE id = $1", [current.plan_id]);
      const entitlement = plan.rows[0]!;
      const active = await client.query<{ id: string }>(
        "SELECT id FROM subscriptions WHERE user_id = $1 AND status = 'active' FOR UPDATE", [current.user_id],
      );
      let subscriptionId: string;
      if (active.rows[0]) {
        subscriptionId = active.rows[0].id;
        await client.query(
          `UPDATE subscriptions SET plan_id = $2,
             ends_at = GREATEST(COALESCE(ends_at, now()), now()) + ($3 * interval '1 day'),
             traffic_quota_bytes = traffic_quota_bytes + $4,
             device_limit = $5, concurrent_session_limit = $6
           WHERE id = $1`,
          [subscriptionId, current.plan_id, entitlement.duration_days, entitlement.traffic_quota_bytes,
            entitlement.device_limit, entitlement.concurrent_session_limit],
        );
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO subscriptions (user_id, plan_id, status, starts_at, ends_at, traffic_quota_bytes,
             device_limit, concurrent_session_limit)
           VALUES ($1, $2, 'active', now(), now() + ($3 * interval '1 day'), $4, $5, $6) RETURNING id`,
          [current.user_id, current.plan_id, entitlement.duration_days, entitlement.traffic_quota_bytes,
            entitlement.device_limit, entitlement.concurrent_session_limit],
        );
        subscriptionId = inserted.rows[0]!.id;
      }
      await client.query(
        `UPDATE payments SET status = 'paid', subscription_id = $2, provider_code = $3,
           paid_at = COALESCE(paid_at, now()), verified_at = now(), failure_code = NULL, failure_message = NULL
         WHERE id = $1`, [payment.id, subscriptionId, code],
      );
      await client.query(
        `INSERT INTO payment_events (payment_id, event_type, provider_code, detail)
         VALUES ($1, 'entitlement_granted', $2, jsonb_build_object('ref_id', $3::text))`,
        [payment.id, code, verified.data?.ref_id ?? ""],
      );
    }
    await client.query("COMMIT");
    return { payment_id: payment.id, status: "paid", already_processed: current.status === "paid" };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function registerPaymentRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/v1/client/plans", async () => ({ data: await listPlans() }));
  app.post("/api/v1/client/plans/query", async (request) => {
    await authenticate(request);
    return { data: { plans: await listPlans() } };
  });
  app.post("/api/v1/client/payments/checkout", async (request) => ({ data: await checkout(request) }));
  app.get("/api/v1/client/payments/callback/zarinpal", async (request) => ({ data: await callback(request) }));
}
