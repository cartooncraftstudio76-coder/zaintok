import { json, requireKv, type SaasEnv } from "../../_lib/auth";
import { applyStripeEvent, verifyStripeSignature } from "../../_lib/billing";

// Stripe webhook receiver. No same-origin check (Stripe calls server-to-server);
// authenticity comes from the HMAC signature over the raw body instead.
export const onRequestPost = async ({ request, env }: { request: Request; env: SaasEnv }) => {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    return json({ ok: false, error: "Stripe webhook is not configured." }, 503);
  }
  const payload = await request.text();
  const valid = await verifyStripeSignature(
    payload, request.headers.get("Stripe-Signature"), env.STRIPE_WEBHOOK_SECRET);
  if (!valid) return json({ ok: false, error: "Invalid Stripe signature." }, 400);
  let event: any;
  try { event = JSON.parse(payload); } catch { return json({ ok: false, error: "Invalid event payload." }, 400); }
  try {
    await applyStripeEvent(requireKv(env), env, event);
  } catch {
    // Non-2xx makes Stripe retry, which is what we want on storage failure.
    return json({ ok: false, error: "Webhook handling failed." }, 500);
  }
  return json({ received: true });
};
