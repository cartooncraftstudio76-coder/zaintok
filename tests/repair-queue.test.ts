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

async function signedHeaders(action = "", jobId = "") {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signed = action ? `${timestamp}\n${SITE}\n${action}\n${jobId}` : `${timestamp}\n${SITE}`;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(signed));
  const secretDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SECRET));
  const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return {
    "content-type": "application/json",
    "X-Zaintok-Timestamp": timestamp,
    "X-Zaintok-Signature": hex(signature),
    "X-Zaintok-Key-Id": hex(secretDigest).slice(0, 24),
  };
}

async function post(handler: any, path: string, body: any, headers: Record<string, string>, environment: any) {
  const response = await handler({
    request: new Request(`https://zaintok.test${path}`, { method: "POST", headers, body: JSON.stringify(body) }),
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
    const registered = await post(repairs, "/api/repairs", { action: "register-site", site_url: otherSite }, adminHeaders, environment);
    expect(registered.data.ok).toBe(true);
    expect(registered.data.site_secret).toHaveLength(64);
    expect(registered.data.site_secret).not.toBe(SECRET);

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

  it("rejects an unsigned queue request", async () => {
    const result = await post(queue, "/api/wordpress/agent/queue", { site_url: SITE, action: "status", job_id: "" }, { "content-type": "application/json" }, env());
    expect(result.status).toBe(401);
  });
});
