// Zaintok SaaS Phase 3: Stripe billing via the REST API (no SDK dependency).
// Everything is env-gated: without STRIPE_SECRET_KEY and price IDs, checkout
// is honestly unavailable and the UI says payments are not enabled yet.
import {
  constantTimeEqual, getUserById, publicAppUrl, saveUser,
  type PlanId, type SaasEnv, type SaasKV, type UserRecord,
} from "./auth";

export type PaidPlanId = Exclude<PlanId, "free">;

export function stripePriceFor(env: SaasEnv, plan: PaidPlanId): string {
  return (plan === "pro" ? env.STRIPE_PRICE_PRO : env.STRIPE_PRICE_BUSINESS) || "";
}
export function billingConfigured(env: SaasEnv): boolean {
  return Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_PRICE_PRO && env.STRIPE_PRICE_BUSINESS);
}

async function stripeRequest(env: SaasEnv, path: string, params: Record<string, string>): Promise<any> {
  const response = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params).toString(),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`Stripe request failed (HTTP ${response.status}).`);
  return data;
}

export async function createCheckoutSession(env: SaasEnv, user: UserRecord, plan: PaidPlanId): Promise<string> {
  const base = publicAppUrl(env);
  const params: Record<string, string> = {
    mode: "subscription",
    "line_items[0][price]": stripePriceFor(env, plan),
    "line_items[0][quantity]": "1",
    success_url: `${base}/?billing=success`,
    cancel_url: `${base}/?billing=cancelled`,
    client_reference_id: user.id,
    "metadata[user_id]": user.id,
    "metadata[plan]": plan,
    "subscription_data[metadata][user_id]": user.id,
    "subscription_data[metadata][plan]": plan,
  };
  if (user.stripeCustomerId) params.customer = user.stripeCustomerId;
  else params.customer_email = user.email;
  const session = await stripeRequest(env, "checkout/sessions", params);
  if (!session?.url) throw new Error("Stripe did not return a checkout URL.");
  return session.url as string;
}

export async function createPortalSession(env: SaasEnv, user: UserRecord): Promise<string> {
  if (!user.stripeCustomerId) throw new Error("No billing customer exists for this account yet.");
  const session = await stripeRequest(env, "billing_portal/sessions", {
    customer: user.stripeCustomerId,
    return_url: `${publicAppUrl(env)}/?billing=portal`,
  });
  if (!session?.url) throw new Error("Stripe did not return a portal URL.");
  return session.url as string;
}

