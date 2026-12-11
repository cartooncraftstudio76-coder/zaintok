export type RepairAction = "preview" | "apply" | "rollback-preview" | "rollback";
export type RepairStatus = "queued" | "claimed" | "completed" | "failed";

export interface RepairJob {
  id: string;
  siteUrl: string;
  action: RepairAction;
  target: string;
  title?: string;
  description?: string;
  backupId?: string;
  status: RepairStatus;
  createdAt: string;
  updatedAt: string;
  claimedAt?: string;
  completedAt?: string;
  previewJobId?: string;
  approvalTokenHash?: string;
  approvalTokenExpiresAt?: string;
  approvalTokenUsedAt?: string;
  result?: Record<string, unknown> | null;
}

export interface RepairEnv {
  WP_REPAIR_QUEUE?: KVNamespace;
  WP_AGENT_SECRET?: string;
  WP_SITE_URL?: string;
  REPAIR_SIGNING_SECRET?: string;
  INTEGRATION_ADMIN_KEY?: string;
  PUBLIC_APP_URL?: string;
}

export interface RegisteredSite {
  siteUrl: string;
  registeredAt: string;
  platform: string;
  // Absent on sites registered before rotation existed; treated as version 1
  // so their already-installed plugin secret keeps working until rotated.
  secretVersion?: number;
  secretRotatedAt?: string;
}

export const DEFAULT_PUBLIC_APP_URL = "https://zaintok.pages.dev";

// The handshake endpoint handed to a website plugin must always be the
// canonical production app URL, never the origin of the dashboard request
// (which may be a Cloudflare preview deployment URL).
export function canonicalHandshakeEndpoint(env: RepairEnv): string {
  let base = DEFAULT_PUBLIC_APP_URL;
  const configured = typeof env.PUBLIC_APP_URL === "string" ? env.PUBLIC_APP_URL.trim() : "";
  if (configured) {
    try {
      const url = new URL(configured);
      const localHttp = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
      if ((url.protocol === "https:" || localHttp) && !url.username && !url.password) base = url.origin;
    } catch { /* Invalid PUBLIC_APP_URL falls back to the production default. */ }
  }
  return `${base}/api/wordpress/agent/handshake`;
}

export interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  list(options: { prefix: string }): Promise<{ keys: { name: string }[] }>;
}

export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function normalizeSiteUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("A valid site_url is required.");
  const url = new URL(value.trim());
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("site_url must be a public HTTPS URL.");
  url.hash = "";
  url.search = "";
  url.pathname = url.pathname.replace(/\/$/, "") || "/";
  return url.toString().replace(/\/$/, "").toLowerCase();
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyAgentRequest(
  request: Request,
  env: RepairEnv,
  siteUrl: string,
  action = "",
  jobId = "",
): Promise<string | null> {
  const secret = await expectedSiteSecret(env, siteUrl);
  if (!secret) return "Repair signing is not configured on the server.";
  const timestamp = request.headers.get("X-Zaintok-Timestamp") || "";
  const signature = (request.headers.get("X-Zaintok-Signature") || "").toLowerCase();
  const keyId = (request.headers.get("X-Zaintok-Key-Id") || "").toLowerCase();
  if (!/^\d{10,13}$/.test(timestamp) || !/^[a-f0-9]{64}$/.test(signature)) return "Missing or invalid Zaintok signature headers.";
  const millis = timestamp.length === 10 ? Number(timestamp) * 1000 : Number(timestamp);
  if (Math.abs(Date.now() - millis) > 5 * 60 * 1000) return "Zaintok signature timestamp is outside the allowed window.";
  const expectedKeyId = (await sha256Hex(secret)).slice(0, 24);
  if (!constantTimeEqual(expectedKeyId, keyId)) return "Zaintok signing key does not match.";
  const signed = action ? `${timestamp}\n${siteUrl}\n${action}\n${jobId}` : `${timestamp}\n${siteUrl}`;
  const expected = await hmacHex(secret, signed);
  // Plugin v1.2.4 signed the literal characters "\\n" instead of a newline.
  // Accept that legacy form so already-installed plugins keep working.
  const legacySigned = signed.split("\n").join("\\n");
  const legacyExpected = await hmacHex(secret, legacySigned);
  if (!constantTimeEqual(expected, signature) && !constantTimeEqual(legacyExpected, signature)) {
    return "Zaintok signature verification failed.";
  }
  return null;
}

