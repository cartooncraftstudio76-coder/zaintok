import {
  emailConfigured, getSessionUser, json, rateLimit, requireKv, sameOrigin, type SaasEnv,
} from "../_lib/auth";
import {
  billingConfigured, billingProvider, createCheckoutSession, createPaddlePortalSession,
  createPortalSession, paddleConfigured, paddlePublicConfig, type PaidPlanId,
} from "../_lib/billing";

type Ctx = { request: Request; env: SaasEnv };

// Public config so the Plans UI can honestly show "payments not enabled yet"
// until the admin configures a provider. Paddle is preferred when configured
// (merchant of record; Stripe direct is unsupported for Oman/Pakistan
// sellers). Only public identifiers are exposed: the Paddle client-side
// token and price IDs ship in every Paddle.js integration by design. API
// keys and webhook secrets never leave the server.
export const onRequestGet = async ({ request, env }: Ctx) => {
  const user = await getSessionUser(request, env).catch(() => null);
  return json({
    ok: true,
    configured: billingConfigured(env),
    paddleConfigured: paddleConfigured(env),
    provider: billingProvider(env),
    paddle: paddlePublicConfig(env),
    emailConfigured: emailConfigured(env),
    plan: user?.plan || null,
    hasBillingCustomer: Boolean(user?.stripeCustomerId),
    hasPaddleCustomer: Boolean(user?.paddleCustomerId),
  });
};

export const onRequestPost = async ({ request, env }: Ctx) => {
  if (!sameOrigin(request)) return json({ ok: false, error: "Cross-origin requests are not allowed." }, 403);
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false, error: "Please sign in first." }, 401);
  let kv;
  try { kv = requireKv(env); } catch { return json({ ok: false, error: "Account storage is not configured on the server." }, 503); }
  let body: any;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Invalid request." }, 400); }

  try {
    if (body?.action === "checkout") {
      // Stripe hosted checkout. Paddle checkout runs client-side via
      // Paddle.js (see AccountView) and needs no server session.
      if (!billingConfigured(env)) {
        return json({ ok: false, error: "Payments are not enabled yet. The admin has not configured a payment provider." }, 503);
      }
      const plan = body.plan as PaidPlanId;
      if (plan !== "pro" && plan !== "business") return json({ ok: false, error: "Choose the Pro or Business plan." }, 400);
      if (user.plan === plan) return json({ ok: false, error: `You are already on the ${plan} plan.` }, 409);
      if (!(await rateLimit(kv, "billing-checkout", user.id, 10))) {
        return json({ ok: false, error: "Too many checkout attempts. Please wait 15 minutes." }, 429);
      }
      const url = await createCheckoutSession(env, user, plan);
      return json({ ok: true, url });
    }
    if (body?.action === "portal") {
      // Prefer the provider the customer actually subscribed through.
      if (user.paddleCustomerId) {
        if (!env.PADDLE_API_KEY) {
          return json({ ok: false, error: "Paddle billing portal is not configured yet. You can manage your subscription from the email Paddle sent you." }, 503);
        }
        const url = await createPaddlePortalSession(env, user);
        return json({ ok: true, url });
      }
      if (user.stripeCustomerId && billingConfigured(env)) {
        const url = await createPortalSession(env, user);
        return json({ ok: true, url });
      }
      return json({ ok: false, error: "No billing customer exists for this account yet. Upgrade to a paid plan first." }, 400);
    }
    return json({ ok: false, error: "Unknown action." }, 400);
  } catch {
    return json({ ok: false, error: "Billing service is unavailable. Please try again." }, 502);
  }
};
