// Zaintok SaaS foundation (Phase 1): accounts, sessions, websites, usage.
// Storage: the existing WP_REPAIR_QUEUE KV binding with namespaced keys, so
// Phase 1 needs no new Cloudflare binding. KV is eventually consistent, so
// counters/limits are best-effort (see README) — migrate to D1 for billing.

export interface SaasKV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string }): Promise<{ keys: { name: string }[] }>;
}
export interface SaasEnv {
  WP_REPAIR_QUEUE?: SaasKV;
  // Phase 3 (all optional; features stay honestly disabled until set):
  RESEND_API_KEY?: string; EMAIL_FROM?: string;
  STRIPE_SECRET_KEY?: string; STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_PRO?: string; STRIPE_PRICE_BUSINESS?: string;
  // Paddle Billing (primary for Oman/Pakistan seller; merchant of record):
  PADDLE_CLIENT_TOKEN?: string; PADDLE_API_KEY?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  PADDLE_PRICE_PRO?: string; PADDLE_PRICE_BUSINESS?: string;
  PADDLE_ENV?: string; // "sandbox" | "live" (default live)
  PUBLIC_APP_URL?: string;
}

export type PlanId = "free" | "pro" | "business";
export const PLANS: Record<PlanId, { label: string; websites: number; crawlsPerMonth: number; maxPagesPerCrawl: number }> = {
  free: { label: "Free", websites: 1, crawlsPerMonth: 10, maxPagesPerCrawl: 50 },
  // Paid limits; checkout only works when Paddle (preferred) or Stripe env vars are configured.
  pro: { label: "Pro", websites: 5, crawlsPerMonth: 100, maxPagesPerCrawl: 50 },
  business: { label: "Business", websites: 20, crawlsPerMonth: 500, maxPagesPerCrawl: 50 },
};

export interface UserRecord {
  id: string; name: string; email: string; plan: PlanId; createdAt: string;
  password: { algo: "PBKDF2-SHA256"; iterations: number; salt: string; hash: string };
  // Phase 3 optional fields; absent on pre-Phase-3 records (never blocks them).
  emailVerifiedAt?: string | null;
  sessionVersion?: number;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  paddleCustomerId?: string;
  paddleSubscriptionId?: string;
}
export interface WebsiteRecord {
  id: string; userId: string; url: string; name: string; createdAt: string;
  verificationToken: string; verifiedAt: string | null;
}

export const SESSION_COOKIE = "zaintok_session";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const PBKDF2_ITERATIONS = 100_000;

export function json(data: unknown, status = 200, extraHeaders: Record<string, string> = {}) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...extraHeaders } });
}
export function requireKv(env: SaasEnv): SaasKV {
  if (!env.WP_REPAIR_QUEUE) throw new Error("Account storage is not configured on the server.");
  return env.WP_REPAIR_QUEUE;
}
// Mutating browser requests must be same-origin (CSRF defence alongside
// SameSite=Lax cookies). Non-browser clients must send a matching Origin.
export function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  try { return new URL(origin).origin === new URL(request.url).origin; } catch { return false; }
}

