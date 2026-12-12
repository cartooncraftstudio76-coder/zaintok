import { executeRepairAction, type RepairBody } from "../_lib/repair-actions";
import { json, normalizeSiteUrl, verifyAdmin, type RepairEnv } from "../_lib/repair-queue";

// Admin-key repair endpoint (Muhammed/operator workspace). Customers use
// /api/my-repairs with their session + verified website instead; both share
// the same action implementation in functions/_lib/repair-actions.ts.
export const onRequestPost = async ({ request, env }: { request: Request; env: RepairEnv }) => {
  const adminError = verifyAdmin(request, env);
  if (adminError) return json({ ok: false, error: adminError }, adminError.startsWith("Cross-origin") ? 403 : 401);

  let body: RepairBody;
  try { body = await request.json() as RepairBody; }
  catch { return json({ ok: false, error: "Invalid request body." }, 400); }

  let siteUrl: string;
  try { siteUrl = normalizeSiteUrl(body.site_url || env.WP_SITE_URL || ""); }
  catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Invalid site_url." }, 400);
  }
  return executeRepairAction(env, siteUrl, body);
};
