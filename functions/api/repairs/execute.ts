type Env = {
  INTEGRATION_ADMIN_KEY?: string;
  WP_SITE_URL?: string;
  WP_USERNAME?: string;
  WP_APP_PASSWORD?: string;
  GITHUB_TOKEN?: string;
  GITHUB_OWNER?: string;
  GITHUB_REPO?: string;
  GITHUB_BRANCH?: string;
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
function escapeHtml(value: string) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}
function cleanText(value: unknown, max: number) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
}
function safeSiteUrl(value: string) {
  const u = new URL(value);
  const h = u.hostname.toLowerCase();
  if (u.protocol !== "https:" || u.username || u.password || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") || h.includes(":") ||
      /^(10|127|169\.254|192\.168)\./.test(h) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(h)) {
    throw new Error("Only public HTTPS website URLs are supported.");
  }
  u.hash = "";
  return u;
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
async function wordpressRepair(env: Env, targetUrl: string, title: string, description: string, apply: boolean) {
  if (!env.WP_SITE_URL || !env.WP_USERNAME || !env.WP_APP_PASSWORD) throw new Error("WordPress server-side credentials are not configured.");
  const site = safeSiteUrl(env.WP_SITE_URL);
  const target = safeSiteUrl(targetUrl);
  if (target.origin !== site.origin) throw new Error("The target URL must belong to the connected WordPress site.");
  const slug = target.pathname.split("/").filter(Boolean).pop() || "";
  if (!slug) throw new Error("The homepage is not supported by this first WordPress repair adapter.");
  const auth = btoa(unescape(encodeURIComponent(env.WP_USERNAME + ":" + env.WP_APP_PASSWORD)));
  const headers = { Authorization: `Basic ${auth}`, Accept: "application/json", "Content-Type": "application/json" };
  let post: any = null;
  let postType = "";
  for (const type of ["pages", "posts"]) {
    const endpoint = new URL(`/wp-json/wp/v2/${type}`, site);
    endpoint.searchParams.set("slug", slug);
    endpoint.searchParams.set("context", "edit");
    endpoint.searchParams.set("per_page", "10");
    const response = await timedFetch(endpoint.toString(), { headers });
    if (!response.ok) throw new Error(`WordPress lookup failed (HTTP ${response.status}). Check REST API access and permissions.`);
    const matches = await response.json() as any[];
    post = matches.find(item => {
      try { return new URL(item.link).pathname.replace(/\/$/, "") === target.pathname.replace(/\/$/, ""); } catch { return false; }
    }) || null;
    if (post) { postType = type; break; }
  }
  if (!post) throw new Error("Could not match this URL to one unique WordPress page or post. No changes were made.");
  const meta = post.meta && typeof post.meta === "object" ? post.meta : {};
  const titleKey = Object.prototype.hasOwnProperty.call(meta, "rank_math_title") ? "rank_math_title" :
    Object.prototype.hasOwnProperty.call(meta, "wpseo_title") ? "wpseo_title" : "";
  const descriptionKey = Object.prototype.hasOwnProperty.call(meta, "rank_math_description") ? "rank_math_description" :
    Object.prototype.hasOwnProperty.call(meta, "wpseo_metadesc") ? "wpseo_metadesc" : "";
  const update: any = {};
  if (title && titleKey) update.meta = { ...(update.meta || {}), [titleKey]: title };
  if (description && descriptionKey) update.meta = { ...(update.meta || {}), [descriptionKey]: description };
  if (!Object.keys(update).length) {
    throw new Error("The connected WordPress REST API does not expose Rank Math or Yoast SEO fields for editing. Enable the relevant fields in a secure custom REST integration first; no changes were made.");
  }
  if (!apply) return { preview: true, platform: "wordpress", postId: post.id, postType, url: post.link, current: { title: titleKey ? meta[titleKey] || "" : "", description: descriptionKey ? meta[descriptionKey] || "" : "" }, proposed: { title: titleKey ? title : undefined, description: descriptionKey ? description : undefined }, backup: "Preview only. WordPress apply is locked until durable backups for SEO metadata are implemented." };
  throw new Error("WordPress apply is intentionally locked in this build. SEO metadata backup and rollback must be implemented and verified before any write is allowed.");
  const endpoint = new URL(`/wp-json/wp/v2/${postType}/${post.id}`, site);
  const response = await timedFetch(endpoint.toString(), { method: "POST", headers, body: JSON.stringify(update) });
  const result = await response.json() as any;
  if (!response.ok) throw new Error(result?.message || `WordPress update failed (HTTP ${response.status}).`);
  const verify = await timedFetch(endpoint.toString() + "?context=edit", { headers });
  const checked = await verify.json() as any;
  if (!verify.ok) throw new Error("The update was sent, but WordPress read-back verification failed. Check the page before retrying.");
  const titleOk = !titleKey || (checked.meta?.[titleKey] || "") === title;
  const descriptionOk = !descriptionKey || (checked.meta?.[descriptionKey] || "") === description;
  if (!titleOk || !descriptionOk) throw new Error("WordPress accepted the update but the saved SEO fields did not match the proposal. Manual review is required.");
  return { applied: true, verified: true, platform: "wordpress", url: result.link || post.link, postId: post.id, fields: Object.keys(update.meta) };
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
  return { applied: true, verified: true, platform: "cloudflare-pages-github", filePath, branch: env.GITHUB_BRANCH, commit: saved.commit?.sha || null, backup: "Previous file version retained in Git history." };
}
export const onRequestPost = async ({ request, env }: Context) => {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return json({ error: "Cross-origin request blocked." }, 403);
  if (!env.INTEGRATION_ADMIN_KEY || !safeEqual(request.headers.get("X-Zaintok-Admin-Key") || "", env.INTEGRATION_ADMIN_KEY)) return json({ error: "Access denied. Use the private Zaintok integration key." }, 401);
  let body: any;
  try { body = await request.json(); } catch { return json({ error: "Invalid JSON request." }, 400); }
  const platform = body?.platform;
  const apply = body?.action === "apply";
  if (body?.action !== "preview" && body?.action !== "apply") return json({ error: "Action must be preview or apply." }, 400);
  if (apply && body?.approved !== true) return json({ error: "Explicit approval is required before applying a repair." }, 403);
  const title = cleanText(body?.title, 70);
  const description = cleanText(body?.description, 180);
  if (!title || !description) return json({ error: "A proposed SEO title and meta description are both required." }, 400);
  if (title.length < 10 || description.length < 50) return json({ error: "The proposed title or description is too short to be a useful SEO snippet." }, 400);
  try {
    if (platform === "wordpress") {
      if (typeof body?.url !== "string") return json({ error: "A target WordPress page URL is required." }, 400);
      return json(await wordpressRepair(env, body.url, title, description, apply));
    }
    if (platform === "cloudflare-pages") {
      if (typeof body?.filePath !== "string") return json({ error: "A repository HTML file path is required." }, 400);
      return json(await githubPagesRepair(env, body.filePath, title, description, apply));
    }
    return json({ error: "Platform must be wordpress or cloudflare-pages." }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : "Repair request failed safely." }, 400);
  }
};
