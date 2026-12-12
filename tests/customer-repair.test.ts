import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestPost as authPost } from "../functions/api/auth";
import { onRequestPost as websitesPost } from "../functions/api/websites";
import { onRequestPost as myRepairsPost } from "../functions/api/my-repairs";
import { onRequestGet as reportsGet } from "../functions/api/reports";
import { onRequestPost as crawlPost } from "../functions/api/crawl";
import { normalizeSiteUrl, siteKey } from "../functions/_lib/repair-queue";

class MemoryKV {
  values = new Map<string, string>();
  async get(key: string) { return this.values.get(key) ?? null; }
  async put(key: string, value: string) { this.values.set(key, value); }
  async delete(key: string) { this.values.delete(key); }
  async list({ prefix }: { prefix: string }) {
    return { keys: [...this.values.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) };
  }
}
const env = () => ({
  WP_REPAIR_QUEUE: new MemoryKV(),
  REPAIR_SIGNING_SECRET: "test-master-secret-at-least-32-characters-long",
}) as any;
const req = (path: string, body?: unknown, cookie?: string) => new Request(`https://zaintok.pages.dev${path}`, {
  method: body === undefined ? "GET" : "POST",
  headers: { "content-type": "application/json", Origin: "https://zaintok.pages.dev", ...(cookie ? { Cookie: cookie } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});
async function signup(e: any, email: string) {
  const res = await authPost({ request: req("/api/auth", { action: "signup", name: "Owner", email, password: "correct horse battery" }), env: e });
  return (res.headers.get("Set-Cookie") || "").split(";")[0];
}
async function addSite(e: any, cookie: string, url: string) {
  const res = await websitesPost({ request: req("/api/websites", { action: "add", url }, cookie), env: e });
  return (await res.json()).website;
}
async function verifyViaHeartbeat(e: any, cookie: string, site: any) {
  const origin = new URL(site.url).origin;
  const key = `site:${await siteKey(normalizeSiteUrl(origin))}`;
  await e.WP_REPAIR_QUEUE.put(key, JSON.stringify({
    siteUrl: origin, pluginStatus: { verification_token: site.verificationToken },
  }));
  const res = await websitesPost({ request: req("/api/websites", { action: "verify", id: site.id }, cookie), env: e });
  expect(res.status).toBe(200);
}
const repair = (e: any, cookie: string | undefined, body: any) =>
  myRepairsPost({ request: req("/api/my-repairs", body, cookie), env: e });

afterEach(() => vi.unstubAllGlobals());

describe("customer repair API (Phase 2)", () => {
  it("verified owner: connection, preview, approval, apply queue, history — no admin key", async () => {
    const e = env();
    const cookie = await signup(e, "owner@example.com");
    const site = await addSite(e, cookie, "https://shop.example.com");
    await verifyViaHeartbeat(e, cookie, site);

    const conn = await repair(e, cookie, { action: "connection", website_id: site.id });
    expect(conn.status).toBe(200);
    const connData = await conn.json();
    expect(connData.handshake_endpoint).toBe("https://zaintok.pages.dev/api/wordpress/agent/handshake");
    expect(connData.site_secret).toHaveLength(64);
    expect(connData.secret_version).toBe(1);

    // Target must be on the verified site host.
    const badTarget = await repair(e, cookie, {
      action: "create-preview", website_id: site.id, target: "https://evil.example.com/",
      title: "A perfectly good title", description: "A perfectly good description that is long enough to pass validation checks.",
    });
    expect(badTarget.status).toBe(400);

    const preview = await repair(e, cookie, {
      action: "create-preview", website_id: site.id, target: "https://shop.example.com/",
      title: "Shop — Quality Goods Online", description: "Shop quality goods online with fast delivery and honest prices for every customer.",
    });
    expect(preview.status).toBe(200);
    const job = (await preview.json()).job;
    expect(job.status).toBe("queued");

    // Approval token is refused before a successful preview.
    const early = await repair(e, cookie, { action: "approval-token", website_id: site.id, job_id: job.id });
    expect(early.status).toBe(409);

    // Simulate the WordPress plugin completing the read-only preview.
    const jobKey = [...e.WP_REPAIR_QUEUE.values.keys()].find((k: string) => k.startsWith("job:"));
    const stored = JSON.parse(e.WP_REPAIR_QUEUE.values.get(jobKey));
    stored.status = "completed";
    stored.result = {
      ok: true, preview: true, message: "Read-only preview completed.",
      current: { title: "Old Title", description: "Old description" },
      proposed: { title: job.title, description: job.description },
    };
    e.WP_REPAIR_QUEUE.values.set(jobKey, JSON.stringify(stored));

    const tokenRes = await repair(e, cookie, { action: "approval-token", website_id: site.id, job_id: job.id });
    expect(tokenRes.status).toBe(200);
    const token = (await tokenRes.json()).approval_token;

    const wrong = await repair(e, cookie, { action: "approve", website_id: site.id, job_id: job.id, approval_token: "0".repeat(64) });
    expect(wrong.status).toBe(403);

    const approved = await repair(e, cookie, { action: "approve", website_id: site.id, job_id: job.id, approval_token: token });
    expect(approved.status).toBe(200);
    expect((await approved.json()).job.action).toBe("apply");

    // Token is single-use.
    const reuse = await repair(e, cookie, { action: "approve", website_id: site.id, job_id: job.id, approval_token: token });
    expect(reuse.status).toBe(409);

    const history = await repair(e, cookie, { action: "history", website_id: site.id });
    const entries = (await history.json()).history;
    expect(entries.map((x: any) => x.action).sort()).toEqual(["apply", "preview"]);
    expect(JSON.stringify(entries)).not.toContain("approvalTokenHash");

    // Rotation changes the secret and bumps the version.
    const rotated = await repair(e, cookie, { action: "rotate-secret", website_id: site.id });
    const rotatedData = await rotated.json();
    expect(rotatedData.secret_version).toBe(2);
    expect(rotatedData.site_secret).not.toBe(connData.site_secret);
  });

  it("rejects anonymous, unverified own site, and cross-user access without leaking", async () => {
    const e = env();
    const owner = await signup(e, "a@example.com");
    const site = await addSite(e, owner, "https://a.example.com");

    const anon = await repair(e, undefined, { action: "connection", website_id: site.id });
    expect(anon.status).toBe(401);

    const unverified = await repair(e, owner, { action: "connection", website_id: site.id });
    expect(unverified.status).toBe(403);

    await verifyViaHeartbeat(e, owner, site);
    const other = await signup(e, "b@example.com");
    for (const action of ["connection", "history", "create-preview", "rotate-secret"]) {
      const res = await repair(e, other, { action, website_id: site.id, target: "https://a.example.com/", title: "A perfectly good title", description: "A perfectly good description that is long enough to pass validation checks." });
      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe("Website not found.");
    }
    // Client-supplied site_url cannot redirect actions to another site.
    const spoof = await repair(e, owner, { action: "history", website_id: site.id, site_url: "https://other.example.com" });
    expect((await spoof.json()).site_url).toBe("https://a.example.com");
  });
});

describe("crawl history / reports lite", () => {
  it("saves signed-in crawl summary, isolates per user, anonymous saves nothing", async () => {
    const e = env();
    const cookie = await signup(e, "crawler@example.com");
    vi.stubGlobal("fetch", async (input: any) => {
      const url = String(input?.url || input);
      if (url.endsWith("/robots.txt") || url.endsWith("/sitemap.xml") || url.endsWith("/llms.txt")) {
        return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
      }
      return new Response(
        "<!doctype html><html lang=\"en\"><head><title>Example Site Home</title>" +
        "<meta name=\"description\" content=\"A useful example description that is long enough for audit checks to pass.\">" +
        "<meta name=\"viewport\" content=\"width=device-width\"></head><body><h1>Example</h1><h2>Section</h2></body></html>",
        { status: 200, headers: { "content-type": "text/html" } });
    });

    const crawl = await crawlPost({
      request: req("/api/crawl", { url: "https://example.com/", maxPages: 1 }, cookie), env: e,
    } as any);
    expect(crawl.status).toBe(200);

    const mine = await reportsGet({ request: req("/api/reports", undefined, cookie), env: e });
    const reports = (await mine.json()).reports;
    expect(reports).toHaveLength(1);
    expect(reports[0].url).toBe("https://example.com");
    expect(typeof reports[0].seoScore).toBe("number");

    const other = await signup(e, "other@example.com");
    const theirs = await reportsGet({ request: req("/api/reports", undefined, other), env: e });
    expect((await theirs.json()).reports).toHaveLength(0);

    const anon = await reportsGet({ request: req("/api/reports"), env: e });
    expect(anon.status).toBe(401);
  });
});
