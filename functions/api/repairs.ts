import {
  canonicalHandshakeEndpoint, constantTimeEqual, derivedSiteSecret, expectedSiteSecret, getJob,
  getRegisteredSite, hashApprovalToken, json, listJobs, newApprovalToken, normalizeSiteUrl,
  publicJob, repairHistory, requireQueue, saveJob, saveRegisteredSite, secretVersionOf, siteKey, verifyAdmin,
  type RepairEnv, type RepairJob,
} from "../_lib/repair-queue";

type RepairBody = {
  action?: string;
  site_url?: string;
  target?: string;
  title?: string;
  description?: string;
  backup_id?: string;
  job_id?: string;
  approval_token?: string;
  limit?: number;
};

function validTarget(siteUrl: string, value: unknown): string {
  if (typeof value !== "string" || value.length > 2048) throw new Error("A valid target URL is required.");
  const target = new URL(value.trim());
  const site = new URL(siteUrl);
  if (target.protocol !== "https:" || target.host !== site.host || target.username || target.password) {
    throw new Error("Target must be an HTTPS URL on the connected WordPress site.");
  }
  target.hash = "";
  return target.toString();
}

function validSnippet(title: unknown, description: unknown) {
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  const cleanDescription = typeof description === "string" ? description.trim() : "";
  if (cleanTitle.length < 10 || cleanTitle.length > 70) throw new Error("SEO title must be 10-70 characters.");
  if (cleanDescription.length < 50 || cleanDescription.length > 180) throw new Error("SEO description must be 50-180 characters.");
  return { title: cleanTitle, description: cleanDescription };
}

async function createJob(env: RepairEnv, job: Omit<RepairJob, "id" | "status" | "createdAt" | "updatedAt">) {
  const now = new Date().toISOString();
  const created: RepairJob = { ...job, id: crypto.randomUUID(), status: "queued", createdAt: now, updatedAt: now, result: null };
  await saveJob(env, created);
  return created;
}

