import { describe, expect, it } from "vitest";
import { onRequestPost as handshake } from "../functions/api/wordpress/agent/handshake";
import { onRequestPost as queue } from "../functions/api/wordpress/agent/queue";
import { onRequestPost as repairs } from "../functions/api/repairs";

const SECRET = "test-agent-secret-with-at-least-32-characters";
const ADMIN = "test-admin-key";
const SITE = "https://example.com";

class MemoryKV {
  values = new Map<string, string>();
  async get(key: string) { return this.values.get(key) ?? null; }
  async put(key: string, value: string) { this.values.set(key, value); }
  async list({ prefix }: { prefix: string }) {
    return { keys: [...this.values.keys()].filter((key) => key.startsWith(prefix)).map((name) => ({ name })) };
  }
}

function env() {
  return {
    WP_REPAIR_QUEUE: new MemoryKV(),
    WP_AGENT_SECRET: SECRET,
    WP_SITE_URL: SITE,
    INTEGRATION_ADMIN_KEY: ADMIN,
  } as any;
}

async function signedHeaders(action = "", jobId = "", secret = SECRET, site = SITE) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signed = action ? `${timestamp}\n${site}\n${action}\n${jobId}` : `${timestamp}\n${site}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signed));
  const secretDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return {
    "content-type": "application/json",
    "X-Zaintok-Timestamp": timestamp,
    "X-Zaintok-Signature": hex(signature),
    "X-Zaintok-Key-Id": hex(secretDigest).slice(0, 24),
  };
}

async function post(handler: any, path: string, body: any, headers: Record<string, string>, environment: any, origin = "https://zaintok.test") {
  const response = await handler({
    request: new Request(`${origin}${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
    env: environment,
  });
  return { status: response.status, data: await response.json() as any };
}

