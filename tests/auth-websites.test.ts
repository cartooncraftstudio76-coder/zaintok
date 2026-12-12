import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequestGet as authGet, onRequestPost as authPost } from "../functions/api/auth";
import { onRequestGet as websitesGet, onRequestPost as websitesPost } from "../functions/api/websites";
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
const env = () => ({ WP_REPAIR_QUEUE: new MemoryKV() }) as any;
const req = (path: string, body?: unknown, cookie?: string) => new Request(`https://zaintok.pages.dev${path}`, {
  method: body === undefined ? "GET" : "POST",
  headers: { "content-type": "application/json", Origin: "https://zaintok.pages.dev", ...(cookie ? { Cookie: cookie } : {}) },
  body: body === undefined ? undefined : JSON.stringify(body),
});
async function signup(e: any, email = "owner@example.com") {
  const res = await authPost({ request: req("/api/auth", { action: "signup", name: "Owner", email, password: "correct horse battery" }), env: e });
  const cookie = (res.headers.get("Set-Cookie") || "").split(";")[0];
  return { res, cookie, data: await res.clone().json() };
}

afterEach(() => vi.unstubAllGlobals());

describe("SaaS auth", () => {
  it("signs up, sets a secure session cookie, and returns me", async () => {
    const e = env();
    const { res, cookie, data } = await signup(e);
    expect(res.status).toBe(201);
    expect(data.user.plan).toBe("free");
    expect(data.usage.limits).toEqual({ websites: 1, crawlsPerMonth: 10, maxPagesPerCrawl: 50 });
    const setCookie = res.headers.get("Set-Cookie") || "";
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
    // Plaintext password is never stored.
    const stored = [...e.WP_REPAIR_QUEUE.values.values()].join(" ");
    expect(stored).not.toContain("correct horse battery");
    const me = await authGet({ request: req("/api/auth", undefined, cookie), env: e });
    expect(me.status).toBe(200);
    expect((await me.json()).user.email).toBe("owner@example.com");
  });

  it("rejects duplicate email, short password, wrong password; logout ends session", async () => {
    const e = env();
    const { cookie } = await signup(e);
    const dup = await authPost({ request: req("/api/auth", { action: "signup", name: "Other", email: "OWNER@example.com", password: "another long password" }), env: e });
    expect(dup.status).toBe(409);
    const short = await authPost({ request: req("/api/auth", { action: "signup", name: "X", email: "x@example.com", password: "short" }), env: e });
    expect(short.status).toBe(400);
    const wrong = await authPost({ request: req("/api/auth", { action: "login", email: "owner@example.com", password: "wrong wrong wrong" }), env: e });
    expect(wrong.status).toBe(401);
    expect((await wrong.json()).error).toBe("Email or password is incorrect.");
    const login = await authPost({ request: req("/api/auth", { action: "login", email: "owner@example.com", password: "correct horse battery" }), env: e });
    expect(login.status).toBe(200);
    const out = await authPost({ request: req("/api/auth", { action: "logout" }, cookie), env: e });
    expect(out.status).toBe(200);
    const me = await authGet({ request: req("/api/auth", undefined, cookie), env: e });
    expect(me.status).toBe(401);
  });

  it("rejects cross-origin auth posts", async () => {
    const e = env();
    const request = new Request("https://zaintok.pages.dev/api/auth", {
      method: "POST", headers: { "content-type": "application/json", Origin: "https://evil.example" },
      body: JSON.stringify({ action: "login", email: "a@example.com", password: "whatever12345" }),
    });
    expect((await authPost({ request, env: e })).status).toBe(403);
  });
});

