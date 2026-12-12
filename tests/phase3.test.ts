import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestGet as authGet, onRequestPost as authPost } from "../functions/api/auth";
import { onRequestGet as billingGet, onRequestPost as billingPost } from "../functions/api/billing";
import { onRequestPost as stripeWebhook } from "../functions/api/stripe/webhook";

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
const emailEnv = (kv = new MemoryKV()) => ({
  WP_REPAIR_QUEUE: kv, RESEND_API_KEY: "re_test_key", EMAIL_FROM: "Zaintok <hello@example.com>",
}) as any;
const stripeEnv = (kv = new MemoryKV()) => ({
  WP_REPAIR_QUEUE: kv, STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: "whsec_test",
  STRIPE_PRICE_PRO: "price_pro", STRIPE_PRICE_BUSINESS: "price_business",
}) as any;

function mockResend() {
  const sent: any[] = [];
  vi.stubGlobal("fetch", async (url: string, init: any) => {
    expect(String(url)).toBe("https://api.resend.com/emails");
    expect(init.headers.Authorization).toBe("Bearer re_test_key");
    sent.push(JSON.parse(init.body));
    return Response.json({ id: "email_1" });
  });
  return sent;
}
async function signup(e: any, email = "owner@example.com") {
  const res = await authPost({ request: req("/api/auth", { action: "signup", name: "Owner", email, password: "correct horse battery" }), env: e });
  const cookie = (res.headers.get("Set-Cookie") || "").split(";")[0];
  return { res, cookie, data: await res.clone().json() };
}
function tokenFromEmail(sent: any[], param: string): string {
  const match = String(sent[sent.length - 1].text).match(new RegExp(`${param}=([a-f0-9]{64})`));
  if (!match) throw new Error(`no ${param} token in email`);
  return match[1];
}
function storedUser(e: any) {
  const entry = [...e.WP_REPAIR_QUEUE.values.entries()].find(([k]) => k.startsWith("user:"));
  return JSON.parse(entry![1]);
}

afterEach(() => vi.unstubAllGlobals());

describe("Phase 3 email verification", () => {
  it("sends verification email on signup, verifies once, token cannot be reused", async () => {
    const e = emailEnv();
    const sent = mockResend();
    const { res, cookie, data } = await signup(e);
    expect(res.status).toBe(201);
    expect(data.emailConfigured).toBe(true);
    expect(data.verificationEmailSent).toBe(true);
    expect(data.user.emailVerified).toBe(false);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(["owner@example.com"]);
    // Raw token is never stored in KV.
    const token = tokenFromEmail(sent, "verify_token");
    expect([...e.WP_REPAIR_QUEUE.values.values()].join(" ")).not.toContain(token);

    const verify = await authPost({ request: req("/api/auth", { action: "verify-email", token }), env: e });
    expect(verify.status).toBe(200);
    const me = await authGet({ request: req("/api/auth", undefined, cookie), env: e });
    expect((await me.json()).user.emailVerified).toBe(true);

    const reuse = await authPost({ request: req("/api/auth", { action: "verify-email", token }), env: e });
    expect(reuse.status).toBe(400);
  });

  it("account still works when email is not configured; resend says so honestly", async () => {
    const e = { WP_REPAIR_QUEUE: new MemoryKV() } as any;
    const { res, cookie, data } = await signup(e);
    expect(res.status).toBe(201);
    expect(data.emailConfigured).toBe(false);
    expect(data.verificationEmailSent).toBe(false);
    const me = await authGet({ request: req("/api/auth", undefined, cookie), env: e });
    expect(me.status).toBe(200);
    const resend = await authPost({ request: req("/api/auth", { action: "resend-verification" }, cookie), env: e });
    const resendData = await resend.json();
    expect(resendData.verificationEmailSent).toBe(false);
    expect(resendData.message).toContain("not configured");
  });

  it("resend-verification sends a fresh link for signed-in unverified user", async () => {
    const e = emailEnv();
    const sent = mockResend();
    const { cookie } = await signup(e);
    const resend = await authPost({ request: req("/api/auth", { action: "resend-verification" }, cookie), env: e });
    expect((await resend.json()).verificationEmailSent).toBe(true);
    expect(sent).toHaveLength(2);
    const anon = await authPost({ request: req("/api/auth", { action: "resend-verification" }), env: e });
    expect(anon.status).toBe(401);
  });
});

describe("Phase 3 password reset", () => {
  it("forgot-password is enumeration-safe", async () => {
    const e = emailEnv();
    const sent = mockResend();
    await signup(e);
    sent.length = 0;
    const existing = await authPost({ request: req("/api/auth", { action: "forgot-password", email: "owner@example.com" }), env: e });
    const missing = await authPost({ request: req("/api/auth", { action: "forgot-password", email: "nobody@example.com" }), env: e });
    expect(existing.status).toBe(missing.status);
    expect(await existing.json()).toEqual(await missing.json());
    expect(sent).toHaveLength(1); // only the real account got an email
  });

  it("reset sets new password, invalidates old sessions, token single-use", async () => {
    const e = emailEnv();
    const sent = mockResend();
    const { cookie } = await signup(e);
    await authPost({ request: req("/api/auth", { action: "forgot-password", email: "owner@example.com" }), env: e });
    const token = tokenFromEmail(sent, "reset_token");
    expect([...e.WP_REPAIR_QUEUE.values.values()].join(" ")).not.toContain(token);

    const short = await authPost({ request: req("/api/auth", { action: "reset-password", token, password: "short" }), env: e });
    expect(short.status).toBe(400);

    const reset = await authPost({ request: req("/api/auth", { action: "reset-password", token, password: "brand new password 123" }), env: e });
    expect(reset.status).toBe(200);

    // Old session is invalidated by the session-version bump.
    const me = await authGet({ request: req("/api/auth", undefined, cookie), env: e });
    expect(me.status).toBe(401);
    // Old password rejected, new password works.
    const oldLogin = await authPost({ request: req("/api/auth", { action: "login", email: "owner@example.com", password: "correct horse battery" }), env: e });
    expect(oldLogin.status).toBe(401);
    const newLogin = await authPost({ request: req("/api/auth", { action: "login", email: "owner@example.com", password: "brand new password 123" }), env: e });
    expect(newLogin.status).toBe(200);
    // Token reuse fails.
    const reuse = await authPost({ request: req("/api/auth", { action: "reset-password", token, password: "another new password" }), env: e });
    expect(reuse.status).toBe(400);
  });
});

