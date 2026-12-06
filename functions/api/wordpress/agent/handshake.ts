type Env = { WP_AGENT_SECRET?: string };
type Context = { request: Request; env: Env };

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export const onRequestPost = async ({ request, env }: Context) => {
  if (request.headers.get("Origin")) return json({ error: "Browser-origin requests are not accepted." }, 403);
  const secret = env.WP_AGENT_SECRET?.trim() || "";
  if (secret.length < 32) return json({ error: "Secure WordPress agent handshake is not configured on Zaintok." }, 503);

  // Compare a one-way key fingerprint first so we can distinguish a mismatched
  // shared secret from a canonical-message/signature bug without exposing the secret.
  const suppliedKeyId = request.headers.get("X-Zaintok-Key-Id") || "";
  const secretDigest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret)));
  const expectedKeyId = Array.from(secretDigest, byte => byte.toString(16).padStart(2, "0")).join("").slice(0, 24);
  if (suppliedKeyId !== expectedKeyId) {
    return json({ error: "Signing secret mismatch: WordPress and this Zaintok deployment are not using the same WP_AGENT_SECRET." }, 401);
  }

  const timestamp = request.headers.get("X-Zaintok-Timestamp") || "";
  const signature = request.headers.get("X-Zaintok-Signature") || "";
  if (!/^\d{10,13}$/.test(timestamp) || !/^[a-f0-9]{64}$/i.test(signature)) {
    return json({ error: "Missing or invalid handshake authentication headers." }, 401);
  }
  const millis = timestamp.length === 10 ? Number(timestamp) * 1000 : Number(timestamp);
  if (!Number.isFinite(millis) || Math.abs(Date.now() - millis) > 5 * 60 * 1000) {
    return json({ error: "Handshake timestamp expired. Retry from WordPress." }, 401);
  }

  let body: { site_url?: unknown };
  try { body = await request.json() as { site_url?: unknown }; }
  catch { return json({ error: "Invalid JSON body." }, 400); }
  let site: URL;
  try { site = new URL(typeof body.site_url === "string" ? body.site_url : ""); }
  catch { return json({ error: "A valid site URL is required." }, 400); }
  if (site.protocol !== "https:" || site.username || site.password || site.port || site.pathname !== "/" || site.search || site.hash) {
    return json({ error: "Site URL must be an HTTPS origin without credentials, path, query or custom port." }, 400);
  }

  const message = timestamp + "\\n" + site.origin.toLowerCase();
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message)));
  const expected = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  let mismatch = expected.length ^ signature.length;
  for (let i = 0; i < Math.max(expected.length, signature.length); i++) mismatch |= (expected.charCodeAt(i) || 0) ^ (signature.toLowerCase().charCodeAt(i) || 0);
  if (mismatch !== 0) return json({ error: "Handshake signature rejected." }, 401);

  return json({
    ok: true,
    platform: "wordpress-agent",
    message: "Authenticated outbound connection received. No website content was read or changed.",
    site: site.origin,
    capabilities: { handshake: true, queued_repairs: Boolean(env.WP_REPAIR_QUEUE && env.WP_AGENT_SECRET) }
  });
};