// Stripe webhook signature: header "t=<unix>,v1=<hex hmac>[,v1=...]",
// signed payload is "<t>.<raw body>", HMAC-SHA256 with the webhook secret.
export async function verifyStripeSignature(
  payload: string, header: string | null, secret: string, toleranceSeconds = 300,
): Promise<boolean> {
  if (!header || !secret) return false;
  let timestamp = "";
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === "t") timestamp = rest.join("=");
    if (key === "v1") signatures.push(rest.join("="));
  }
  const ts = Number(timestamp);
  if (!timestamp || !Number.isFinite(ts) || signatures.length === 0) return false;
  if (Math.abs(Date.now() / 1000 - ts) > toleranceSeconds) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}.${payload}`));
  const expected = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return signatures.some((sig) => constantTimeEqual(sig, expected));
}

function planFromPrice(env: SaasEnv, priceId: unknown): PaidPlanId | null {
  if (priceId && priceId === env.STRIPE_PRICE_PRO) return "pro";
  if (priceId && priceId === env.STRIPE_PRICE_BUSINESS) return "business";
  return null;
}
function planFromMetadata(value: unknown): PaidPlanId | null {
  return value === "pro" || value === "business" ? value : null;
}

async function findUserForStripeObject(kv: SaasKV, object: any): Promise<UserRecord | null> {
  const userId = object?.metadata?.user_id || object?.client_reference_id;
  if (typeof userId === "string" && userId) {
    const user = await getUserById(kv, userId);
    if (user) return user;
  }
  const customerId = typeof object?.customer === "string" ? object.customer : "";
  if (customerId) {
    const indexedId = await kv.get(`stripe-customer:${customerId}`);
    if (indexedId) return getUserById(kv, indexedId);
  }
  return null;
}

// Applies a verified Stripe event to the user's plan in KV.
// Returns true when the event type is one we handle.
export async function applyStripeEvent(kv: SaasKV, env: SaasEnv, event: any): Promise<boolean> {
  const object = event?.data?.object;
  if (!object || typeof event?.type !== "string") return false;

  if (event.type === "checkout.session.completed") {
    const user = await findUserForStripeObject(kv, object);
    const plan = planFromMetadata(object.metadata?.plan);
    if (!user || !plan) return true;
    user.plan = plan;
    if (typeof object.customer === "string") {
      user.stripeCustomerId = object.customer;
      await kv.put(`stripe-customer:${object.customer}`, user.id);
    }
    if (typeof object.subscription === "string") user.stripeSubscriptionId = object.subscription;
    await saveUser(kv, user);
    return true;
  }

  if (event.type === "customer.subscription.updated") {
    const user = await findUserForStripeObject(kv, object);
    if (!user) return true;
    const status = String(object.status || "");
    if (["active", "trialing", "past_due"].includes(status)) {
      const priceId = object.items?.data?.[0]?.price?.id;
      const plan = planFromPrice(env, priceId) || planFromMetadata(object.metadata?.plan);
      if (plan) user.plan = plan;
    } else {
      user.plan = "free";
    }
    if (typeof object.id === "string") user.stripeSubscriptionId = object.id;
    if (typeof object.customer === "string") {
      user.stripeCustomerId = object.customer;
      await kv.put(`stripe-customer:${object.customer}`, user.id);
    }
    await saveUser(kv, user);
    return true;
  }

  if (event.type === "customer.subscription.deleted") {
    const user = await findUserForStripeObject(kv, object);
    if (!user) return true;
    user.plan = "free";
    user.stripeSubscriptionId = undefined;
    await saveUser(kv, user);
    return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// Paddle Billing (primary provider for an Oman/Pakistan seller, where Stripe
// direct accounts are unsupported). Paddle is merchant of record: it handles
// checkout, tax and payouts. Checkout runs client-side via Paddle.js with a
// public client-side token; the plan is only ever changed by the signed
// webhook below, never by the browser. Stripe code above stays intact as a
// fallback; Paddle is preferred whenever it is configured.
// ---------------------------------------------------------------------------

export type PaddleEnvironment = "sandbox" | "live";

export function paddleEnvironment(env: SaasEnv): PaddleEnvironment {
  return env.PADDLE_ENV === "sandbox" ? "sandbox" : "live";
}
export function paddlePriceFor(env: SaasEnv, plan: PaidPlanId): string {
  return (plan === "pro" ? env.PADDLE_PRICE_PRO : env.PADDLE_PRICE_BUSINESS) || "";
}
// Checkout is only offered when the webhook secret is also present — without
// it a payment could never upgrade the plan, so offering checkout would be
// dishonest. The API key is only needed for the customer portal.
export function paddleConfigured(env: SaasEnv): boolean {
  return Boolean(
    env.PADDLE_CLIENT_TOKEN && env.PADDLE_PRICE_PRO &&
    env.PADDLE_PRICE_BUSINESS && env.PADDLE_WEBHOOK_SECRET);
}
// Public checkout config: client-side token and price IDs are public
// identifiers by design (they ship in every Paddle.js integration). The API
// key and webhook secret are never included.
export function paddlePublicConfig(env: SaasEnv) {
  if (!paddleConfigured(env)) return null;
  return {
    clientToken: env.PADDLE_CLIENT_TOKEN as string,
    environment: paddleEnvironment(env),
    prices: { pro: env.PADDLE_PRICE_PRO as string, business: env.PADDLE_PRICE_BUSINESS as string },
  };
}
export function billingProvider(env: SaasEnv): "paddle" | "stripe" | null {
  if (paddleConfigured(env)) return "paddle";
  if (billingConfigured(env)) return "stripe";
  return null;
}

function paddleApiBase(env: SaasEnv): string {
  return paddleEnvironment(env) === "sandbox"
    ? "https://sandbox-api.paddle.com"
    : "https://api.paddle.com";
}

// Paddle customer portal session (manage/cancel subscription, invoices).
export async function createPaddlePortalSession(env: SaasEnv, user: UserRecord): Promise<string> {
  if (!env.PADDLE_API_KEY) throw new Error("Paddle API key is not configured.");
  if (!user.paddleCustomerId) throw new Error("No Paddle customer exists for this account yet.");
  const response = await fetch(
    `${paddleApiBase(env)}/customers/${encodeURIComponent(user.paddleCustomerId)}/portal-sessions`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.PADDLE_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        user.paddleSubscriptionId ? { subscription_ids: [user.paddleSubscriptionId] } : {}),
    });
  const data: any = await response.json().catch(() => ({}));
  const url = data?.data?.urls?.general?.overview;
  if (!response.ok || typeof url !== "string" || !url) {
    throw new Error(`Paddle portal request failed (HTTP ${response.status}).`);
  }
  return url;
}

// Paddle webhook signature: header "ts=<unix>;h1=<hex hmac>",
// signed payload is "<ts>:<raw body>", HMAC-SHA256 with the notification
// destination secret.
export async function verifyPaddleSignature(
  payload: string, header: string | null, secret: string, toleranceSeconds = 300,
): Promise<boolean> {
  if (!header || !secret) return false;
  let timestamp = "";
  const signatures: string[] = [];
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === "ts") timestamp = rest.join("=");
    if (key === "h1") signatures.push(rest.join("="));
  }
  const ts = Number(timestamp);
  if (!timestamp || !Number.isFinite(ts) || signatures.length === 0) return false;
  if (Math.abs(Date.now() / 1000 - ts) > toleranceSeconds) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}:${payload}`));
  const expected = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return signatures.some((sig) => constantTimeEqual(sig, expected));
}