const enc = new TextEncoder();
function toHex(buf: ArrayBuffer | Uint8Array): string {
  return [...new Uint8Array(buf as ArrayBuffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function fromHex(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
export async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", enc.encode(value)));
}
export function randomHex(bytes = 32): string {
  return toHex(crypto.getRandomValues(new Uint8Array(bytes)));
}
export function constantTimeEqual(a: string, b: string): boolean {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function pbkdf2(password: string, saltHex: string, iterations: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex) as BufferSource, iterations }, key, 256);
  return toHex(bits);
}
export async function hashPassword(password: string) {
  const salt = randomHex(16);
  return { algo: "PBKDF2-SHA256" as const, iterations: PBKDF2_ITERATIONS, salt, hash: await pbkdf2(password, salt, PBKDF2_ITERATIONS) };
}
export async function verifyPassword(password: string, stored: UserRecord["password"]): Promise<boolean> {
  return constantTimeEqual(await pbkdf2(password, stored.salt, stored.iterations), stored.hash);
}

export function normalizeEmail(value: unknown): string {
  if (typeof value !== "string") throw new Error("A valid email address is required.");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new Error("A valid email address is required.");
  return email;
}

// Basic fixed-window rate limit. Returns false when the limit is exceeded.
// KV eventual consistency means this is a brake, not a hard guarantee.
export async function rateLimit(kv: SaasKV, action: string, identityHash: string, limit = 10, windowSeconds = 900): Promise<boolean> {
  const window = Math.floor(Date.now() / (windowSeconds * 1000));
  const key = `ratelimit:${action}:${identityHash}:${window}`;
  const count = Number((await kv.get(key)) || "0");
  if (count >= limit) return false;
  await kv.put(key, String(count + 1), { expirationTtl: windowSeconds * 2 });
  return true;
}

export async function getUserByEmail(kv: SaasKV, email: string): Promise<UserRecord | null> {
  const id = await kv.get(`user-email:${await sha256Hex(email)}`);
  if (!id) return null;
  const raw = await kv.get(`user:${id}`);
  return raw ? (JSON.parse(raw) as UserRecord) : null;
}
export function publicUser(user: UserRecord) {
  return {
    id: user.id, name: user.name, email: user.email, plan: user.plan, createdAt: user.createdAt,
    emailVerified: Boolean(user.emailVerifiedAt), emailVerifiedAt: user.emailVerifiedAt || null,
  };
}
export async function saveUser(kv: SaasKV, user: UserRecord): Promise<void> {
  await kv.put(`user:${user.id}`, JSON.stringify(user));
}
export async function getUserById(kv: SaasKV, id: string): Promise<UserRecord | null> {
  const raw = await kv.get(`user:${id}`);
  return raw ? (JSON.parse(raw) as UserRecord) : null;
}
export function publicAppUrl(env: SaasEnv): string {
  const configured = typeof env.PUBLIC_APP_URL === "string" ? env.PUBLIC_APP_URL.trim() : "";
  if (configured) {
    try {
      const url = new URL(configured);
      if (url.protocol === "https:") return url.origin;
    } catch { /* fall through to production default */ }
  }
  return "https://zaintok.pages.dev";
}

export async function createSession(kv: SaasKV, userId: string, sessionVersion = 0): Promise<string> {
  const token = randomHex(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
  await kv.put(`session:${await sha256Hex(token)}`, JSON.stringify({ userId, expiresAt, sessionVersion }), { expirationTtl: SESSION_TTL_SECONDS });
  return token;
}
export function sessionCookie(token: string): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}`;
}
export function clearSessionCookie(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
export function sessionTokenFromRequest(request: Request): string | null {
  const cookie = request.headers.get("Cookie") || "";
  for (const part of cookie.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE && rest.join("=")) return rest.join("=");
  }
  return null;
}
export async function getSessionUser(request: Request, env: SaasEnv): Promise<UserRecord | null> {
  const token = sessionTokenFromRequest(request);
  if (!token || !env.WP_REPAIR_QUEUE) return null;
  const raw = await env.WP_REPAIR_QUEUE.get(`session:${await sha256Hex(token)}`);
  if (!raw) return null;
  const session = JSON.parse(raw) as { userId: string; expiresAt: string; sessionVersion?: number };
  if (new Date(session.expiresAt).getTime() <= Date.now()) return null;
  const userRaw = await env.WP_REPAIR_QUEUE.get(`user:${session.userId}`);
  if (!userRaw) return null;
  const user = JSON.parse(userRaw) as UserRecord;
  // Password reset bumps sessionVersion, invalidating every older session.
  // Legacy sessions/users without a version count as 0, so they keep working.
  if ((session.sessionVersion || 0) !== (user.sessionVersion || 0)) return null;
  return user;
}

// ---- Email verification / password reset tokens (Phase 3) ----
// Raw tokens only ever travel in the emailed link; KV stores SHA-256 hashes.
export type AuthTokenKind = "verify-email" | "reset-password";
export async function createAuthToken(kv: SaasKV, kind: AuthTokenKind, userId: string, ttlSeconds: number): Promise<string> {
  const token = randomHex(32);
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
  await kv.put(`authtoken:${kind}:${await sha256Hex(token)}`, JSON.stringify({ userId, expiresAt }), { expirationTtl: ttlSeconds });
  return token;
}
// Single-use: the record is deleted on first presentation, valid or expired.
export async function consumeAuthToken(kv: SaasKV, kind: AuthTokenKind, token: unknown): Promise<string | null> {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  const key = `authtoken:${kind}:${await sha256Hex(token)}`;
  const raw = await kv.get(key);
  if (!raw) return null;
  await kv.delete(key);
  try {
    const record = JSON.parse(raw) as { userId: string; expiresAt: string };
    if (new Date(record.expiresAt).getTime() <= Date.now()) return null;
    return record.userId || null;
  } catch { return null; }
}

export function emailConfigured(env: SaasEnv): boolean {
  return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
}
// Sends via Resend when configured. Never throws and never fakes success:
// returns sent=false when email is not configured or the provider fails.
export async function sendEmail(env: SaasEnv, to: string, subject: string, text: string): Promise<{ configured: boolean; sent: boolean }> {
  if (!emailConfigured(env)) return { configured: false, sent: false };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }),
    });
    return { configured: true, sent: response.ok };
  } catch {
    return { configured: true, sent: false };
  }
}
export async function issueVerificationEmail(kv: SaasKV, env: SaasEnv, user: UserRecord) {
  const token = await createAuthToken(kv, "verify-email", user.id, 24 * 60 * 60);
  const link = `${publicAppUrl(env)}/?verify_token=${token}`;
  return sendEmail(env, user.email, "Verify your Zaintok email",
    `Hi ${user.name},\n\nConfirm this email address for your Zaintok account:\n${link}\n\nThis link expires in 24 hours. If you did not create a Zaintok account, ignore this email.`);
}
export async function issuePasswordResetEmail(kv: SaasKV, env: SaasEnv, user: UserRecord) {
  const token = await createAuthToken(kv, "reset-password", user.id, 60 * 60);
  const link = `${publicAppUrl(env)}/?reset_token=${token}`;
  return sendEmail(env, user.email, "Reset your Zaintok password",
    `Hi ${user.name},\n\nReset your Zaintok password:\n${link}\n\nThis link expires in 1 hour and can be used once. If you did not request this, ignore this email — your password stays unchanged.`);
}

// ---- Usage ----
export function usageMonth(date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}
export async function getUsage(kv: SaasKV, user: UserRecord) {
  const month = usageMonth();
  const crawls = Number((await kv.get(`usage:${user.id}:${month}`)) || "0");
  const limits = PLANS[user.plan] || PLANS.free;
  return { month, crawls, limits: { websites: limits.websites, crawlsPerMonth: limits.crawlsPerMonth, maxPagesPerCrawl: limits.maxPagesPerCrawl } };
}
// Returns an error message when the monthly crawl limit is reached.
export async function recordCrawlUsage(kv: SaasKV, user: UserRecord): Promise<string | null> {
  const usage = await getUsage(kv, user);
  if (usage.crawls >= usage.limits.crawlsPerMonth) {
    return `Your ${PLANS[user.plan].label} plan includes ${usage.limits.crawlsPerMonth} crawls per month and this month's limit is reached.`;
  }
  await kv.put(`usage:${user.id}:${usage.month}`, String(usage.crawls + 1), { expirationTtl: 70 * 24 * 60 * 60 });
  return null;
}