export function secretVersionOf(site: RegisteredSite | null): number {
  const version = site?.secretVersion;
  return typeof version === "number" && Number.isInteger(version) && version >= 1 ? version : 1;
}

export async function registeredSiteKey(siteUrl: string): Promise<string> {
  return `registered-site:${await siteKey(siteUrl)}`;
}

// Returns null when the site is not registered (or KV is unavailable).
// Throws on a corrupt record so authentication fails closed instead of
// silently falling back to an older secret.
export async function getRegisteredSite(env: RepairEnv, siteUrl: string): Promise<RegisteredSite | null> {
  if (!env.WP_REPAIR_QUEUE) return null;
  const raw = await env.WP_REPAIR_QUEUE.get(await registeredSiteKey(siteUrl));
  if (!raw) return null;
  const parsed = JSON.parse(raw) as RegisteredSite;
  if (!parsed || typeof parsed !== "object") throw new Error("Registered site record is corrupt.");
  return parsed;
}

export async function saveRegisteredSite(env: RepairEnv, site: RegisteredSite): Promise<void> {
  await requireQueue(env).put(await registeredSiteKey(site.siteUrl), JSON.stringify(site));
}

function hasMasterSecret(env: RepairEnv): boolean {
  return Boolean(env.REPAIR_SIGNING_SECRET && env.REPAIR_SIGNING_SECRET.length >= 32);
}

// Version 1 keeps the original derivation label so existing plugins keep
// working; every rotation derives from a new label, invalidating the old
// secret immediately once the KV record is updated.
export async function derivedSiteSecret(env: RepairEnv, siteUrl: string, version: number): Promise<string | null> {
  if (!hasMasterSecret(env)) return null;
  return hmacHex(env.REPAIR_SIGNING_SECRET as string, `zaintok-site-secret:v${version}:${siteUrl}`);
}

export async function expectedSiteSecret(env: RepairEnv, siteUrl: string): Promise<string | null> {
  let registered: RegisteredSite | null = null;
  try {
    registered = await getRegisteredSite(env, siteUrl);
  } catch {
    return null; // Corrupt registration record: fail closed, no fallback secret.
  }
  const version = secretVersionOf(registered);

  // Multi-tenant SaaS mode: every registered website gets its own derived
  // secret at its current version, so one site's plugin secret cannot
  // authenticate another site and a rotated-out secret stops working.
  if (hasMasterSecret(env)) {
    return derivedSiteSecret(env, siteUrl, version);
  }
  // A rotated site must never fall back to the legacy shared secret.
  if (registered && version > 1) return null;
  // Legacy single-site test mode for the first Writebench connection.
  if (env.WP_AGENT_SECRET && env.WP_AGENT_SECRET.length >= 32 && env.WP_SITE_URL) {
    try {
      if (normalizeSiteUrl(env.WP_SITE_URL) === siteUrl) return env.WP_AGENT_SECRET;
    } catch { return null; }
  }
  return null;
}

export function requireQueue(env: RepairEnv): KVNamespace {
  if (!env.WP_REPAIR_QUEUE) throw new Error("WP_REPAIR_QUEUE KV binding is not configured.");
  return env.WP_REPAIR_QUEUE;
}

export async function siteKey(siteUrl: string): Promise<string> {
  return (await sha256Hex(siteUrl)).slice(0, 32);
}

export async function jobKey(siteUrl: string, jobId: string): Promise<string> {
  return `job:${await siteKey(siteUrl)}:${jobId}`;
}

export async function saveJob(env: RepairEnv, job: RepairJob): Promise<void> {
  job.updatedAt = new Date().toISOString();
  await requireQueue(env).put(await jobKey(job.siteUrl, job.id), JSON.stringify(job));
}