export const onRequestPost = async ({ request, env }: { request: Request; env: RepairEnv }) => {
  const adminError = verifyAdmin(request, env);
  if (adminError) return json({ ok: false, error: adminError }, adminError.startsWith("Cross-origin") ? 403 : 401);

  let body: RepairBody;
  try { body = await request.json() as RepairBody; }
  catch { return json({ ok: false, error: "Invalid request body." }, 400); }

  try {
    requireQueue(env);
    const siteUrl = normalizeSiteUrl(body.site_url || env.WP_SITE_URL || "");
    const action = body.action || "";

    if (action === "register-site") {
      const existing = await getRegisteredSite(env, siteUrl);
      const secretVersion = secretVersionOf(existing);
      const secret = await expectedSiteSecret(env, siteUrl);
      if (!secret) return json({ ok: false, error: "Set REPAIR_SIGNING_SECRET (32+ characters) for multi-site mode, or the legacy WP_AGENT_SECRET + WP_SITE_URL pair for the first test site." }, 503);
      // Re-registering must preserve the current secret version, otherwise it
      // would silently resurrect a rotated-out secret.
      if (!existing) {
        await saveRegisteredSite(env, {
          siteUrl, registeredAt: new Date().toISOString(), platform: "wordpress", secretVersion: 1,
        });
      }
      return json({
        ok: true,
        site_url: siteUrl,
        handshake_endpoint: canonicalHandshakeEndpoint(env),
        site_secret: secret,
        secret_version: secretVersion,
        message: "Site registered. Paste this site secret into the Zaintok plugin on that website only. Do not share it with another website.",
      });
    }

    if (action === "rotate-site-secret") {
      const existing = await getRegisteredSite(env, siteUrl);
      if (!existing) {
        return json({ ok: false, error: "This website is not registered yet. Register the website first, then rotate its secret." }, 404);
      }
      const secretVersion = secretVersionOf(existing) + 1;
      const secret = await derivedSiteSecret(env, siteUrl, secretVersion);
      if (!secret) {
        return json({ ok: false, error: "Secret rotation requires REPAIR_SIGNING_SECRET (32+ characters) on the server." }, 503);
      }
      const rotated: typeof existing = {
        ...existing, siteUrl, secretVersion, secretRotatedAt: new Date().toISOString(),
      };
      await saveRegisteredSite(env, rotated);
      return json({
        ok: true,
        site_url: siteUrl,
        handshake_endpoint: canonicalHandshakeEndpoint(env),
        site_secret: secret,
        secret_version: secretVersion,
        message: "Site secret rotated. The old secret no longer works. Paste this new secret into the Zaintok plugin on that website now, then test the connection. Do not share it.",
      });
    }

    if (action === "status") {
      const jobs = await listJobs(env, siteUrl);
      const counts = { queued: 0, claimed: 0, completed: 0, failed: 0 };
      for (const job of jobs) counts[job.status]++;
      const rawSite = await requireQueue(env).get(`site:${await siteKey(siteUrl)}`);
      let siteStatus: unknown = null;
      try { siteStatus = rawSite ? JSON.parse(rawSite) : null; } catch { siteStatus = null; }
      return json({ ok: true, site_url: siteUrl, counts, siteStatus, jobs: jobs.slice(-20).reverse().map(publicJob) });
    }

    if (action === "history" || action === "list-jobs") {
      const jobs = await listJobs(env, siteUrl);
      const history = repairHistory(jobs, typeof body.limit === "number" ? body.limit : 50);
      return json({ ok: true, site_url: siteUrl, jobs: history, history });
    }

    if (action === "create-preview" || action === "create-rollback-preview") {
      const target = validTarget(siteUrl, body.target);
      if (action === "create-preview") {
        const snippet = validSnippet(body.title, body.description);
        const job = await createJob(env, { siteUrl, action: "preview", target, ...snippet });
        return json({ ok: true, message: "Preview job queued. Run Sync now in WordPress or wait for the queue worker.", job: publicJob(job) });
      }
      const backupId = typeof body.backup_id === "string" ? body.backup_id.trim() : "";
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(backupId)) {
        return json({ ok: false, error: "A valid backup_id is required for rollback preview." }, 400);
      }
      const job = await createJob(env, { siteUrl, action: "rollback-preview", target, backupId });
      return json({ ok: true, message: "Rollback preview job queued.", job: publicJob(job) });
    }

    if (action === "job") {
      const job = await getJob(env, siteUrl, body.job_id || "");
      if (!job) return json({ ok: false, error: "Repair job was not found." }, 404);
      return json({ ok: true, job: publicJob(job) });
    }

    if (action === "approval-token") {
      const job = await getJob(env, siteUrl, body.job_id || "");
      if (!job) return json({ ok: false, error: "Preview job was not found." }, 404);
      const isPreview = (job.action === "preview" && job.result?.preview === true) ||
        (job.action === "rollback-preview" && job.result?.rollback_preview === true);
      if (job.status !== "completed" || !isPreview) {
        return json({ ok: false, error: "Approval token is available only after a successful preview." }, 409);
      }
      const token = newApprovalToken();
      job.approvalTokenHash = await hashApprovalToken(token);
      job.approvalTokenExpiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
      delete job.approvalTokenUsedAt;
      await saveJob(env, job);
      return json({ ok: true, approval_token: token, expires_at: job.approvalTokenExpiresAt, job: publicJob(job) });
    }

    if (action === "approve") {
      const preview = await getJob(env, siteUrl, body.job_id || "");
      if (!preview) return json({ ok: false, error: "Preview job was not found." }, 404);
      const isPreview = (preview.action === "preview" && preview.result?.preview === true) ||
        (preview.action === "rollback-preview" && preview.result?.rollback_preview === true);
      if (preview.status !== "completed" || !isPreview) return json({ ok: false, error: "Only a successful preview can be approved." }, 409);
      if (!preview.approvalTokenHash || preview.approvalTokenUsedAt) return json({ ok: false, error: "Approval token is missing or already used." }, 409);
      if (!preview.approvalTokenExpiresAt || Date.now() > Date.parse(preview.approvalTokenExpiresAt)) {
        return json({ ok: false, error: "Approval token has expired. Request a new token." }, 409);
      }
      const suppliedHash = await hashApprovalToken(body.approval_token || "");
      if (!constantTimeEqual(suppliedHash, preview.approvalTokenHash)) return json({ ok: false, error: "Approval token does not match this preview." }, 403);

      preview.approvalTokenUsedAt = new Date().toISOString();
      await saveJob(env, preview);
      const job = preview.action === "preview"
        ? await createJob(env, {
            siteUrl, action: "apply", target: preview.target, title: preview.title,
            description: preview.description, previewJobId: preview.id,
          })
        : await createJob(env, {
            siteUrl, action: "rollback", target: preview.target, backupId: preview.backupId,
            previewJobId: preview.id,
          });
      return json({ ok: true, message: "Approved job queued. Run Sync now in WordPress or wait for the queue worker.", job: publicJob(job) });
    }

    return json({ ok: false, error: "Unsupported repair action." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Repair request failed.";
    return json({ ok: false, error: message }, message.includes("KV binding") ? 503 : 400);
  }
};
