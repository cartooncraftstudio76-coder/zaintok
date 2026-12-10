type Env = {
  INTEGRATION_ADMIN_KEY?: string;
  WP_SITE_URL?: string;
  WP_USERNAME?: string;
  WP_APP_PASSWORD?: string;
  WP_AGENT_SECRET?: string;
  GITHUB_TOKEN?: string;
  GITHUB_OWNER?: string;
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
  CF_ACCOUNT_ID?: string;
  CF_API_TOKEN?: string;
  CF_PAGES_PROJECT?: string;
  REPAIR_SIGNING_SECRET?: string;
};

type Context = { request: Request; env: Env };

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isPrivateOrReservedIPv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) return false;
  const [a, b, c] = parts.map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 192 && b === 88 && c === 99) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113);
}

function validWordPressUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("WordPress URL must be a valid public HTTPS URL."); }
  const host = url.hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  const ipv4Literal = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
  const ipv6Literal = host.includes(":");
  const labels = host.split(".");
  const labelsValid = host.length <= 253 && host.includes(".") && labels.every(label =>
    label.length > 0 && label.length <= 63 && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label)
  ) && /^[a-z][a-z0-9-]{1,62}$/.test(labels[labels.length - 1]);
  const blockedSuffixes = [".localhost", ".local", ".localdomain", ".internal", ".lan", ".home", ".corp", ".test", ".invalid", ".example", ".onion", ".arpa"];
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      ipv4Literal || ipv6Literal || isPrivateOrReservedIPv4(host) || !labelsValid ||
      host === "localhost" || host === "metadata" || host === "metadata.google.internal" ||
      blockedSuffixes.some(suffix => host.endsWith(suffix)) ||
      /^\d+$/.test(labels[labels.length - 1])) {
    throw new Error("WordPress URL must use a public DNS hostname over HTTPS; IP literals, local/reserved hostnames, credentials and custom ports are blocked.");
  }
  url.hash = "";
  return url;
}

async function timedFetch(url: string, init: RequestInit = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    return await fetch(url, { ...init, signal: controller.signal, redirect: "manual" });
  } finally {
    clearTimeout(timer);
  }
}

