import {
  getSessionUser, json, listWebsites, PLANS, publicWebsite, randomHex, rateLimit,
  requireKv, sameOrigin, type SaasEnv, type WebsiteRecord,
} from "../_lib/auth";
import { validateUrl } from "./crawl";
import { normalizeSiteUrl, siteKey } from "../_lib/repair-queue";

type Ctx = { request: Request; env: SaasEnv };

function normalizeWebsiteUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("A valid website URL is required.");
  const withScheme = /^https?:\/\//i.test(value.trim()) ? value.trim() : `https://${value.trim()}`;
  const url = validateUrl(withScheme); // SSRF host blocking from the crawler
  if (url.protocol !== "https:") throw new Error("Website URL must use https://");
  url.hash = ""; url.search = "";
  url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString().replace(/\/$/, "").toLowerCase();
}

async function fetchCapped(url: string, origin: string): Promise<string | null> {
  let current = validateUrl(url);
  for (let hop = 0; hop <= 3; hop++) {
    if (current.origin !== origin) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let response: Response;
    try {
      response = await fetch(current.toString(), {
        redirect: "manual", signal: controller.signal,
        headers: { "User-Agent": "ZaintokVerifier/0.1", "Accept": "text/html,text/plain,*/*;q=0.4" },
      });
    } catch { return null; } finally { clearTimeout(timer); }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const loc = response.headers.get("location");
      if (!loc || hop === 3) return null;
      try { current = validateUrl(new URL(loc, current).toString()); } catch { return null; }
      continue;
    }
    if (!response.ok || !response.body) return null;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 512_000) { await reader.cancel(); break; }
      chunks.push(value);
    }
    const merged = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
    let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder().decode(merged);
  }
  return null;
}

// Signed-plugin verification: the WordPress plugin sends the admin-entered
// ownership token inside its HMAC-signed heartbeat (per-site secret), stored
// at site:<siteKey>. This proves ownership even when a hosting challenge
// (e.g. InfinityFree) blocks server-side homepage fetches.
async function pluginTokenVerified(kv: { get(key: string): Promise<string | null> }, site: WebsiteRecord): Promise<boolean> {
  const candidates = new Set<string>([site.url]);
  try {
    const u = new URL(site.url);
    candidates.add(u.origin);
    candidates.add(`${u.origin}/`);
    const altHost = u.hostname.startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`;
    candidates.add(`${u.protocol}//${altHost}${u.pathname === "/" ? "" : u.pathname}`);
  } catch { /* site.url was validated on add */ }
  for (const candidate of candidates) {
    let normalized: string;
    try { normalized = normalizeSiteUrl(candidate); } catch { continue; }
    const raw = await kv.get(`site:${await siteKey(normalized)}`);
    if (!raw) continue;
    try {
      const status = JSON.parse(raw);
      if (status?.pluginStatus?.verification_token === site.verificationToken) return true;
    } catch { /* ignore corrupt status */ }
  }
  return false;
}

export const onRequestGet = async ({ request, env }: Ctx) => {
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false, error: "Please sign in first." }, 401);
  try {
    const sites = await listWebsites(requireKv(env), user.id);
    return json({ ok: true, websites: sites.map(publicWebsite), limit: PLANS[user.plan].websites });
  } catch { return json({ ok: false, error: "Website service is unavailable." }, 503); }
};

export const onRequestPost = async ({ request, env }: Ctx) => {
  if (!sameOrigin(request)) return json({ ok: false, error: "Cross-origin requests are not allowed." }, 403);
  const user = await getSessionUser(request, env);
  if (!user) return json({ ok: false, error: "Please sign in first." }, 401);
  let kv;
  try { kv = requireKv(env); } catch { return json({ ok: false, error: "Website storage is not configured on the server." }, 503); }
  let body: any;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Invalid request." }, 400); }

  try {
    if (body?.action === "add") {
      let url: string;
      try { url = normalizeWebsiteUrl(body.url); } catch (e) { return json({ ok: false, error: (e as Error).message }, 400); }
      const sites = await listWebsites(kv, user.id);
      if (sites.some((s) => s.url === url)) return json({ ok: false, error: "This website is already in your account." }, 409);
      const limit = PLANS[user.plan].websites;
      if (sites.length >= limit) {
        return json({ ok: false, error: `Your ${PLANS[user.plan].label} plan includes ${limit} website${limit === 1 ? "" : "s"}. Remove a website or upgrade when paid plans launch.` }, 403);
      }
      const site: WebsiteRecord = {
        id: randomHex(12), userId: user.id, url,
        name: typeof body.name === "string" && body.name.trim() ? body.name.trim().slice(0, 80) : new URL(url).hostname,
        createdAt: new Date().toISOString(),
        verificationToken: `zaintok-verify-${randomHex(16)}`,
        verifiedAt: null,
      };
      await kv.put(`website:${user.id}:${site.id}`, JSON.stringify(site));
      return json({ ok: true, website: publicWebsite(site) }, 201);
    }

    if (body?.action === "verify") {
      // Key includes the caller's userId, so another user's website id is
      // simply not found — cross-user access cannot leak existence.
      const raw = typeof body.id === "string" ? await kv.get(`website:${user.id}:${body.id}`) : null;
      if (!raw) return json({ ok: false, error: "Website not found." }, 404);
      const site = JSON.parse(raw) as WebsiteRecord;
      if (site.verifiedAt) return json({ ok: true, website: publicWebsite(site), message: "Already verified." });
      if (!(await rateLimit(kv, "verify", site.id, 20))) {
        return json({ ok: false, error: "Too many verification attempts. Please wait 15 minutes." }, 429);
      }
      const origin = new URL(site.url).origin;
      let verified = await pluginTokenVerified(kv, site);
      const homepage = verified ? null : await fetchCapped(`${origin}/`, origin);
      if (homepage) {
        for (const tag of homepage.match(/<meta\b[^>]*>/gi) || []) {
          const name = tag.match(/\bname\s*=\s*["']?([^\s"'/>]+)/i)?.[1];
          const content = tag.match(/\bcontent\s*=\s*["']([^"']*)["']/i)?.[1];
          if (name?.toLowerCase() === "zaintok-verification" && content === site.verificationToken) verified = true;
        }
      }
      if (!verified) {
        const file = await fetchCapped(`${origin}/.well-known/zaintok-verification.txt`, origin);
        if (file && file.trim() === site.verificationToken) verified = true;
      }
      if (!verified) {
        return json({ ok: false, error: "Verification token not found yet. WordPress: paste the token in the Zaintok plugin settings, save, click Sync now in the plugin, then try again. Other sites: add the meta tag to your homepage <head> or upload the verification file, deploy, then try again." }, 422);
      }
      site.verifiedAt = new Date().toISOString();
      await kv.put(`website:${user.id}:${site.id}`, JSON.stringify(site));
      return json({ ok: true, website: publicWebsite(site), message: "Website ownership verified." });
    }

    if (body?.action === "delete") {
      const key = typeof body.id === "string" ? `website:${user.id}:${body.id}` : "";
      if (!key || !(await kv.get(key))) return json({ ok: false, error: "Website not found." }, 404);
      await kv.delete(key);
      return json({ ok: true });
    }

    return json({ ok: false, error: "Unknown action." }, 400);
  } catch {
    return json({ ok: false, error: "Website service is unavailable. Please try again." }, 503);
  }
};