// ---- Websites ----
export async function listWebsites(kv: SaasKV, userId: string): Promise<WebsiteRecord[]> {
  const { keys } = await kv.list({ prefix: `website:${userId}:` });
  const sites: WebsiteRecord[] = [];
  for (const key of keys) {
    const raw = await kv.get(key.name);
    if (raw) sites.push(JSON.parse(raw) as WebsiteRecord);
  }
  return sites.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}
export function publicWebsite(site: WebsiteRecord) {
  return {
    id: site.id, url: site.url, name: site.name, createdAt: site.createdAt,
    verified: Boolean(site.verifiedAt), verifiedAt: site.verifiedAt,
    verificationToken: site.verificationToken,
    verificationMetaTag: `<meta name="zaintok-verification" content="${site.verificationToken}">`,
    verificationFilePath: "/.well-known/zaintok-verification.txt",
  };
}

// ---- Crawl history / reports lite ----
export interface CrawlHistoryEntry {
  id: string; url: string; scannedAt: string; pagesCrawled: number;
  warnings: number; errors: number; seoScore: number | null;
  geoScore: number | null; aeoScore: number | null;
}
const CRAWL_HISTORY_CAP = 20;
export async function listCrawlHistory(kv: SaasKV, userId: string): Promise<CrawlHistoryEntry[]> {
  const { keys } = await kv.list({ prefix: `crawl-history:${userId}:` });
  const entries: CrawlHistoryEntry[] = [];
  for (const key of keys) {
    const raw = await kv.get(key.name);
    if (!raw) continue;
    try { entries.push(JSON.parse(raw) as CrawlHistoryEntry); } catch { /* skip corrupt */ }
  }
  return entries.sort((a, b) => b.scannedAt.localeCompare(a.scannedAt));
}
// Best-effort: history must never break a crawl. Keeps latest 20 per user.
export async function saveCrawlHistory(kv: SaasKV, userId: string, entry: Omit<CrawlHistoryEntry, "id">): Promise<void> {
  const id = `${Date.parse(entry.scannedAt) || Date.now()}-${randomHex(6)}`;
  await kv.put(`crawl-history:${userId}:${id}`, JSON.stringify({ ...entry, id }));
  const all = await listCrawlHistory(kv, userId);
  for (const old of all.slice(CRAWL_HISTORY_CAP)) {
    await kv.delete(`crawl-history:${userId}:${old.id}`);
  }
}
