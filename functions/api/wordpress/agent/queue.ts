type QueueValue = { get(key: string, type?: "text"): Promise<string | null>; put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>; list(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }> };
type Env = { WP_REPAIR_QUEUE?: QueueValue; WP_AGENT_SECRET?: string; WP_SITE_URL?: string };
type Context = { request: Request; env: Env };

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
function equal(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function hmac(secret: string, message: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}
async function authenticate(request: Request, secret: string, site: string, action: string, jobId: string) {
  const timestamp = request.headers.get("X-Zaintok-Timestamp") || "";
  const signature = request.headers.get("X-Zaintok-Signature") || "";
  const keyId = request.headers.get("X-Zaintok-Key-Id") || "";
  if (!/^\d{10,13}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const ms = timestamp.length === 10 ? Number(timestamp) * 1000 : Number(timestamp);
  if (Math.abs(Date.now() - ms) > 5 * 60 * 1000) return false;
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  const expectedId = Array.from(digest, b => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
  if (!equal(keyId, expectedId)) return false;
  const expected = await hmac(secret, [timestamp, site.toLowerCase(), action, jobId].join("\\n"));
  return equal(signature.toLowerCase(), expected);
}
function validSite(value: unknown) {
  if (typeof value !== "string") return "";
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || u.port || u.pathname !== "/" || u.search || u.hash) return "";
    return u.origin.toLowerCase();
  } catch { return ""; }
}

export const onRequestPost = async ({ request, env }: Context) => {
  if (!env.WP_REPAIR_QUEUE || !env.WP_AGENT_SECRET || env.WP_AGENT_SECRET.length < 32) {
    return json({ error: "WordPress repair queue is not configured. Check WP_REPAIR_QUEUE binding and WP_AGENT_SECRET." }, 503);
  }
  if (request.headers.get("Origin")) return json({ error: "Browser-origin requests are not accepted." }, 403);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
  const site = validSite(body?.site_url);
  const configuredSite = validSite(env.WP_SITE_URL);
  if (!configuredSite || site !== configuredSite) return json({ error: "The polling site does not match the configured WP_SITE_URL." }, 403);
  const action = body?.action === "ack" ? "ack" : body?.action === "poll" ? "poll" : body?.action === "status" ? "status" : body?.action === "heartbeat" ? "heartbeat" : "";
  const jobId = typeof body?.job_id === "string" ? body.job_id : "";
  if (!site || !action || (action === "ack" && !/^[a-f0-9-]{20,80}$/i.test(jobId))) return json({ error: "Invalid site, action, or job ID." }, 400);
  if (!(await authenticate(request, env.WP_AGENT_SECRET, site, action, jobId))) return json({ error: "Agent signature rejected or expired." }, 401);

  const prefix = "site:" + encodeURIComponent(site) + ":job:";
  if (action === "heartbeat") {
    const incoming = body?.result && typeof body.result === "object" ? body.result : {};
    const safeStatus = {
      plugin: typeof incoming.plugin === "string" ? incoming.plugin.slice(0, 100) : "",
      version: typeof incoming.version === "string" ? incoming.version.slice(0, 30) : "",
      wordpress: typeof incoming.wordpress === "string" ? incoming.wordpress.slice(0, 30) : "",
      php: typeof incoming.php === "string" ? incoming.php.slice(0, 30) : "",
      seo_plugin: typeof incoming.seo_plugin === "string" ? incoming.seo_plugin.slice(0, 50) : "",
      queue_worker: typeof incoming.queue_worker === "string" ? incoming.queue_worker.slice(0, 30) : "",
      sent_at: typeof incoming.sent_at === "string" ? incoming.sent_at.slice(0, 40) : new Date().toISOString(),
      received_at: new Date().toISOString()
    };
    await env.WP_REPAIR_QUEUE.put("site:" + encodeURIComponent(site) + ":status", JSON.stringify(safeStatus), { expirationTtl: 60 * 60 * 24 * 14 });
    return json({ ok: true, status: "received", site, received_at: safeStatus.received_at });
  }
  if (action === "status") {
    const listed = await env.WP_REPAIR_QUEUE.list({ prefix, limit: 100 });
    let queued = 0, claimed = 0, completed = 0, failed = 0;
    for (const item of listed.keys) {
      const raw = await env.WP_REPAIR_QUEUE.get(item.name);
      if (!raw) continue;
      try {
        const job: any = JSON.parse(raw);
        if (job.expires_at && job.expires_at < Date.now()) continue;
        if (job.status === "queued") queued++;
        else if (job.status === "claimed") claimed++;
        else if (job.status === "completed") completed++;
        else if (job.status === "failed") failed++;
      } catch { /* Ignore malformed queue records in diagnostics. */ }
    }
    return json({ ok: true, queue: "available", site, counts: { queued, claimed, completed, failed }, list_complete: listed.list_complete });
  }

  if (action === "poll") {
    const listed = await env.WP_REPAIR_QUEUE.list({ prefix, limit: 20 });
    for (const item of listed.keys) {
      const raw = await env.WP_REPAIR_QUEUE.get(item.name);
      if (!raw) continue;
      let job: any;
      try { job = JSON.parse(raw); } catch { continue; }
      if (job.expires_at < Date.now()) continue;
      if (job.status === "claimed" && Date.now() - (job.claimed_at || 0) > 10 * 60 * 1000) job.status = "queued";
      if (job.status !== "queued") continue;
      job.status = "claimed";
      job.claimed_at = Date.now();
      await env.WP_REPAIR_QUEUE.put(item.name, JSON.stringify(job), { expirationTtl: 86400 });
      return json({ ok: true, job: { id: job.id, action: job.action, target: job.target, title: job.title, description: job.description, backup_id: job.backup_id } });
    }
    return json({ ok: true, job: null });
  }

  const key = prefix + jobId;
  const raw = await env.WP_REPAIR_QUEUE.get(key);
  if (!raw) return json({ error: "Repair job not found or expired." }, 404);
  let job: any;
  try { job = JSON.parse(raw); } catch { return json({ error: "Stored repair job is invalid." }, 500); }
  if (job.status !== "claimed") return json({ error: "Repair job is not awaiting acknowledgement." }, 409);
  const result = body?.result && typeof body.result === "object" ? body.result : {};
  job.status = result.ok === true ? "completed" : "failed";
  job.result = {
    result_schema: "wordpress-agent-v2",
    ok: result.ok === true,
    message: typeof result.message === "string" ? result.message.slice(0, 500) : "",
    backup_id: typeof result.backup_id === "string" ? result.backup_id.slice(0, 80) : "",
    preview: result.preview === true,
    rollback_preview: result.rollback_preview === true,
    applied: result.applied === true,
    rolled_back: result.rolled_back === true,
    verified: result.verified === true,
    post_id: Number.isInteger(result.post_id) ? result.post_id : null,
    seo_plugin: typeof result.seo_plugin === "string" ? result.seo_plugin.slice(0, 40) : "",
    current: result.current && typeof result.current === "object" ? {
      title: typeof result.current.title === "string" ? result.current.title.slice(0, 300) : "",
      description: typeof result.current.description === "string" ? result.current.description.slice(0, 500) : ""
    } : null,
    proposed: result.proposed && typeof result.proposed === "object" ? {
      title: typeof result.proposed.title === "string" ? result.proposed.title.slice(0, 300) : "",
      description: typeof result.proposed.description === "string" ? result.proposed.description.slice(0, 500) : ""
    } : null
  };
  job.completed_at = Date.now();
  await env.WP_REPAIR_QUEUE.put(key, JSON.stringify(job), { expirationTtl: 30 * 86400 });
  return json({
    ok: true,
    status: job.status,
    result_schema: "wordpress-agent-v2",
    received_fields: Object.keys(result).sort()
  });
};