describe("SaaS websites", () => {
  it("adds one website on free plan, enforces limit and duplicates", async () => {
    const e = env();
    const { cookie } = await signup(e);
    const add = await websitesPost({ request: req("/api/websites", { action: "add", url: "example.com" }, cookie), env: e });
    expect(add.status).toBe(201);
    const site = (await add.json()).website;
    expect(site.url).toBe("https://example.com");
    expect(site.verified).toBe(false);
    expect(site.verificationMetaTag).toContain("zaintok-verification");
    const second = await websitesPost({ request: req("/api/websites", { action: "add", url: "https://other.example.com" }, cookie), env: e });
    expect(second.status).toBe(403);
    const list = await websitesGet({ request: req("/api/websites", undefined, cookie), env: e });
    expect((await list.json()).websites).toHaveLength(1);
    const anon = await websitesGet({ request: req("/api/websites"), env: e });
    expect(anon.status).toBe(401);
  });

  it("isolates websites between users", async () => {
    const e = env();
    const a = await signup(e, "a@example.com");
    const add = await websitesPost({ request: req("/api/websites", { action: "add", url: "https://a-site.example.com" }, a.cookie), env: e });
    const siteId = (await add.json()).website.id;
    const b = await signup(e, "b@example.com");
    const listB = await websitesGet({ request: req("/api/websites", undefined, b.cookie), env: e });
    expect((await listB.json()).websites).toHaveLength(0);
    const verifyB = await websitesPost({ request: req("/api/websites", { action: "verify", id: siteId }, b.cookie), env: e });
    expect(verifyB.status).toBe(404);
    const deleteB = await websitesPost({ request: req("/api/websites", { action: "delete", id: siteId }, b.cookie), env: e });
    expect(deleteB.status).toBe(404);
  });

  it("verifies ownership via meta tag and reports failure without it", async () => {
    const e = env();
    const { cookie } = await signup(e);
    const add = await websitesPost({ request: req("/api/websites", { action: "add", url: "https://verify.example.com" }, cookie), env: e });
    const site = (await add.json()).website;

    vi.stubGlobal("fetch", async () => new Response("<html><head><title>x</title></head></html>", { status: 200, headers: { "content-type": "text/html" } }));
    const fail = await websitesPost({ request: req("/api/websites", { action: "verify", id: site.id }, cookie), env: e });
    expect(fail.status).toBe(422);

    vi.stubGlobal("fetch", async (url: string) => String(url).includes(".well-known")
      ? new Response("not found", { status: 404 })
      : new Response(`<html><head><meta name="zaintok-verification" content="${site.verificationToken}"></head></html>`, { status: 200, headers: { "content-type": "text/html" } }));
    const ok = await websitesPost({ request: req("/api/websites", { action: "verify", id: site.id }, cookie), env: e });
    expect(ok.status).toBe(200);
    expect((await ok.json()).website.verified).toBe(true);
  });

  it("verifies via signed plugin heartbeat token even when homepage fetch is challenge-blocked", async () => {
    const e = env();
    const { cookie } = await signup(e);
    const add = await websitesPost({ request: req("/api/websites", { action: "add", url: "https://challenge.example.com" }, cookie), env: e });
    const site = (await add.json()).website;
    // Hosting challenge: every server fetch returns a challenge page, no token.
    vi.stubGlobal("fetch", async () => new Response("<html><script src=\"/aes.js\"></script></html>", { status: 200, headers: { "content-type": "text/html" } }));

    const statusKey = `site:${await siteKey(normalizeSiteUrl("https://challenge.example.com/"))}`;
    // Mismatched token in heartbeat must not verify.
    await e.WP_REPAIR_QUEUE.put(statusKey, JSON.stringify({
      siteUrl: "https://challenge.example.com",
      pluginStatus: { verification_token: "zaintok-verify-00000000000000000000000000000000" },
    }));
    const mismatch = await websitesPost({ request: req("/api/websites", { action: "verify", id: site.id }, cookie), env: e });
    expect(mismatch.status).toBe(422);

    // Correct token from the HMAC-signed heartbeat verifies without any fetch success.
    await e.WP_REPAIR_QUEUE.put(statusKey, JSON.stringify({
      siteUrl: "https://challenge.example.com",
      pluginStatus: { verification_token: site.verificationToken },
    }));
    const ok = await websitesPost({ request: req("/api/websites", { action: "verify", id: site.id }, cookie), env: e });
    expect(ok.status).toBe(200);
    expect((await ok.json()).website.verified).toBe(true);
  });

  it("rejects private/non-https website URLs", async () => {
    const e = env();
    const { cookie } = await signup(e);
    for (const url of ["http://example.com", "https://localhost", "https://192.168.1.1"]) {
      const res = await websitesPost({ request: req("/api/websites", { action: "add", url }, cookie), env: e });
      expect(res.status).toBe(400);
    }
  });
});
