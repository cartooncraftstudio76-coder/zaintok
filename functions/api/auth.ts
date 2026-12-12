import {
  clearSessionCookie, consumeAuthToken, createSession, emailConfigured, getSessionUser, getUsage,
  getUserByEmail, getUserById, hashPassword, issuePasswordResetEmail, issueVerificationEmail,
  json, normalizeEmail, publicUser, randomHex, rateLimit, requireKv, sameOrigin, saveUser,
  sessionCookie, sessionTokenFromRequest, sha256Hex, verifyPassword, type SaasEnv, type UserRecord,
} from "../_lib/auth";

type Ctx = { request: Request; env: SaasEnv };

export const onRequestGet = async ({ request, env }: Ctx) => {
  try {
    const user = await getSessionUser(request, env);
    if (!user) return json({ ok: false, error: "Not signed in." }, 401);
    const usage = await getUsage(requireKv(env), user);
    return json({ ok: true, user: publicUser(user), usage, emailConfigured: emailConfigured(env) });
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
        emailVerifiedAt: null, sessionVersion: 0,
      };
      await saveUser(kv, user);
      await kv.put(`user-email:${await sha256Hex(email)}`, user.id);
      // Verification never blocks the account; if email sending is not
      // configured by the admin, the UI says so plainly.
      const mail = await issueVerificationEmail(kv, env, user);
      const token = await createSession(kv, user.id, user.sessionVersion);
      return json({
        ok: true, user: publicUser(user), usage: await getUsage(kv, user),
        emailConfigured: mail.configured, verificationEmailSent: mail.sent,
      }, 201, { "Set-Cookie": sessionCookie(token) });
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
      const token = await createSession(kv, user.id, user.sessionVersion || 0);
      return json({ ok: true, user: publicUser(user), usage: await getUsage(kv, user), emailConfigured: emailConfigured(env) }, 200, { "Set-Cookie": sessionCookie(token) });
    }

    if (action === "verify-email") {
      const userId = await consumeAuthToken(kv, "verify-email", body.token);
      const user = userId ? await getUserById(kv, userId) : null;
      if (!user) return json({ ok: false, error: "This verification link is invalid or has expired. Sign in and request a new one." }, 400);
      if (!user.emailVerifiedAt) {
        user.emailVerifiedAt = new Date().toISOString();
        await saveUser(kv, user);
      }
      return json({ ok: true, message: "Email verified. Thank you.", user: publicUser(user) });
    }

    if (action === "resend-verification") {
      const user = await getSessionUser(request, env);
      if (!user) return json({ ok: false, error: "Please sign in first." }, 401);
      if (user.emailVerifiedAt) return json({ ok: true, message: "Your email is already verified.", emailConfigured: emailConfigured(env) });
      if (!(await rateLimit(kv, "resend-verification", user.id, 5))) {
        return json({ ok: false, error: "Too many verification emails requested. Please wait 15 minutes." }, 429);
      }
      const mail = await issueVerificationEmail(kv, env, user);
      return json({
        ok: true, emailConfigured: mail.configured, verificationEmailSent: mail.sent,
        message: mail.sent
          ? "Verification email sent. Check your inbox."
          : "Email sending is not configured by the admin yet, so no verification email could be sent. Your account still works.",
      });
    }

    if (action === "forgot-password") {
      // Always the same generic response: never reveals whether an account exists.
      const generic = {
        ok: true, emailConfigured: emailConfigured(env),
        message: "If an account exists for that email, a password reset link has been sent.",
      };
      let email: string;
      try { email = normalizeEmail(body.email); } catch { return json(generic); }
      if (!(await rateLimit(kv, "forgot-password", await sha256Hex(email), 5))) return json(generic);
      const user = await getUserByEmail(kv, email);
      if (user) await issuePasswordResetEmail(kv, env, user);
      return json(generic);
    }

    if (action === "reset-password") {
      if (typeof body.password !== "string" || body.password.length < 10) {
        return json({ ok: false, error: "Password must be at least 10 characters." }, 400);
      }
      const userId = await consumeAuthToken(kv, "reset-password", body.token);
      const user = userId ? await getUserById(kv, userId) : null;
      if (!user) return json({ ok: false, error: "This reset link is invalid or has expired. Request a new one." }, 400);
      user.password = await hashPassword(body.password);
      user.sessionVersion = (user.sessionVersion || 0) + 1; // sign out everywhere
      if (!user.emailVerifiedAt) user.emailVerifiedAt = new Date().toISOString();
      await saveUser(kv, user);
      return json(
        { ok: true, message: "Password reset. Please sign in with your new password." },
        200, { "Set-Cookie": clearSessionCookie() });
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