export async function listJobs(env: RepairEnv, siteUrl: string): Promise<RepairJob[]> {
  const queue = requireQueue(env);
  const prefix = `job:${await siteKey(siteUrl)}:`;
  const listed = await queue.list({ prefix });
  const jobs: RepairJob[] = [];
  for (const key of listed.keys) {
    const raw = await queue.get(key.name);
    if (!raw) continue;
    try { jobs.push(JSON.parse(raw) as RepairJob); } catch { /* Ignore a corrupt record rather than failing the whole queue. */ }
  }
  return jobs.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function getJob(env: RepairEnv, siteUrl: string, jobId: string): Promise<RepairJob | null> {
  const raw = await requireQueue(env).get(await jobKey(siteUrl, jobId));
  if (!raw) return null;
  try { return JSON.parse(raw) as RepairJob; } catch { return null; }
}

export function publicJob(job: RepairJob) {
  const { approvalTokenHash, ...safe } = job;
  return { ...safe, approvalTokenReady: Boolean(approvalTokenHash && !job.approvalTokenUsedAt) };
}

type Snippet = { title: string; description: string } | null;

function snippetOf(value: unknown): Snippet {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.title !== "string" && typeof record.description !== "string") return null;
  return {
    title: typeof record.title === "string" ? record.title : "",
    description: typeof record.description === "string" ? record.description : "",
  };
}

function jobSnippet(job: RepairJob): Snippet {
  return job.title || job.description
    ? { title: job.title || "", description: job.description || "" }
    : null;
}

// Explicit allow-list for repair history. Never expose approval token hashes,
// secrets, signatures or raw plugin payloads. Before/after values are derived
// from the preview result, and for apply/rollback jobs from their linked
// preview job, so existing KV records show complete history without migration.
export function historyJob(job: RepairJob, allJobs: RepairJob[], rolledBackBackupIds: Set<string>) {
  const result = job.result && typeof job.result === "object" ? job.result : {};
  const linkedPreview = job.previewJobId
    ? allJobs.find((candidate) => candidate.id === job.previewJobId)
    : undefined;
  const linkedResult = linkedPreview?.result && typeof linkedPreview.result === "object"
    ? linkedPreview.result
    : {};
  const backupId = (typeof result.backup_id === "string" && result.backup_id) || job.backupId || "";
  const before = snippetOf(result.current) || snippetOf(linkedResult.current);
  const after = snippetOf(result.proposed) || jobSnippet(job) || snippetOf(linkedResult.proposed);
  return {
    id: job.id,
    action: job.action,
    status: job.status,
    target: job.target,
    created_at: job.createdAt,
    updated_at: job.updatedAt,
    completed_at: job.completedAt || null,
    preview_job_id: job.previewJobId || null,
    title: job.title || null,
    description: job.description || null,
    backup_id: backupId || null,
    before,
    after,
    current: snippetOf(result.current),
    proposed: snippetOf(result.proposed),
    message: typeof result.message === "string" ? result.message : null,
    preview: result.preview === true,
    rollback_preview: result.rollback_preview === true,
    applied: result.applied === true,
    rolled_back: result.rolled_back === true,
    verified: result.verified === true,
    already_rolled_back: Boolean(backupId && rolledBackBackupIds.has(backupId)),
  };
}

export function repairHistory(jobs: RepairJob[], limit = 50) {
  const rolledBackBackupIds = new Set<string>();
  for (const job of jobs) {
    if (job.action !== "rollback" || job.status !== "completed") continue;
    const resultBackup = job.result && typeof job.result.backup_id === "string" ? job.result.backup_id : "";
    const backupId = resultBackup || job.backupId || "";
    if (backupId) rolledBackBackupIds.add(backupId);
  }
  return [...jobs]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, Math.max(1, Math.min(50, Math.floor(limit) || 50)))
    .map((job) => historyJob(job, jobs, rolledBackBackupIds));
}

export async function hashApprovalToken(token: string): Promise<string> {
  return sha256Hex(token);
}

export function newApprovalToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function verifyAdmin(request: Request, env: RepairEnv): string | null {
  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) return "Cross-origin request blocked.";
  if (!env.INTEGRATION_ADMIN_KEY) return "INTEGRATION_ADMIN_KEY is not configured on the server.";
  const supplied = request.headers.get("X-Zaintok-Admin-Key") || "";
  if (!constantTimeEqual(supplied, env.INTEGRATION_ADMIN_KEY)) return "Access denied. The private admin key is missing or incorrect.";
  return null;
}