export const onRequestPost = async ({ request, env }: Context) => {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Cross-origin request blocked." }, 403);

  if (!env.INTEGRATION_ADMIN_KEY?.trim()) {
    return json({ error: "Private integration testing is not enabled. Add INTEGRATION_ADMIN_KEY as a Cloudflare Pages secret first." }, 503);
  }
  const suppliedKey = request.headers.get("X-Zaintok-Admin-Key") || "";
  if (!constantTimeEqual(suppliedKey.trim(), env.INTEGRATION_ADMIN_KEY.trim())) {
    return json({ error: "Access denied. The private integration key is missing or incorrect." }, 401);
  }

  let body: { platform?: string };
  try { body = await request.json() as { platform?: string }; }
  catch { return json({ error: "Invalid request body." }, 400); }

  if (body.platform === "repair") {
    const signingReady = Boolean(env.REPAIR_SIGNING_SECRET?.trim() && env.REPAIR_SIGNING_SECRET.trim().length >= 32);
    const wordpressRequired = ["WP_SITE_URL", "WP_USERNAME", "WP_APP_PASSWORD"] as const;
    const wordpressMissing = wordpressRequired.filter(name => !env[name]?.trim());
    const wordpressMissingNames = wordpressMissing.map(name => name as string);
    if (!signingReady) wordpressMissingNames.push("REPAIR_SIGNING_SECRET (minimum 32 characters)");
    const branch = env.GITHUB_BRANCH?.trim() || "";
    const pagesMissing = ["GITHUB_TOKEN", "GITHUB_OWNER", "GITHUB_REPO", "CF_ACCOUNT_ID", "CF_API_TOKEN", "CF_PAGES_PROJECT"]
      .filter(name => !({GITHUB_TOKEN:env.GITHUB_TOKEN,GITHUB_OWNER:env.GITHUB_OWNER,GITHUB_REPO:env.GITHUB_REPO,CF_ACCOUNT_ID:env.CF_ACCOUNT_ID,CF_API_TOKEN:env.CF_API_TOKEN,CF_PAGES_PROJECT:env.CF_PAGES_PROJECT} as Record<string,string|undefined>)[name]?.trim());
    if (!branch || ["main","master","production"].includes(branch.toLowerCase())) pagesMissing.push("GITHUB_BRANCH (dedicated non-production branch required)");
    if (!signingReady) pagesMissing.push("REPAIR_SIGNING_SECRET (minimum 32 characters)");
    const wordpressReady = wordpressMissingNames.length === 0;
    const cloudflarePagesReady = pagesMissing.length === 0;
    return json({
      ok: wordpressReady || cloudflarePagesReady,
      platform: "repair",
      message: wordpressReady || cloudflarePagesReady
        ? "At least one repair connector has the required server-side configuration. This check does not modify a website."
        : "Repair execution is not ready yet. Add the missing server-side secrets shown below.",
      readiness: {
        approvalSigning: { configured: signingReady, minimumLength: 32 },
        wordpress: { ready: wordpressReady, missingSecrets: wordpressMissingNames },
        cloudflarePages: { ready: cloudflarePagesReady, missingSecrets: pagesMissing }
      }
    });
  }

  if (body.platform === "wordpress") {
    // The bridge already supports a signed shared-secret status check. Use it
    // instead of HTTP Basic Authorization, which some shared hosts intercept
    // and replace with an HTML page before WordPress REST can respond.
    const required = ["WP_SITE_URL", "WP_AGENT_SECRET"] as const;
    const missing = required.filter(name => !env[name]?.trim());
    if (missing.length) {
      return json({
        ok: false,
        platform: "wordpress",
        message: "WordPress bridge verification requires WP_SITE_URL and the matching WP_AGENT_SECRET used by the bridge.",
        diagnostic: { missingSecrets: missing, authentication: "signed-agent-secret" }
      }, 400);
    }

    try {
      const site = validWordPressUrl(env.WP_SITE_URL!);
      const secret = env.WP_AGENT_SECRET!.trim();
      if (secret.length < 32) {
        return json({ ok: false, platform: "wordpress", message: "WP_AGENT_SECRET must contain at least 32 characters." }, 400);
      }
      const timestamp = String(Math.floor(Date.now() / 1000));
      const encoder = new TextEncoder();
      const keyIdBytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(secret)));
      const keyId = Array.from(keyIdBytes, byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 24);
      const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      const message = timestamp + "\\n" + site.origin.toLowerCase();
      const signatureBytes = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
      const signature = Array.from(signatureBytes, byte => byte.toString(16).padStart(2, "0")).join("");
      const headers = {
        Accept: "application/json",
        "X-Zaintok-Timestamp": timestamp,
        "X-Zaintok-Signature": signature,
        "X-Zaintok-Key-Id": keyId,
        "User-Agent": "Zaintok-Integration-Check/2.1"
      };
      const endpoint = new URL("/wp-json/zaintok/v1/status", site);
      const attempts: Array<{ route: string; status: number; contentType: string; finalUrl: string; responseFormat: string }> = [];
      const inspectResponse = async (route: string, url: URL) => {
        const result = await timedFetch(url.toString(), { headers });
        const contentType = result.headers.get("content-type") || "unknown";
        const bodyText = await result.text();
        let parsed: any = null;
        try { parsed = JSON.parse(bodyText); } catch { /* diagnostic below */ }
        attempts.push({
          route,
          status: result.status,
          contentType,
          finalUrl: (() => {
            try { const final = new URL(result.url || url.toString()); return final.origin + final.pathname; }
            catch { return url.origin + url.pathname; }
          })(),
          responseFormat: parsed ? "json" : "non-json"
        });
        return { response: result, contentType, parsed };
      };

      let checked = await inspectResponse("pretty-rest", endpoint);
      if (!checked.parsed) {
        const fallback = new URL("/", site);
        fallback.searchParams.set("rest_route", "/zaintok/v1/status");
        checked = await inspectResponse("rest-route-query", fallback);
      }

      const { response, contentType, parsed: data } = checked;
      if (!data) {
        return json({
          ok: false,
          platform: "wordpress",
          message: `WordPress REST returned a non-JSON response (HTTP ${response.status}; ${contentType}) even with signed bridge authentication. Check the hosting firewall or REST rewrite handling.`,
          diagnostic: { status: response.status, contentType, routeMode: "signed-agent-secret", responseFormat: "non-json", attempts }
        }, 502);
      }
      if (!response.ok) {
        return json({
          ok: false,
          platform: "wordpress",
          message: response.status === 401 || response.status === 403
            ? "WordPress rejected the signed WP_AGENT_SECRET. Confirm the exact same secret is saved in the WordPress bridge and this Preview deployment."
            : `WordPress REST returned HTTP ${response.status}. Check that the bridge plugin is active.`,
          diagnostic: { status: response.status, contentType, routeMode: "signed-agent-secret", responseFormat: "json", attempts, serverMessage: data.message || data.code || undefined }
        }, 502);
      }
      if (data.ok !== true || data.plugin !== "Zaintok Safe SEO Repair Bridge") {
        return json({
          ok: false,
          platform: "wordpress",
          message: "WordPress REST responded, but the Zaintok bridge identity was not found. Confirm the bridge plugin is active.",
          diagnostic: { status: response.status, contentType, routeMode: "signed-agent-secret", responseFormat: "json", bridgeDetected: false, attempts }
        }, 502);
      }
      return json({
        ok: true,
        platform: "wordpress",
        message: "WordPress bridge authenticated with the signed WP_AGENT_SECRET. No content was changed.",
        bridge: data.plugin,
        version: data.version,
        seoPlugin: data.seo_plugin,
        authentication: "signed-agent-secret"
      });
    } catch (error) {
      return json({ ok: false, platform: "wordpress", message: error instanceof Error ? error.message : "WordPress connection failed." }, 502);
    }
  }

  if (body.platform === "github") {
    if (!env.GITHUB_TOKEN || !env.GITHUB_OWNER || !env.GITHUB_REPO) {
      return json({ ok: false, platform: "github", message: "Missing one or more GITHUB_* server-side secrets." }, 400);
    }
    try {
      const response = await timedFetch(`https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}`, {
        headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Zaintok-Integration-Check" }
      });
      if (!response.ok) return json({ ok: false, platform: "github", message: response.status === 401 || response.status === 403 || response.status === 404 ? "GitHub could not verify access to this repository. Check token scope, owner and repository." : `GitHub returned HTTP ${response.status}.` }, 502);
      const data = await response.json() as { full_name?: string; permissions?: { contents?: string; pull_requests?: string } };
      return json({ ok: true, platform: "github", message: "GitHub repository access verified. No branch or commit was created.", repository: data.full_name, permissions: { contents: data.permissions?.contents || "not reported", pullRequests: data.permissions?.pull_requests || "not reported" } });
    } catch {
      return json({ ok: false, platform: "github", message: "Could not reach GitHub. Check the repository settings and try again." }, 502);
    }
  }

  if (body.platform === "cloudflare") {
    if (!env.CF_ACCOUNT_ID || !env.CF_API_TOKEN) {
      return json({ ok: false, platform: "cloudflare", message: "Missing CF_ACCOUNT_ID or CF_API_TOKEN server-side secret." }, 400);
    }
    try {
      const response = await timedFetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/pages/projects`, {
        headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, Accept: "application/json" }
      });
      const data = await response.json() as { success?: boolean; result?: { name: string }[]; errors?: { message?: string }[] };
      if (!response.ok || !data.success) return json({ ok: false, platform: "cloudflare", message: data.errors?.[0]?.message || `Cloudflare returned HTTP ${response.status}. Check account ID and Pages permissions.` }, 502);
      return json({ ok: true, platform: "cloudflare", message: "Cloudflare Pages account access verified. No deployment was triggered.", projects: (data.result || []).map(project => project.name).slice(0, 20) });
    } catch {
      return json({ ok: false, platform: "cloudflare", message: "Could not reach Cloudflare. Check the account settings and try again." }, 502);
    }
  }

  return json({ error: "Choose wordpress, github or cloudflare." }, 400);
};
