type QueueValue = {
  get(key: string, type?: "text"): Promise<string | null>;
  list(options?: { prefix?: string; limit?: number }): Promise<{ keys: { name: string }[]; list_complete: boolean }>;
};
type Env = {
  INTEGRATION_ADMIN_KEY?: string;
  WP_SITE_URL?: string;
  WP_REPAIR_QUEUE?: QueueValue;
};
type Context = { request: Request; env: Env };

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export const onRequestGet = async ({ request, env }: Context) => {
  const expected = env.INTEGRATION_ADMIN_KEY?.trim() || "";
  const supplied = request.headers.get("X-Zaintok-Admin-Key") || "";
  if (expected.length < 24 || supplied.length !== expected.length) {
    return json({ error: "Private dashboard access is not configured or the admin key is invalid." }, 401);
  }
  let mismatch = 0;
  for (let i = 0; i < expected.length; i++) mismatch |= expected.charCodeAt(i) ^ supplied.charCodeAt(i);
  if (mismatch !== 0) return json({ error: "Private dashboard access denied." }, 401);

  const siteValue = env.WP_SITE_URL || "";
  let site: string;
  try {
    const parsed = new URL(siteValue);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port || parsed.pathname !== "/" || parsed.search || parsed.hash) {
      return json({ error: "WP_SITE_URL must be an HTTPS origin without a path or custom port." }, 503);
    }
    site = parsed.origin.toLowerCase();
  } catch {
    return json({ error: "WP_SITE_URL is not configured as a valid HTTPS origin." }, 503);
  }
  if (!env.WP_REPAIR_QUEUE) return json({ error: "WP_REPAIR_QUEUE KV binding is missing." }, 503);

  const raw = await env.WP_REPAIR_QUEUE.get("site:" + encodeURIComponent(site) + ":status");
  let heartbeat: any = null;
  if (raw) {
    try { heartbeat = JSON.parse(raw); } catch { heartbeat = null; }
  }
  const prefix = "site:" + encodeURIComponent(site) + ":job:";
  const listed = await env.WP_REPAIR_QUEUE.list({ prefix, limit: 100 });
  const counts = { queued: 0, claimed: 0, completed: 0, failed: 0 };
  for (const key of listed.keys) {
    const value = await env.WP_REPAIR_QUEUE.get(key.name);
    if (!value) continue;
    try {
      const job: any = JSON.parse(value);
      if (job.expires_at && job.expires_at < Date.now()) continue;
      if (job.status in counts) counts[job.status as keyof typeof counts]++;
    } catch { /* Ignore malformed queue records. */ }
  }
  const received = heartbeat?.received_at ? Date.parse(heartbeat.received_at) : NaN;
  const online = Number.isFinite(received) && Date.now() - received <= 15 * 60 * 1000;
  return json({
    ok: true,
    site,
    connection: online ? "online" : heartbeat ? "stale" : "waiting",
    heartbeat: heartbeat ? {
      plugin: heartbeat.plugin || "",
      version: heartbeat.version || "",
      wordpress: heartbeat.wordpress || "",
      php: heartbeat.php || "",
      seo_plugin: heartbeat.seo_plugin || "",
      queue_worker: heartbeat.queue_worker || "",
      sent_at: heartbeat.sent_at || "",
      received_at: heartbeat.received_at || ""
    } : null,
    counts,
    list_complete: listed.list_complete
  });
};