describe("WordPress repair queue", () => {
  it("runs preview, approval token, apply queue and ack end to end", async () => {
    const environment = env();

    const hello = await post(handshake, "/api/wordpress/agent/handshake", { site_url: SITE }, await signedHeaders(), environment);
    expect(hello.data.ok).toBe(true);

    const adminHeaders = { "content-type": "application/json", "X-Zaintok-Admin-Key": ADMIN };
    const preview = await post(repairs, "/api/repairs", {
      action: "create-preview",
      site_url: SITE,
      target: `${SITE}/`,
      title: "Writebench – Free Online Writing & Text Tools",
      description: "Free online writing and text tools to help you write, edit, count, convert and improve text quickly in your browser.",
    }, adminHeaders, environment);
    expect(preview.data.job.status).toBe("queued");

    const poll = await post(queue, "/api/wordpress/agent/queue", { site_url: SITE, action: "poll", job_id: "" }, await signedHeaders("poll"), environment);
    expect(poll.data.job.id).toBe(preview.data.job.id);
    expect(poll.data.job.action).toBe("preview");

    const ack = await post(queue, "/api/wordpress/agent/queue", {
      site_url: SITE,
      action: "ack",
      job_id: preview.data.job.id,
      result: {
        ok: true,
        preview: true,
        message: "Read-only preview completed. No WordPress metadata was changed.",
        current: { title: "Old title", description: "Old description" },
        proposed: { title: preview.data.job.title, description: preview.data.job.description },
      },
    }, await signedHeaders("ack", preview.data.job.id), environment);
    expect(ack.data.preview).toBe(true);

    const checked = await post(repairs, "/api/repairs", { action: "job", site_url: SITE, job_id: preview.data.job.id }, adminHeaders, environment);
    expect(checked.data.job.result.current.title).toBe("Old title");
    expect(checked.data.job.result.proposed.title).toContain("Writebench");

    const token = await post(repairs, "/api/repairs", { action: "approval-token", site_url: SITE, job_id: preview.data.job.id }, adminHeaders, environment);
    expect(token.data.approval_token).toHaveLength(64);

    const wrong = await post(repairs, "/api/repairs", {
      action: "approve", site_url: SITE, job_id: preview.data.job.id, approval_token: "0".repeat(64),
    }, adminHeaders, environment);
    expect(wrong.status).toBe(403);

    const approved = await post(repairs, "/api/repairs", {
      action: "approve", site_url: SITE, job_id: preview.data.job.id, approval_token: token.data.approval_token,
    }, adminHeaders, environment);
    expect(approved.data.job.action).toBe("apply");
    expect(approved.data.job.status).toBe("queued");

    const reused = await post(repairs, "/api/repairs", {
      action: "approve", site_url: SITE, job_id: preview.data.job.id, approval_token: token.data.approval_token,
    }, adminHeaders, environment);
    expect(reused.status).toBe(409);

    const applyPoll = await post(queue, "/api/wordpress/agent/queue", { site_url: SITE, action: "poll", job_id: "" }, await signedHeaders("poll"), environment);
    expect(applyPoll.data.job.action).toBe("apply");

    const applyAck = await post(queue, "/api/wordpress/agent/queue", {
      site_url: SITE,
      action: "ack",
      job_id: approved.data.job.id,
      result: { ok: true, applied: true, verified: true, backup_id: "123e4567-e89b-42d3-a456-426614174000", message: "Approved repair applied and read-back verified." },
    }, await signedHeaders("ack", approved.data.job.id), environment);
    expect(applyAck.data.applied).toBe(true);
    expect(applyAck.data.verified).toBe(true);
  });

  it("registers any website with its own derived site secret", async () => {
    const environment = { ...env(), REPAIR_SIGNING_SECRET: "master-repair-signing-secret-at-least-32-chars" };
    const otherSite = "https://another-customer.example";
    const adminHeaders = { "content-type": "application/json", "X-Zaintok-Admin-Key": ADMIN };
    const registered = await post(repairs, "/api/repairs", { action: "register-site", site_url: otherSite }, adminHeaders, environment, "https://5a0cf2cc.zaintok.pages.dev");
    expect(registered.data.ok).toBe(true);
    expect(registered.data.site_secret).toHaveLength(64);
    expect(registered.data.site_secret).not.toBe(SECRET);
    // Canonical production endpoint, never the preview deployment origin.
    expect(registered.data.handshake_endpoint).toBe("https://zaintok.pages.dev/api/wordpress/agent/handshake");
    expect(registered.data.secret_version).toBe(1);

    const timestamp = String(Math.floor(Date.now() / 1000));
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(registered.data.site_secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${timestamp}\n${otherSite}`));
    const secretDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(registered.data.site_secret));
    const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const hello = await post(handshake, "/api/wordpress/agent/handshake", { site_url: otherSite }, {
      "content-type": "application/json",
      "X-Zaintok-Timestamp": timestamp,
      "X-Zaintok-Signature": hex(signature),
      "X-Zaintok-Key-Id": hex(secretDigest).slice(0, 24),
    }, environment);
    expect(hello.data.ok).toBe(true);
  });

  it("rotates a site secret, invalidating the old secret", async () => {
    const environment = { ...env(), REPAIR_SIGNING_SECRET: "master-repair-signing-secret-at-least-32-chars" };
    const site = "https://rotate-me.example";
    const adminHeaders = { "content-type": "application/json", "X-Zaintok-Admin-Key": ADMIN };
    const previewOrigin = "https://5a0cf2cc.zaintok.pages.dev";

    // Rotating an unregistered website is a clear error.
    const unregistered = await post(repairs, "/api/repairs", { action: "rotate-site-secret", site_url: site }, adminHeaders, environment, previewOrigin);
    expect(unregistered.status).toBe(404);
    expect(unregistered.data.error).toContain("not registered");

    const registered = await post(repairs, "/api/repairs", { action: "register-site", site_url: site }, adminHeaders, environment, previewOrigin);
    const oldSecret = registered.data.site_secret;
    expect(registered.data.secret_version).toBe(1);

    // Simulate a site registered before rotation existed (no secretVersion):
    // its current version-1 secret must keep working.
    const kv = environment.WP_REPAIR_QUEUE as MemoryKV;
    for (const [key, value] of kv.values) {
      if (key.startsWith("registered-site:")) {
        const record = JSON.parse(value);
        delete record.secretVersion;
        kv.values.set(key, JSON.stringify(record));
      }
    }
    const before = await post(handshake, "/api/wordpress/agent/handshake", { site_url: site }, await signedHeaders("", "", oldSecret, site), environment);
    expect(before.data.ok).toBe(true);

    const rotated = await post(repairs, "/api/repairs", { action: "rotate-site-secret", site_url: site }, adminHeaders, environment, previewOrigin);
    expect(rotated.data.ok).toBe(true);
    expect(rotated.data.secret_version).toBe(2);
    expect(rotated.data.site_secret).toHaveLength(64);
    expect(rotated.data.site_secret).not.toBe(oldSecret);
    expect(rotated.data.handshake_endpoint).toBe("https://zaintok.pages.dev/api/wordpress/agent/handshake");

    // Old secret fails, new secret succeeds.
    const oldHello = await post(handshake, "/api/wordpress/agent/handshake", { site_url: site }, await signedHeaders("", "", oldSecret, site), environment);
    expect(oldHello.status).toBe(401);
    const newHello = await post(handshake, "/api/wordpress/agent/handshake", { site_url: site }, await signedHeaders("", "", rotated.data.site_secret, site), environment);
    expect(newHello.data.ok).toBe(true);

    // Re-registering must not resurrect the rotated-out secret.
    const reregistered = await post(repairs, "/api/repairs", { action: "register-site", site_url: site }, adminHeaders, environment, previewOrigin);
    expect(reregistered.data.secret_version).toBe(2);
    expect(reregistered.data.site_secret).toBe(rotated.data.site_secret);

    // PUBLIC_APP_URL overrides the canonical endpoint when valid.
    const customEnv = { ...environment, PUBLIC_APP_URL: "https://app.zaintok.example/" };
    const custom = await post(repairs, "/api/repairs", { action: "register-site", site_url: "https://custom.example" }, adminHeaders, customEnv, previewOrigin);
    expect(custom.data.handshake_endpoint).toBe("https://app.zaintok.example/api/wordpress/agent/handshake");
  });

  it("returns site-only history and runs rollback preview approval end to end", async () => {
    const environment = env();
    const adminHeaders = { "content-type": "application/json", "X-Zaintok-Admin-Key": ADMIN };
    const backupId = "123e4567-e89b-42d3-a456-426614174000";

    // Unauthorized history is rejected.
    const unauthorized = await post(repairs, "/api/repairs", { action: "history", site_url: SITE }, { "content-type": "application/json" }, environment);
    expect(unauthorized.status).toBe(401);

    // A job for another website must never appear in this site's history.
    await post(repairs, "/api/repairs", {
      action: "create-preview", site_url: "https://other.example", target: "https://other.example/",
      title: "Other website title", description: "Other website description that is long enough for validation.",
    }, adminHeaders, environment);

    const preview = await post(repairs, "/api/repairs", {
      action: "create-preview", site_url: SITE, target: `${SITE}/`,
      title: "New homepage title", description: "New homepage description that is long enough for validation.",
    }, adminHeaders, environment);
    await post(queue, "/api/wordpress/agent/queue", { site_url: SITE, action: "poll", job_id: "" }, await signedHeaders("poll"), environment);
    await post(queue, "/api/wordpress/agent/queue", {
      site_url: SITE, action: "ack", job_id: preview.data.job.id,
      result: { ok: true, preview: true, message: "Preview done.", current: { title: "Old title", description: "Old description" }, proposed: { title: "New homepage title", description: "New homepage description that is long enough for validation." } },
    }, await signedHeaders("ack", preview.data.job.id), environment);
    const token = await post(repairs, "/api/repairs", { action: "approval-token", site_url: SITE, job_id: preview.data.job.id }, adminHeaders, environment);
    const approved = await post(repairs, "/api/repairs", { action: "approve", site_url: SITE, job_id: preview.data.job.id, approval_token: token.data.approval_token }, adminHeaders, environment);
    await post(queue, "/api/wordpress/agent/queue", { site_url: SITE, action: "poll", job_id: "" }, await signedHeaders("poll"), environment);
    await post(queue, "/api/wordpress/agent/queue", {
      site_url: SITE, action: "ack", job_id: approved.data.job.id,
      result: { ok: true, applied: true, verified: true, backup_id: backupId, message: "Approved repair applied and read-back verified." },
    }, await signedHeaders("ack", approved.data.job.id), environment);

    const history = await post(repairs, "/api/repairs", { action: "history", site_url: SITE }, adminHeaders, environment);
    expect(history.data.ok).toBe(true);
    expect(history.data.jobs).toHaveLength(2);
    expect(history.data.jobs[0].action).toBe("apply"); // newest first
    expect(history.data.jobs[0].backup_id).toBe(backupId);
    expect(history.data.jobs[0].verified).toBe(true);
    expect(history.data.jobs[0].before.title).toBe("Old title"); // linked preview
    expect(history.data.jobs[0].after.title).toBe("New homepage title");
    expect(history.data.jobs[0].already_rolled_back).toBe(false);
    const serialized = JSON.stringify(history.data);
    expect(serialized).not.toContain("approvalTokenHash");
    expect(serialized).not.toContain("Other website");

    // Rollback preview is read-only until approved with its own token.
    const rollbackPreview = await post(repairs, "/api/repairs", {
      action: "create-rollback-preview", site_url: SITE, target: `${SITE}/`, backup_id: backupId,
    }, adminHeaders, environment);
    expect(rollbackPreview.data.job.action).toBe("rollback-preview");
    const rbPoll = await post(queue, "/api/wordpress/agent/queue", { site_url: SITE, action: "poll", job_id: "" }, await signedHeaders("poll"), environment);
    expect(rbPoll.data.job.action).toBe("rollback-preview");
    expect(rbPoll.data.job.backup_id).toBe(backupId);
    await post(queue, "/api/wordpress/agent/queue", {
      site_url: SITE, action: "ack", job_id: rollbackPreview.data.job.id,
      result: { ok: true, rollback_preview: true, backup_id: backupId, message: "Rollback preview ready.", current: { title: "New homepage title", description: "New homepage description that is long enough for validation." }, proposed: { title: "Old title", description: "Old description" } },
    }, await signedHeaders("ack", rollbackPreview.data.job.id), environment);
    const rbToken = await post(repairs, "/api/repairs", { action: "approval-token", site_url: SITE, job_id: rollbackPreview.data.job.id }, adminHeaders, environment);
    expect(rbToken.data.approval_token).toHaveLength(64);
    const rbApproved = await post(repairs, "/api/repairs", { action: "approve", site_url: SITE, job_id: rollbackPreview.data.job.id, approval_token: rbToken.data.approval_token }, adminHeaders, environment);
    expect(rbApproved.data.job.action).toBe("rollback");
    await post(queue, "/api/wordpress/agent/queue", { site_url: SITE, action: "poll", job_id: "" }, await signedHeaders("poll"), environment);
    const rbAck = await post(queue, "/api/wordpress/agent/queue", {
      site_url: SITE, action: "ack", job_id: rbApproved.data.job.id,
      result: { ok: true, rolled_back: true, verified: true, backup_id: backupId, message: "Rollback completed and read-back verified." },
    }, await signedHeaders("ack", rbApproved.data.job.id), environment);
    expect(rbAck.data.rolled_back).toBe(true);

    const after = await post(repairs, "/api/repairs", { action: "history", site_url: SITE, limit: 50 }, adminHeaders, environment);
    expect(after.data.jobs[0].action).toBe("rollback");
    expect(after.data.jobs[0].before.title).toBe("New homepage title");
    expect(after.data.jobs[0].after.title).toBe("Old title");
    const applyEntry = after.data.jobs.find((job: any) => job.action === "apply");
    expect(applyEntry.already_rolled_back).toBe(true);
  });

  it("rejects an unsigned queue request", async () => {
    const result = await post(queue, "/api/wordpress/agent/queue", { site_url: SITE, action: "status", job_id: "" }, { "content-type": "application/json" }, env());
    expect(result.status).toBe(401);
  });
});
