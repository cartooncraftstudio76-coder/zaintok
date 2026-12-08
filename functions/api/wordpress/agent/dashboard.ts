type QueueValue = {
  get(key: string, type?: "text"): Promise<string | null>;
  list(options?: { prefix?: string; limit?: number }): Promise<{ keys: { name: string }[]; list_complete: boolean }>;
};
type Env = {
  INTEGRATION_ADMIN_KEY?: string;
  WP_SITE_URL?: string;
  WP_REPAIR_QUEUE?: QueueValue;
  REPAIR_SIGNING_SECRET?: string;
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
  const jobId = new URL(request.url).searchParams.get("job_id") || "";
  if (jobId) {
    if (!/^[a-f0-9-]{20,80}$/i.test(jobId)) return json({ error: "Invalid job ID." }, 400);
    const rawJob = await env.WP_REPAIR_QUEUE.get("site:" + encodeURIComponent(site) + ":job:" + jobId);
    if (!rawJob) return json({ error: "Repair job not found or expired." }, 404);
    let job: any;
    try { job = JSON.parse(rawJob); } catch { return json({ error: "Stored repair job is invalid." }, 500); }
    const result = job.result || null;
    let approval_token: string | null = null;
    if (job.status === "completed" && result?.ok && job.action === "preview") {
      const validPreview = result.preview === true &&
        Number.isInteger(result.post_id) && result.post_id > 0 &&
        typeof result.seo_plugin === "string" && result.seo_plugin.length > 0 &&
        result.current && typeof result.current === "object" &&
        typeof result.current.title === "string" && typeof result.current.description === "string" &&
        result.proposed && typeof result.proposed === "object" &&
        typeof result.proposed.title === "string" && typeof result.proposed.description === "string";
      if (!validPreview) {
        return json({
          ok: false,
          error: "WordPress agent completed the job but did not return the required preview data (preview flag, page ID, SEO plugin, current values and proposed values). No approval token was issued. Check the deployed Zaintok Functions and installed bridge version.",
          job_id: job.id,
          status: job.status,
          action: job.action,
          result,
          approval_token: null
        }, 502);
      }
    }
    if (job.status === "completed" && result?.ok && job.action === "rollback-preview") {
      const validRollbackPreview = result.rollback_preview === true &&
        typeof result.backup_id === "string" && result.backup_id.length > 0 &&
        Number.isInteger(result.post_id) && result.post_id > 0 &&
        result.current && typeof result.current === "object" &&
        result.proposed && typeof result.proposed === "object";
      if (!validRollbackPreview) {
        return json({
          ok: false,
          error: "WordPress agent completed the rollback preview but returned incomplete backup or metadata details. No approval token was issued.",
          job_id: job.id,
          status: job.status,
          action: job.action,
          result,
          approval_token: null
        }, 502);
      }
    }
    if (job.status === "completed" && result?.ok && (job.action === "preview" || job.action === "rollback-preview")) {
      if (!env.REPAIR_SIGNING_SECRET || env.REPAIR_SIGNING_SECRET.length < 32) return json({ error: "Repair signing secret is not configured." }, 503);
      const scope = job.action === "rollback-preview"
        ? { platform: "wordpress", target: job.target, action: "rollback", backupId: job.backup_id }
        : { platform: "wordpress", target: job.target, title: job.title, description: job.description, action: "apply" };
      const payload = { ...scope, exp: Date.now() + 5 * 60 * 1000 };
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      let binary = ""; for (const byte of bytes) binary += String.fromCharCode(byte);
      const body = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.REPAIR_SIGNING_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
      let sigBinary = ""; for (const byte of sig) sigBinary += String.fromCharCode(byte);
      approval_token = body + "." + btoa(sigBinary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
    }
    return json({ ok: true, job_id: job.id, status: job.status, action: job.action, result, approval_token, approval_expires_in_seconds: approval_token ? 300 : 0 });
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
