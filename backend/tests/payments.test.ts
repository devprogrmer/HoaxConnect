import "./setup.js";

import assert from "node:assert/strict";
import { test } from "node:test";

import { zarinpalCall } from "../src/payments.js";

test("Zarinpal adapter sends JSON and accepts only a successful HTTP response", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let captured: { url: string; init?: RequestInit } | undefined;
  globalThis.fetch = async (input, init) => {
    captured = { url: String(input), init };
    return new Response(JSON.stringify({ data: { code: 100, authority: "A000000000000000000000000000000001" } }), {
      status: 200, headers: { "content-type": "application/json" },
    });
  };

  const response = await zarinpalCall("request.json", { merchant_id: "secret", amount: 10000 });
  assert.equal(response.data?.code, 100);
  assert.match(captured!.url, /\/request\.json$/);
  assert.equal(captured!.init?.method, "POST");
  assert.deepEqual(JSON.parse(String(captured!.init?.body)), { merchant_id: "secret", amount: 10000 });
});

test("Zarinpal adapter converts provider/network failures to a stable public error", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => new Response("upstream error", { status: 503 });
  await assert.rejects(
    zarinpalCall("verify.json", {}),
    (error: { code?: string; statusCode?: number }) =>
      error.code === "PAYMENT_PROVIDER_UNAVAILABLE" && error.statusCode === 502,
  );
});