function planFromPaddlePrice(env: SaasEnv, data: any): PaidPlanId | null {
  const items = Array.isArray(data?.items) ? data.items : [];
  for (const item of items) {
    const priceId = item?.price?.id || item?.price_id;
    if (priceId && priceId === env.PADDLE_PRICE_PRO) return "pro";
    if (priceId && priceId === env.PADDLE_PRICE_BUSINESS) return "business";
  }
  return null;
}

async function findUserForPaddleObject(kv: SaasKV, data: any): Promise<UserRecord | null> {
  const userId = data?.custom_data?.userId || data?.custom_data?.user_id;
  if (typeof userId === "string" && userId) {
    const user = await getUserById(kv, userId);
    if (user) return user;
  }
  const customerId = typeof data?.customer_id === "string" ? data.customer_id : "";
  if (customerId) {
    const indexedId = await kv.get(`paddle-customer:${customerId}`);
    if (indexedId) return getUserById(kv, indexedId);
  }
  return null;
}

async function recordPaddleIds(kv: SaasKV, user: UserRecord, data: any, subscriptionId?: string) {
  if (typeof data?.customer_id === "string" && data.customer_id) {
    user.paddleCustomerId = data.customer_id;
    await kv.put(`paddle-customer:${data.customer_id}`, user.id);
  }
  if (subscriptionId) user.paddleSubscriptionId = subscriptionId;
}

// Applies a verified Paddle event to the user's plan in KV.
// Returns true when the event type is one we handle. Unknown users are
// ignored safely (still handled) so Paddle does not retry forever.
// Limitation: a cancellation scheduled for period end (scheduled_change)
// only downgrades when Paddle sends subscription.canceled with status
// "canceled"; an "active" subscription with a future scheduled cancel keeps
// its plan until then, which is the correct behaviour.
export async function applyPaddleEvent(kv: SaasKV, env: SaasEnv, event: any): Promise<boolean> {
  const type = typeof event?.event_type === "string" ? event.event_type : "";
  const data = event?.data;
  if (!data || typeof data !== "object") return false;

  if (type.startsWith("subscription.")) {
    const user = await findUserForPaddleObject(kv, data);
    if (!user) return true;
    const status = String(data.status || "");
    if (status === "active" || status === "trialing") {
      const plan = planFromPaddlePrice(env, data);
      if (plan) user.plan = plan;
    } else if (["canceled", "paused", "past_due"].includes(status) ||
               ["subscription.canceled", "subscription.paused", "subscription.past_due"].includes(type)) {
      user.plan = "free";
    }
    // Other statuses (e.g. incomplete) record ids only, plan unchanged.
    await recordPaddleIds(kv, user, data, typeof data.id === "string" ? data.id : undefined);
    await saveUser(kv, user);
    return true;
  }

  if (type === "transaction.completed") {
    const user = await findUserForPaddleObject(kv, data);
    if (!user) return true;
    const plan = planFromPaddlePrice(env, data);
    if (plan) user.plan = plan;
    await recordPaddleIds(
      kv, user, data,
      typeof data.subscription_id === "string" ? data.subscription_id : undefined);
    await saveUser(kv, user);
    return true;
  }

  return false;
}
