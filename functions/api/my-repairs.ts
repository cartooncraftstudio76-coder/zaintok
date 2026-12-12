import { getSessionUser, json, rateLimit, requireKv, sameOrigin, type SaasEnv, type WebsiteRecord } from "../_lib/auth";
import { executeRepairAction, type RepairBody } from "../_lib/repair-actions";
import { normalizeSiteUrl, type RepairEnv } from "../_lib/repair-queue";

// Customer repair API (SaaS Phase 2): no admin key. Session required, and
// the caller may only act on their OWN VERIFIED website, selected by
// website_id. Another user's website id is simply not found (404, no
// existence leak); an own-but-unverified website gets a clear 403.
type Env = SaasEnv & RepairEnv;
type Body = RepairBody & { website_id?: string };

const ALLOWED = new Set([
  "connection", "rotate-secret", "rotate-site-secret", "status", "history",
  "create-preview", "create-rollback-preview", "job", "approval-token", "approve",
]);

export const onRequestPost = async ({ request, env }: { request: Request; env: Env }) => {
  if (!sameOrigin(request)) return json({ ok: false, error: "Cross-origin requests are not allowed." }, 403);
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false, error: "Please sign in first." }, 401);

  let body: Body;
  try { body = await request.json() as Body; }
  catch { return json({ ok: false, error: "Invalid request." }, 400); }
  if (!body.action || !ALLOWED.has(body.action)) {
    return json({ ok: false, error: "Unsupported repair action." }, 400);
  }

  let kv;
  try { kv = requireKv(env); } catch { return json({ ok: false, error: "Website storage is not configured on the server." }, 503); }

  const websiteId = typeof body.website_id === "string" ? body.website_id : "";
  const raw = websiteId ? await kv.get(`website:${user.id}:${websiteId}`) : null;
  if (!raw) return json({ ok: false, error: "Website not found." }, 404);
  let site: WebsiteRecord;
  try { site = JSON.parse(raw) as WebsiteRecord; }
  catch { return json({ ok: false, error: "Website not found." }, 404); }
  if (!site.verifiedAt) {
    return json({ ok: false, error: "Verify ownership of this website first, then repair actions unlock." }, 403);
  }

  // Secret reveal/rotation is sensitive: brake repeated calls per user.
  if (body.action === "connection" || body.action.startsWith("rotate")) {
    if (!(await rateLimit(kv, "my-repairs-secret", user.id, 30))) {
      return json({ ok: false, error: "Too many connection requests. Please wait 15 minutes." }, 429);
    }
  }

  // The WordPress plugin connects as the site origin (home_url), regardless
  // of any path the customer typed when adding the website.
  let siteUrl: string;
  try { siteUrl = normalizeSiteUrl(new URL(site.url).origin); }
  catch { return json({ ok: false, error: "Website URL is invalid." }, 400); }

  // Never trust a client-supplied site_url: the verified record decides.
  return executeRepairAction(env, siteUrl, { ...body, site_url: siteUrl });
};
