import {
  getJob, json, listJobs, normalizeSiteUrl, requireQueue, saveJob, siteKey,
  verifyAgentRequest, type RepairEnv,
} from "../../../_lib/repair-queue";

type QueueBody = {
  site_url?: string;
  action?: string;
  job_id?: string;
  result?: Record<string, unknown> | null;
};

export const onRequestPost = async ({ request, env }: { request: Request; env: RepairEnv }) => {
  let body: QueueBody;
  try { body = await request.json() as QueueBody; }
  catch { return json({ ok: false, error: "Invalid request body." }, 400); }

  const action = typeof body.action === "string" ? body.action : "";
  const jobId = typeof body.job_id === "string" ? body.job_id : "";
  if (!["heartbeat", "status", "poll", "ack"].includes(action)) {
    return json({ ok: false, error: "Unsupported queue action." }, 400);
  }

  let siteUrl: string;
  try { siteUrl = normalizeSiteUrl(body.site_url); }
  catch (error) { return json({ ok: false, error: error instanceof Error ? error.message : "Invalid site_url." }, 400); }

  const authError = await verifyAgentRequest(request, env, siteUrl, action, jobId);
  if (authError) return json({ ok: false, error: authError }, 401);

  try {
    const queue = requireQueue(env);

    if (action === "heartbeat") {
      const status = {
        siteUrl,
        lastSeenAt: new Date().toISOString(),
        pluginStatus: body.result && typeof body.result === "object" ? body.result : {},
      };
      await queue.put(`site:${await siteKey(siteUrl)}`, JSON.stringify(status));
      return json({ ok: true, message: "Signed WordPress status received.", lastSeenAt: status.lastSeenAt });
    }

    if (action === "status") {
      const jobs = await listJobs(env, siteUrl);
      const counts = { queued: 0, claimed: 0, completed: 0, failed: 0 };
      for (const job of jobs) counts[job.status]++;
      return json({ ok: true, counts });
    }

    if (action === "poll") {
      const jobs = await listJobs(env, siteUrl);
      const next = jobs.find((job) => job.status === "queued");
      if (!next) return json({ ok: true, job: null });
      next.status = "claimed";
      next.claimedAt = new Date().toISOString();
      await saveJob(env, next);
      return json({
        ok: true,
        job: {
          id: next.id,
          action: next.action,
          target: next.target,
          title: next.title || "",
          description: next.description || "",
          backup_id: next.backupId || "",
        },
      });
    }

    // ack
    if (!jobId) return json({ ok: false, error: "job_id is required for ack." }, 400);
    const job = await getJob(env, siteUrl, jobId);
    if (!job) return json({ ok: false, error: "Queued job was not found." }, 404);
    if (job.status === "completed" || job.status === "failed") {
      return json({ ok: true, message: "Job result was already recorded.", status: job.status, job_id: job.id });
    }
    const result = body.result && typeof body.result === "object" ? body.result : {};
    job.result = result;
    job.status = result.ok === true ? "completed" : "failed";
    job.completedAt = new Date().toISOString();
    await saveJob(env, job);
    return json({
      ok: true,
      message: job.status === "completed" ? "Repair job result recorded." : "Repair job failure recorded.",
      status: job.status,
      job_id: job.id,
      action: job.action,
      preview: result.preview === true,
      rollback_preview: result.rollback_preview === true,
      applied: result.applied === true,
      rolled_back: result.rolled_back === true,
      verified: result.verified === true,
      backup_id: typeof result.backup_id === "string" ? result.backup_id : "",
    });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Repair queue failed." }, 503);
  }
};