describe("Phase 3 Stripe billing", () => {
  it("checkout is blocked honestly when Stripe is not configured", async () => {
    const e = { WP_REPAIR_QUEUE: new MemoryKV() } as any;
    const { cookie } = await signup(e);
    const config = await billingGet({ request: req("/api/billing", undefined, cookie), env: e });
    expect((await config.json()).configured).toBe(false);
    const checkout = await billingPost({ request: req("/api/billing", { action: "checkout", plan: "pro" }, cookie), env: e });
    expect(checkout.status).toBe(503);
    expect((await checkout.json()).error).toContain("not enabled");
  });

  it("creates a Stripe checkout session for a signed-in user", async () => {
    const e = stripeEnv();
    const { cookie } = await signup(e);
    let captured: { url: string; body: URLSearchParams; auth: string } | null = null;
    vi.stubGlobal("fetch", async (url: string, init: any) => {
      captured = { url: String(url), body: new URLSearchParams(init.body), auth: init.headers.Authorization };
      return Response.json({ id: "cs_1", url: "https://checkout.stripe.com/c/pay/cs_1" });
    });
    const checkout = await billingPost({ request: req("/api/billing", { action: "checkout", plan: "pro" }, cookie), env: e });
    expect(checkout.status).toBe(200);
    expect((await checkout.json()).url).toContain("checkout.stripe.com");
    expect(captured!.url).toBe("https://api.stripe.com/v1/checkout/sessions");
    expect(captured!.auth).toBe("Bearer sk_test_x");
    expect(captured!.body.get("mode")).toBe("subscription");
    expect(captured!.body.get("line_items[0][price]")).toBe("price_pro");
    expect(captured!.body.get("success_url")).toBe("https://zaintok.pages.dev/?billing=success");
    expect(captured!.body.get("metadata[plan]")).toBe("pro");
    expect(captured!.body.get("client_reference_id")).toBe(storedUser(e).id);

    const anon = await billingPost({ request: req("/api/billing", { action: "checkout", plan: "pro" }), env: e });
    expect(anon.status).toBe(401);
  });

  async function webhookRequest(e: any, event: any, secret = "whsec_test") {
    const payload = JSON.stringify(event);
    const t = Math.floor(Date.now() / 1000);
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${t}.${payload}`));
    const sig = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
    return new Request("https://zaintok.pages.dev/api/stripe/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "Stripe-Signature": `t=${t},v1=${sig}` },
      body: payload,
    });
  }

  it("webhook verifies signature and upgrades then downgrades the plan", async () => {
    const e = stripeEnv();
    const { cookie } = await signup(e);
    const userId = storedUser(e).id;

    // Bad signature rejected, plan unchanged.
    const bad = await stripeWebhook({
      request: await webhookRequest(e, {
        type: "checkout.session.completed",
        data: { object: { client_reference_id: userId, customer: "cus_1", subscription: "sub_1", metadata: { user_id: userId, plan: "pro" } } },
      }, "whsec_wrong"),
      env: e,
    });
    expect(bad.status).toBe(400);
    expect(storedUser(e).plan).toBe("free");

    // Valid checkout completion upgrades to Pro and records customer.
    const ok = await stripeWebhook({
      request: await webhookRequest(e, {
        type: "checkout.session.completed",
        data: { object: { client_reference_id: userId, customer: "cus_1", subscription: "sub_1", metadata: { user_id: userId, plan: "pro" } } },
      }),
      env: e,
    });
    expect(ok.status).toBe(200);
    expect(storedUser(e).plan).toBe("pro");
    expect(storedUser(e).stripeCustomerId).toBe("cus_1");
    const me = await authGet({ request: req("/api/auth", undefined, cookie), env: e });
    expect((await me.json()).user.plan).toBe("pro");

    // Subscription update to Business price (found via customer index).
    const upgrade = await stripeWebhook({
      request: await webhookRequest(e, {
        type: "customer.subscription.updated",
        data: { object: { id: "sub_1", customer: "cus_1", status: "active", metadata: {}, items: { data: [{ price: { id: "price_business" } }] } } },
      }),
      env: e,
    });
    expect(upgrade.status).toBe(200);
    expect(storedUser(e).plan).toBe("business");

    // Subscription deleted downgrades to Free.
    const deleted = await stripeWebhook({
      request: await webhookRequest(e, {
        type: "customer.subscription.deleted",
        data: { object: { id: "sub_1", customer: "cus_1", status: "canceled", metadata: { user_id: userId } } },
      }),
      env: e,
    });
    expect(deleted.status).toBe(200);
    expect(storedUser(e).plan).toBe("free");
  });

  it("webhook returns 503 when webhook secret is not configured", async () => {
    const e = { WP_REPAIR_QUEUE: new MemoryKV() } as any;
    const res = await stripeWebhook({ request: await webhookRequest(e, { type: "x", data: { object: {} } }), env: e });
    expect(res.status).toBe(503);
  });
});
