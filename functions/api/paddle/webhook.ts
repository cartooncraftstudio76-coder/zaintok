import { json, requireKv, type SaasEnv } from "../../_lib/auth";
import { applyPaddleEvent, verifyPaddleSignature } from "../../_lib/billing";

// Paddle webhook receiver. No same-origin check (Paddle calls
// server-to-server); authenticity comes from the HMAC signature over the
// raw body instead. Register this URL as a notification destination in
// Paddle: https://zaintok.pages.dev/api/paddle/webhook
export const onRequestPost = async ({ request, env }: { request: Request; env: SaasEnv }) => {
  if (!env.PADDLE_WEBHOOK_SECRET) {
    return json({ ok: false, error: "Paddle webhook is not configured." }, 503);
  }
  const payload = await request.text();
  const valid = await verifyPaddleSignature(
    payload, request.headers.get("Paddle-Signature"), env.PADDLE_WEBHOOK_SECRET);
  if (!valid) return json({ ok: false, error: "Invalid Paddle signature." }, 401);
  let event: any;
  try { event = JSON.parse(payload); } catch { return json({ ok: false, error: "Invalid event payload." }, 400); }
  try {
    await applyPaddleEvent(requireKv(env), env, event);
  } catch {
    // Non-2xx makes Paddle retry, which is what we want on storage failure.
    return json({ ok: false, error: "Webhook handling failed." }, 500);
  }
  return json({ received: true });
};
