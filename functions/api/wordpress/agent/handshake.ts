import { json, normalizeSiteUrl, verifyAgentRequest, type RepairEnv } from "../../../_lib/repair-queue";

export const onRequestPost = async ({ request, env }: { request: Request; env: RepairEnv }) => {
  let body: { site_url?: string };
  try { body = await request.json() as { site_url?: string }; }
  catch { return json({ ok: false, error: "Invalid request body." }, 400); }

  let siteUrl: string;
  try { siteUrl = normalizeSiteUrl(body.site_url); }
  catch (error) { return json({ ok: false, error: error instanceof Error ? error.message : "Invalid site_url." }, 400); }

  const authError = await verifyAgentRequest(request, env, siteUrl);
  if (authError) return json({ ok: false, error: authError }, 401);

  return json({ ok: true, site_url: siteUrl, message: "Zaintok authenticated this WordPress site. No content was changed." });
};
