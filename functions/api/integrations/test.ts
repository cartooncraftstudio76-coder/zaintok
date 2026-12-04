type Env = {
  INTEGRATION_ADMIN_KEY?: string;
  WP_SITE_URL?: string;
  WP_USERNAME?: string;
  WP_APP_PASSWORD?: string;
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
    const wpSecretStatus = {
      WP_SITE_URL: Boolean(env.WP_SITE_URL?.trim()),
      WP_USERNAME: Boolean(env.WP_USERNAME?.trim()),
      WP_APP_PASSWORD: Boolean(env.WP_APP_PASSWORD?.trim())
    };
    const missingWpSecrets = Object.entries(wpSecretStatus)
      .filter(([, present]) => !present)
      .map(([name]) => name);
    if (missingWpSecrets.length > 0) {
      return json({
        ok: false,
        platform: "wordpress",
        message: "Cloudflare Pages Function runtime is missing one or more WordPress secrets.",
        diagnostic: {
          missingSecrets: missingWpSecrets,
          receivedSecrets: Object.entries(wpSecretStatus)
            .filter(([, present]) => present)
            .map(([name]) => name),
          environment: "runtime"
        }
      }, 400);
    }
    try {
      const site = validWordPressUrl(env.WP_SITE_URL);
      // Verify the Zaintok bridge itself, not only WordPress core REST.
      // This confirms that the plugin route is registered and the supplied account
      // has permission to edit posts before the repair workspace is enabled.
      const endpoint = new URL("/wp-json/zaintok/v1/status", site);
      const auth = btoa(unescape(encodeURIComponent(env.WP_USERNAME + ":" + env.WP_APP_PASSWORD)));
      let response = await timedFetch(endpoint.toString(), {
        headers: { Authorization: `Basic ${auth}`, Accept: "application/json", "User-Agent": "Zaintok-Integration-Check/1.0" }
      });
      if (response.status >= 300 && response.status < 400) {
        return json({
          ok: false,
          platform: "wordpress",
          message: `Zaintok bridge REST endpoint redirected (HTTP ${response.status}). Update WP_SITE_URL to the final canonical HTTPS address, then test again.`,
          diagnostic: { status: response.status, redirect: "manual", finalUrl: response.url }
        }, 502);
      }
      let contentType = response.headers.get("content-type") || "unknown";
      let responseText = await response.text();
      let data: { ok?: boolean; plugin?: string; version?: string; seo_plugin?: string; name?: string; slug?: string; message?: string; code?: string } | null = null;
      try { data = JSON.parse(responseText) as typeof data; } catch { /* Some shared hosts block pretty REST permalinks; try WordPress' query-var route. */ }

      let routeMode: "pretty" | "query" = "pretty";
      if (!data) {
        const queryEndpoint = new URL(site.toString());
        queryEndpoint.searchParams.set("rest_route", "/zaintok/v1/status");
        const fallback = await timedFetch(queryEndpoint.toString(), {
          headers: { Authorization: `Basic ${auth}`, Accept: "application/json", "User-Agent": "Zaintok-Integration-Check/1.0" }
        });
        if (fallback.status >= 300 && fallback.status < 400) {
          return json({ ok: false, platform: "wordpress", message: `WordPress query-route fallback redirected (HTTP ${fallback.status}).`, diagnostic: { status: fallback.status, routeMode: "query", redirect: "manual" } }, 502);
        }
        response = fallback;
        contentType = response.headers.get("content-type") || "unknown";
        responseText = await response.text();
        data = null;
        try { data = JSON.parse(responseText) as typeof data; } catch { /* Keep the safe non-JSON diagnostic below. */ }
        routeMode = "query";
      }
      if (!response.ok) {
        return json({
          ok: false,
          platform: "wordpress",
          message: response.status === 401 || response.status === 403
            ? "WordPress rejected the credentials or the account lacks the required REST API access."
            : `Zaintok bridge returned HTTP ${response.status}. Check that the Zaintok Safe SEO Repair Bridge plugin is active and its REST route is allowed.`,
          diagnostic: { status: response.status, contentType, routeMode, finalUrl: response.url, responseFormat: data ? "json" : "non-json", serverMessage: data?.message || data?.code || undefined }
        }, 502);
      }
      if (!data) {
        return json({
          ok: false,
          platform: "wordpress",
          message: `Zaintok bridge returned a non-JSON response (upstream HTTP ${response.status}; content-type: ${contentType}; final URL: ${(() => { try { const u = new URL(response.url); return u.origin + u.pathname; } catch { return "unavailable"; } })()}). The plugin route may be blocked by the hosting firewall, security layer, or a redirect.`,
          diagnostic: { status: response.status, contentType, routeMode, finalUrl: response.url, responseFormat: "non-json" }
        }, 502);
      }
      if (data.ok !== true || data.plugin !== "Zaintok Safe SEO Repair Bridge") {
        return json({ ok: false, platform: "wordpress", message: "The REST endpoint responded, but the Zaintok bridge did not identify itself correctly. Reinstall or update the bridge plugin.", diagnostic: { status: response.status, responseFormat: "json", bridgeDetected: false } }, 502);
      }
      return json({ ok: true, platform: "wordpress", message: `Zaintok bridge connected through the ${routeMode} REST route. Authentication and edit permission verified. No content was changed.`, bridge: data.plugin, version: data.version, seoPlugin: data.seo_plugin, routeMode });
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
