import {
  clearSessionCookie, createSession, getSessionUser, getUsage, getUserByEmail, hashPassword,
  json, normalizeEmail, publicUser, randomHex, rateLimit, requireKv, sameOrigin,
  sessionCookie, sessionTokenFromRequest, sha256Hex, verifyPassword, type SaasEnv, type UserRecord,
} from "../_lib/auth";

type Ctx = { request: Request; env: SaasEnv };

export const onRequestGet = async ({ request, env }: Ctx) => {
  try {
    const user = await getSessionUser(request, env);
    if (!user) return json({ ok: false, error: "Not signed in." }, 401);
    const usage = await getUsage(requireKv(env), user);
    return json({ ok: true, user: publicUser(user), usage });
  } catch {
    return json({ ok: false, error: "Account service is unavailable." }, 503);
  }
};

export const onRequestPost = async ({ request, env }: Ctx) => {
  if (!sameOrigin(request)) return json({ ok: false, error: "Cross-origin requests are not allowed." }, 403);
  let kv;
  try { kv = requireKv(env); } catch { return json({ ok: false, error: "Account storage is not configured on the server." }, 503); }
  let body: any;
  try { body = await request.json(); } catch { return json({ ok: false, error: "Invalid request." }, 400); }
  const action = body?.action;

  try {
    if (action === "signup") {
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 80) : "";
      if (!name) return json({ ok: false, error: "Your name is required." }, 400);
      let email: string;
      try { email = normalizeEmail(body.email); } catch (e) { return json({ ok: false, error: (e as Error).message }, 400); }
      if (typeof body.password !== "string" || body.password.length < 10) {
        return json({ ok: false, error: "Password must be at least 10 characters." }, 400);
      }
      if (!(await rateLimit(kv, "signup", await sha256Hex(email)))) {
        return json({ ok: false, error: "Too many attempts. Please wait 15 minutes and try again." }, 429);
      }
      if (await getUserByEmail(kv, email)) {
        return json({ ok: false, error: "An account with this email already exists. Please sign in." }, 409);
      }
      const user: UserRecord = {
        id: randomHex(16), name, email, plan: "free",
        createdAt: new Date().toISOString(), password: await hashPassword(body.password),
      };
      await kv.put(`user:${user.id}`, JSON.stringify(user));
      await kv.put(`user-email:${await sha256Hex(email)}`, user.id);
      const token = await createSession(kv, user.id);
      return json({ ok: true, user: publicUser(user), usage: await getUsage(kv, user) }, 201, { "Set-Cookie": sessionCookie(token) });
    }

    if (action === "login") {
      let email: string;
      try { email = normalizeEmail(body.email); } catch { return json({ ok: false, error: "Email or password is incorrect." }, 401); }
      if (!(await rateLimit(kv, "login", await sha256Hex(email)))) {
        return json({ ok: false, error: "Too many attempts. Please wait 15 minutes and try again." }, 429);
      }
      const user = await getUserByEmail(kv, email);
      // Generic error either way; still run a hash for unknown emails is
      // skipped for simplicity, the message never reveals which part failed.
      if (!user || typeof body.password !== "string" || !(await verifyPassword(body.password, user.password))) {
        return json({ ok: false, error: "Email or password is incorrect." }, 401);
      }
      const token = await createSession(kv, user.id);
      return json({ ok: true, user: publicUser(user), usage: await getUsage(kv, user) }, 200, { "Set-Cookie": sessionCookie(token) });
    }

    if (action === "logout") {
      const token = sessionTokenFromRequest(request);
      if (token) await kv.delete(`session:${await sha256Hex(token)}`);
      return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() });
    }

    return json({ ok: false, error: "Unknown action." }, 400);
  } catch {
    return json({ ok: false, error: "Account service is unavailable. Please try again." }, 503);
  }
};
