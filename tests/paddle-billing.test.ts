import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestPost as authPost } from "../functions/api/auth";
import { onRequestGet as billingGet, onRequestPost as billingPost } from "../functions/api/billing";
import { onRequestPost as paddleWebhook } from "../functions/api/paddle/webhook";

class MemoryKV {
  values = new Map<string, string>();
  async get(key: string) { return this.values.get(key) ?? null; }
  async put(key: string, value: string) { this.values.set(key, value); }
  async delete(key: string) { this.values.delete(key); }
  async list({ prefix }: { prefix: string }) {
    return { keys: [...this.values.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) };
  }
}
const req = (path: string, body?: unknown, cookie?: string) => new Request(`https://zaintok.pages.dev${path}`, {
  method: body === undefined ? "GET" : "POST",
  headers: { "content-type": "application/json", Origin: "https://zaintok.pages.dev", ...(cookie ? { Cookie: cookie } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});
const paddleEnv = (kv = new MemoryKV()) => ({
  WP_REPAIR_QUEUE: kv,
  PADDLE_CLIENT_TOKEN: "test_client_token_public",
  PADDLE_API_KEY: "pdl_apikey_secret_never_expose",
  PADDLE_WEBHOOK_SECRET: "pdl_ntfset_secret_never_expose",
  PADDLE_PRICE_PRO: "pri_pro",
  PADDLE_PRICE_BUSINESS: "pri_business",
  PADDLE_ENV: "sandbox",
  // Stripe also configured: Paddle must still be preferred.
  STRIPE_SECRET_KEY: "sk_test_x", STRIPE_PRICE_PRO: "price_pro", STRIPE_PRICE_BUSINESS: "price_business",
}) as any;

async function signup(e: any, email = "owner@example.com") {
  const res = await authPost({ request: req("/api/auth", { action: "signup", name: "Owner", email, password: "correct horse battery" }), env: e });
  const cookie = (res.headers.get("Set-Cookie") || "").split(";")[0];
  return { res, cookie, data: await res.clone().json() };
}
function storedUser(e: any) {
  const entry = [...e.WP_REPAIR_QUEUE.values.entries()].find(([k]) => k.startsWith("user:"));
  return JSON.parse(entry![1]);
}
async function webhookRequest(event: any, secret = "pdl_ntfset_secret_never_expose", tsOffset = 0) {
  const payload = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000) + tsOffset;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}:${payload}`));
  const sig = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return new Request("https://zaintok.pages.dev/api/paddle/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", "Paddle-Signature": `ts=${ts};h1=${sig}` },
    body: payload,
  });
}
const subscriptionEvent = (type: string, status: string, userId: string, priceId = "pri_pro") => ({
  event_type: type,
  data: {
    id: "sub_01", status, customer_id: "ctm_01",
    custom_data: { userId },
    items: [{ price: { id: priceId } }],
  },
});

afterEach(() => vi.unstubAllGlobals());

describe("Paddle billing config", () => {
  it("exposes only public checkout config, prefers Paddle over Stripe, leaks no secrets", async () => {
    const e = paddleEnv();
    const { cookie } = await signup(e);
    const res = await billingGet({ request: req("/api/billing", undefined, cookie), env: e });
    const text = await res.text();
    const data = JSON.parse(text);
    expect(data.paddleConfigured).toBe(true);
    expect(data.provider).toBe("paddle");
    expect(data.paddle.clientToken).toBe("test_client_token_public");
    expect(data.paddle.environment).toBe("sandbox");
    expect(data.paddle.prices).toEqual({ pro: "pri_pro", business: "pri_business" });
    expect(text).not.toContain("pdl_apikey_secret_never_expose");
    expect(text).not.toContain("pdl_ntfset_secret_never_expose");
    expect(text).not.toContain("sk_test_x");
  });

  it("paddle not configured without webhook secret; provider falls back to Stripe", async () => {
    const e = paddleEnv();
    delete e.PADDLE_WEBHOOK_SECRET;
    const data = await (await billingGet({ request: req("/api/billing"), env: e })).json();
    expect(data.paddleConfigured).toBe(false);
    expect(data.paddle).toBeNull();
    expect(data.provider).toBe("stripe");
  });
});

describe("Paddle webhook", () => {
  it("rejects invalid signature and stale timestamp with 401, plan unchanged", async () => {
    const e = paddleEnv();
    await signup(e);
    const userId = storedUser(e).id;
    const bad = await paddleWebhook({
      request: await webhookRequest(subscriptionEvent("subscription.activated", "active", userId), "wrong_secret"),
      env: e,
    });
    expect(bad.status).toBe(401);
    const stale = await paddleWebhook({
      request: await webhookRequest(subscriptionEvent("subscription.activated", "active", userId), undefined, -3600),
      env: e,
    });
    expect(stale.status).toBe(401);
    expect(storedUser(e).plan).toBe("free");
  });

  it("subscription.activated upgrades, canceled downgrades, ids recorded", async () => {
    const e = paddleEnv();
    await signup(e);
    const userId = storedUser(e).id;

    const ok = await paddleWebhook({
      request: await webhookRequest(subscriptionEvent("subscription.activated", "active", userId)),
      env: e,
    });
    expect(ok.status).toBe(200);
    expect(storedUser(e).plan).toBe("pro");
    expect(storedUser(e).paddleCustomerId).toBe("ctm_01");
    expect(storedUser(e).paddleSubscriptionId).toBe("sub_01");
    expect(e.WP_REPAIR_QUEUE.values.get("paddle-customer:ctm_01")).toBe(userId);

    // Plan change to Business via subscription.updated (customer index, no custom_data).
    const change = subscriptionEvent("subscription.updated", "active", userId, "pri_business");
    delete (change.data as any).custom_data;
    const upgraded = await paddleWebhook({ request: await webhookRequest(change), env: e });
    expect(upgraded.status).toBe(200);
    expect(storedUser(e).plan).toBe("business");

    const canceled = await paddleWebhook({
      request: await webhookRequest(subscriptionEvent("subscription.canceled", "canceled", userId, "pri_business")),
      env: e,
    });
    expect(canceled.status).toBe(200);
    expect(storedUser(e).plan).toBe("free");
  });

  it("past_due and paused downgrade to free", async () => {
    const e = paddleEnv();
    await signup(e);
    const userId = storedUser(e).id;
    await paddleWebhook({ request: await webhookRequest(subscriptionEvent("subscription.activated", "trialing", userId)), env: e });
    expect(storedUser(e).plan).toBe("pro");
    await paddleWebhook({ request: await webhookRequest(subscriptionEvent("subscription.past_due", "past_due", userId)), env: e });
    expect(storedUser(e).plan).toBe("free");
    await paddleWebhook({ request: await webhookRequest(subscriptionEvent("subscription.activated", "active", userId)), env: e });
    expect(storedUser(e).plan).toBe("pro");
    await paddleWebhook({ request: await webhookRequest(subscriptionEvent("subscription.paused", "paused", userId)), env: e });
    expect(storedUser(e).plan).toBe("free");
  });

  it("transaction.completed upgrades via custom_data and records subscription", async () => {
    const e = paddleEnv();
    await signup(e);
    const userId = storedUser(e).id;
    const res = await paddleWebhook({
      request: await webhookRequest({
        event_type: "transaction.completed",
        data: {
          id: "txn_01", customer_id: "ctm_01", subscription_id: "sub_01",
          custom_data: { userId }, items: [{ price: { id: "pri_business" } }],
        },
      }),
      env: e,
    });
    expect(res.status).toBe(200);
    expect(storedUser(e).plan).toBe("business");
    expect(storedUser(e).paddleSubscriptionId).toBe("sub_01");
  });

  it("unknown user is ignored safely with 200", async () => {
    const e = paddleEnv();
    await signup(e);
    const res = await paddleWebhook({
      request: await webhookRequest(subscriptionEvent("subscription.activated", "active", "no-such-user")),
      env: e,
    });
    expect(res.status).toBe(200);
    expect(storedUser(e).plan).toBe("free");
  });

  it("returns 503 when webhook secret is not configured", async () => {
    const e = { WP_REPAIR_QUEUE: new MemoryKV() } as any;
    const res = await paddleWebhook({
      request: await webhookRequest(subscriptionEvent("subscription.activated", "active", "x")),
      env: e,
    });
    expect(res.status).toBe(503);
  });
});

describe("Paddle customer portal", () => {
  it("creates a portal session via the sandbox API for a Paddle customer", async () => {
    const e = paddleEnv();
    const { cookie } = await signup(e);
    const userId = storedUser(e).id;
    await paddleWebhook({ request: await webhookRequest(subscriptionEvent("subscription.activated", "active", userId)), env: e });

    let captured: { url: string; auth: string; body: any } | null = null;
    vi.stubGlobal("fetch", async (url: string, init: any) => {
      captured = { url: String(url), auth: init.headers.Authorization, body: JSON.parse(init.body) };
      return Response.json({ data: { urls: { general: { overview: "https://customer-portal.paddle.com/x" } } } });
    });
    const res = await billingPost({ request: req("/api/billing", { action: "portal" }, cookie), env: e });
    expect(res.status).toBe(200);
    expect((await res.json()).url).toContain("customer-portal.paddle.com");
    expect(captured!.url).toBe("https://sandbox-api.paddle.com/customers/ctm_01/portal-sessions");
    expect(captured!.auth).toBe("Bearer pdl_apikey_secret_never_expose");
    expect(captured!.body).toEqual({ subscription_ids: ["sub_01"] });
  });
});
