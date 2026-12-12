import { getSessionUser, json, listCrawlHistory, requireKv, type SaasEnv } from "../_lib/auth";

// Reports lite: the signed-in user's own crawl history (latest 20).
export const onRequestGet = async ({ request, env }: { request: Request; env: SaasEnv }) => {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false, error: "Please sign in first." }, 401);
  try {
    const reports = await listCrawlHistory(requireKv(env), user.id);
    return json({ ok: true, reports });
  } catch {
    return json({ ok: false, error: "Reports are unavailable." }, 503);
  }
};
