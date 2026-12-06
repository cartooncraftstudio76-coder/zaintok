type Env = {
  INTEGRATION_ADMIN_KEY?: string;
  REPAIR_SIGNING_SECRET?: string;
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
  WP_AGENT_SECRET?: string;
  WP_REPAIR_QUEUE?: { put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void> };
};

type Context = { request: Request; env: Env };

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
function safeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function base64url(input: Uint8Array) {
  let binary = "";
  for (const byte of input) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function signApproval(env: Env, payload: Record<string, unknown>) {
  if (!env.REPAIR_SIGNING_SECRET || env.REPAIR_SIGNING_SECRET.length < 32) throw new Error("REPAIR_SIGNING_SECRET must be configured as a secret with at least 32 characters.");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.REPAIR_SIGNING_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const body = base64url(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)));
  return body + "." + base64url(signature);
}
async function verifyApproval(env: Env, token: string, expected: Record<string, unknown>) {
  const parts = token.split(".");
  if (parts.length !== 2 || !env.REPAIR_SIGNING_SECRET || env.REPAIR_SIGNING_SECRET.length < 32) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.REPAIR_SIGNING_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - value.length % 4) % 4)), c => c.charCodeAt(0));
  try {
    const data = JSON.parse(new TextDecoder().decode(decode(parts[0])));
    if (typeof data.exp !== "number" || data.exp < Date.now()) return false;
    for (const [key, value] of Object.entries(expected)) if (data[key] !== value) return false;
    return await crypto.subtle.verify("HMAC", key, decode(parts[1]), new TextEncoder().encode(parts[0]));
  } catch { return false; }
}
async function enqueueWordPressRepair(env: Env, targetUrl: string, action: "apply" | "rollback", title: string, description: string, backupId: string) {
  if (!env.WP_REPAIR_QUEUE || !env.WP_AGENT_SECRET || env.WP_AGENT_SECRET.length < 32) {
    throw new Error("WordPress outbound repair queue is not configured. Check WP_REPAIR_QUEUE binding and WP_AGENT_SECRET.");
  }
  if (!env.WP_SITE_URL) throw new Error("WP_SITE_URL is not configured.");
  const site = safeSiteUrl(env.WP_SITE_URL);
  const target = safeSiteUrl(targetUrl);
  if (site.origin !== target.origin) throw new Error("The target URL must belong to the connected WordPress site.");
  const id = crypto.randomUUID();
  const key = "site:" + encodeURIComponent(site.origin.toLowerCase()) + ":job:" + id;
  const job = {
    id, site: site.origin, action, target: target.toString(),
    title: action === "apply" ? title : "",
    description: action === "apply" ? description : "",
    backup_id: action === "rollback" ? backupId : "",
    status: "queued", created_at: Date.now(), expires_at: Date.now() + 15 * 60 * 1000
  };
  await env.WP_REPAIR_QUEUE.put(key, JSON.stringify(job), { expirationTtl: 86400 });
  return { queued: true, verified: false, platform: "wordpress", job_id: id, status: "queued", message: "Approved repair is queued for the WordPress site. It will be applied only when the authenticated WordPress agent polls the queue; verification result will follow." };
}
function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function cleanText(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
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

function safeSiteUrl(value: string): URL {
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
  const timer = setTimeout(() => controller.abort(), 12000);
  try { return await fetch(url, { ...init, signal: controller.signal, redirect: "error" }); }
  finally { clearTimeout(timer); }
}

function updateHtml(html: string, title: string, description: string) {
  if (!/<head\b[^>]*>/i.test(html) || !/<\/head\s*>/i.test(html)) throw new Error("The selected file does not contain a complete HTML head.");
  let next = html;
  const titleTag = `<title>${escapeHtml(title)}</title>`;
  if (/<title\b[^>]*>[\s\S]*?<\/title\s*>/i.test(next)) next = next.replace(/<title\b[^>]*>[\s\S]*?<\/title\s*>/i, titleTag);
  else next = next.replace(/<head\b[^>]*>/i, match => match + "\n" + titleTag);
  const metaTag = `<meta name="description" content="${escapeHtml(description)}">`;
  if (/<meta\b(?=[^>]*\bname\s*=\s*["']description["'])[^>]*>/i.test(next)) {
    next = next.replace(/<meta\b(?=[^>]*\bname\s*=\s*["']description["'])[^>]*>/i, metaTag);
  } else next = next.replace(/<head\b[^>]*>/i, match => match + "\n" + metaTag);
  return next;
}
function decodeBase64(value: string) {
  const binary = atob(value.replace(/\s/g, ""));
  const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}
function encodeBase64(value: string) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
async function wordpressRepair(env: Env, targetUrl: string, title: string, description: string, action: "preview" | "apply" | "rollback-preview" | "rollback", backupId?: string) {
  if (!env.WP_SITE_URL || !env.WP_USERNAME || !env.WP_APP_PASSWORD) throw new Error("WordPress server-side credentials are not configured.");
  const site = safeSiteUrl(env.WP_SITE_URL);
  const target = safeSiteUrl(targetUrl);
  if (target.origin !== site.origin) throw new Error("The target URL must belong to the connected WordPress site.");
  const auth = btoa(unescape(encodeURIComponent(env.WP_USERNAME + ":" + env.WP_APP_PASSWORD)));
  const endpoint = new URL("/wp-json/zaintok/v1/repair", site);
  const response = await timedFetch(endpoint.toString(), {
    method: "POST",
    headers: { Authorization: `Basic ${auth}`, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ action, url: target.toString(), title, description, backup_id: backupId })
  });
  const data = await response.json() as any;
  if (!response.ok) throw new Error(data?.message || `WordPress repair bridge returned HTTP ${response.status}. Install and activate the Zaintok Safe SEO Repair Bridge plugin.`);
  if (action === "apply" && (!data.applied || !data.verified || !data.backup_id)) throw new Error("WordPress did not confirm backup, apply and verification. Review the page before retrying.");
  if (action === "rollback" && (!data.rolled_back || !data.verified)) throw new Error("WordPress did not confirm rollback verification.");
  if (action === "rollback-preview" && (!data.rollback_preview || !data.backup_id || !data.proposed)) throw new Error("WordPress did not return a valid rollback preview.");
  return data;
}
async function githubPagesRepair(env: Env, filePath: string, title: string, description: string, apply: boolean) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_OWNER || !env.GITHUB_REPO || !env.GITHUB_BRANCH) {
    throw new Error("Configure GITHUB_TOKEN, GITHUB_OWNER, GITHUB_REPO and a dedicated GITHUB_BRANCH before using Cloudflare Pages repairs.");
  }
  if (!/^[a-zA-Z0-9._/-]+\.html?$/.test(filePath) || filePath.startsWith("/") || filePath.split("/").some(p => p === ".." || p === ".")) {
    throw new Error("Choose a repository-relative .html or .htm file path. Path traversal is not allowed.");
  }
  const api = `https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}/contents/${filePath.split("/").map(encodeURIComponent).join("/")}`;
  const headers = { Authorization: `Bearer ${env.GITHUB_TOKEN}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "Zaintok-Auto-Repair" };
  const read = await timedFetch(api + `?ref=${encodeURIComponent(env.GITHUB_BRANCH)}`, { headers });
  const file = await read.json() as any;
  if (!read.ok || file.type !== "file" || !file.sha || !file.content) throw new Error("Could not read the selected HTML file from the configured GitHub branch.");
  const original = decodeBase64(file.content);
  const updated = updateHtml(original, title, description);
  if (!apply) return { preview: true, platform: "cloudflare-pages-github", filePath, branch: env.GITHUB_BRANCH, current: { title: original.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1] || "", description: original.match(/<meta\b(?=[^>]*\bname\s*=\s*["']description["'])[^>]*\bcontent\s*=\s*["']([^"']*)["']/i)?.[1] || "" }, proposed: { title, description }, backup: "The previous file remains in Git history as the parent version of the repair commit.", diffAvailable: true };
  const write = await timedFetch(api, { method: "PUT", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ message: "Zaintok: approved SEO title and description repair", content: encodeBase64(updated), sha: file.sha, branch: env.GITHUB_BRANCH }) });
  const saved = await write.json() as any;
  if (!write.ok || !saved.content?.sha) throw new Error(saved.message || `GitHub commit failed (HTTP ${write.status}).`);
  const verify = await timedFetch(api + `?ref=${encodeURIComponent(env.GITHUB_BRANCH)}`, { headers });
  const latest = await verify.json() as any;
  if (!verify.ok || decodeBase64(latest.content || "") !== updated) throw new Error("GitHub accepted the commit, but read-back verification failed. Check the branch before retrying.");
  let pagesDeployment: any = { checked: false, status: "not-checked", message: "GitHub file change was verified. Configure CF_ACCOUNT_ID, CF_API_TOKEN and CF_PAGES_PROJECT to check the Cloudflare Pages preview deployment." };
  if (env.CF_ACCOUNT_ID && env.CF_API_TOKEN && env.CF_PAGES_PROJECT) {
    const deploymentsUrl = new URL(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env.CF_ACCOUNT_ID)}/pages/projects/${encodeURIComponent(env.CF_PAGES_PROJECT)}/deployments`);
    deploymentsUrl.searchParams.set("per_page", "20");
    const deployResponse = await timedFetch(deploymentsUrl.toString(), { headers: { Authorization: `Bearer ${env.CF_API_TOKEN}`, Accept: "application/json" } });
    const deployData = await deployResponse.json() as any;
    if (deployResponse.ok && deployData.success) {
      const match = (deployData.result || []).find((d: any) => d.deployment_trigger?.metadata?.commit_hash === (saved.commit?.sha || ""));
      pagesDeployment = match
        ? { checked: true, status: match.latest_stage?.status || "unknown", environment: match.environment || "unknown", url: match.url || null, branch: match.deployment_trigger?.metadata?.branch || env.GITHUB_BRANCH, message: "Cloudflare deployment status matched to this exact repair commit." }
        : { checked: true, status: "pending-or-not-found", message: "GitHub commit is verified, but Cloudflare has not reported a deployment for this commit yet. Check branch preview settings and retry status check." };
    } else {
      pagesDeployment = { checked: true, status: "check-failed", message: "GitHub commit is verified, but Cloudflare deployment status could not be read. Check the Cloudflare API token and Pages project name." };
    }
  }
  return { applied: true, verified: true, site_deployed: pagesDeployment.status === "success", platform: "cloudflare-pages-github", filePath, branch: env.GITHUB_BRANCH, commit: saved.commit?.sha || null, deployment: pagesDeployment, backup: "Previous file version retained in Git history." };
}
export const onRequestPost = async ({ request, env }: Context) => {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Cross-origin request blocked." }, 403);
  if (!env.INTEGRATION_ADMIN_KEY || !safeEqual(request.headers.get("X-Zaintok-Admin-Key") || "", env.INTEGRATION_ADMIN_KEY)) return json({ error: "Access denied. Use the private Zaintok integration key." }, 401);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON request." }, 400); }
  const platform = body?.platform;
  const apply = body?.action === "apply";
  if (!["preview", "apply", "rollback-preview", "rollback"].includes(body?.action)) return json({ error: "Action must be preview, apply, rollback-preview or rollback." }, 400);
  if ((body?.action === "rollback-preview" || body?.action === "rollback") && platform !== "wordpress") {
    return json({ error: "Signed rollback is currently supported for WordPress only. No changes were made." }, 409);
  }
  const title = cleanText(body?.title, 70);
  const description = cleanText(body?.description, 180);
  const backupId = cleanText(body?.backupId, 80);
  if (body?.action === "rollback-preview" || body?.action === "rollback") {
    if (!backupId) return json({ error: "A valid backup ID is required for rollback." }, 400);
  } else {
    if (!title || !description) return json({ error: "A proposed SEO title and meta description are both required." }, 400);
    if (title.length < 10 || description.length < 50) return json({ error: "The proposed title or description is too short to be a useful SEO snippet." }, 400);
  }
  try {
    const target = platform === "wordpress" ? cleanText(body?.url, 2048) : cleanText(body?.filePath, 500);
    if (!target) return json({ error: platform === "wordpress" ? "A target WordPress page URL is required." : "A repository HTML file path is required." }, 400);
    const isRollback = body?.action === "rollback-preview" || body?.action === "rollback";
    const approvalScope = isRollback
      ? { platform, target, action: "rollback", backupId }
      : { platform, target, title, description, action: "apply" };
    if ((apply || body?.action === "rollback") && !(await verifyApproval(env, cleanText(body?.approvalToken, 4000), approvalScope))) {
      return json({ error: "This approval is missing, expired, or does not match the exact preview. Prepare a fresh preview before applying." }, 403);
    }
    if (platform === "wordpress") {
      if (body?.action === "rollback-preview") {
        const preview = await wordpressRepair(env, target, "", "", "rollback-preview", backupId);
        const approval_token = await signApproval(env, { ...approvalScope, exp: Date.now() + 5 * 60 * 1000 });
        return json({ ...preview, approval_token, approval_expires_in_seconds: 300 });
      }
      if (body?.action === "rollback") return json(await enqueueWordPressRepair(env, target, "rollback", "", "", backupId));
      if (body?.action === "preview") {
        const preview = await wordpressRepair(env, target, title, description, "preview");
        const approval_token = await signApproval(env, { ...approvalScope, exp: Date.now() + 5 * 60 * 1000 });
        return json({ ...preview, approval_token, approval_expires_in_seconds: 300 });
      }
      return json(await enqueueWordPressRepair(env, target, "apply", title, description, ""));
    }
    if (platform === "cloudflare-pages") {
      if (body?.action === "preview") {
        const preview = await githubPagesRepair(env, target, title, description, false);
        const approval_token = await signApproval(env, { ...approvalScope, exp: Date.now() + 5 * 60 * 1000 });
        return json({ ...preview, approval_token, approval_expires_in_seconds: 300 });
      }
      if (["main", "master", "production"].includes((env.GITHUB_BRANCH || "").toLowerCase())) {
        return json({ error: "Direct repairs to a production branch are blocked. Configure a dedicated repair branch." }, 409);
      }
      return json(await githubPagesRepair(env, target, title, description, true));
    }
    return json({ error: "Platform must be wordpress or cloudflare-pages." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Repair request failed safely." }, 400);
  }
};
