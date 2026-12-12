import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPost, type Platform } from "@/lib/rules";
import { markIdeaPostedIfDone } from "@/lib/idea-progress";
import {
  cancelJob, createJob, findJob, getStatus, MIN_LEAD_MS, retryJob, updateJob, UploadPostError,
  type JobPost, type JobStatus,
} from "@/lib/uploadpost";

// Post lifecycle against Upload-Post. Used by UI server actions, cron and MCP tools.
// Invariants:
//  - status 'ready' → 'scheduled' is claimed atomically BEFORE calling Upload-Post (double clicks can't double-post).
//  - Upload-Post is changed first; the DB follows only on success.
//  - An uncertain create is never retried blindly: we look for the job, else flag it for a human.

export type UpState = {
  state?: "submitting" | "scheduled" | "publishing" | "uncertain" | "done";
  error?: string | null;
  at?: string;
  results?: JobStatus["results"];
};

type Row = {
  id: string; title: string; caption: string; platforms: Platform[]; scheduled_at: string | null;
  status: string; video_url: string | null; video_size_bytes: number | null; video_duration_s: number | null;
  ig_trial: boolean; ig_trial_graduation: "SS_PERFORMANCE" | "MANUAL";
  upload_post_job_id: string | null; upload_post_request_id: string | null; upload_post: UpState;
};
const COLS =
  "id, title, caption, platforms, scheduled_at, status, video_url, video_size_bytes, video_duration_s, ig_trial, ig_trial_graduation, upload_post_job_id, upload_post_request_id, upload_post";

const db = () => createAdminClient();
const now = () => new Date().toISOString();

async function load(id: string): Promise<Row> {
  const { data, error } = await db().from("posts").select(COLS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error("Post not found.");
  return data as unknown as Row;
}

function jobPost(r: Row): JobPost {
  return {
    title: r.title, caption: r.caption, platforms: r.platforms, videoUrl: r.video_url!,
    igTrial: r.ig_trial, igTrialGraduation: r.ig_trial_graduation,
  };
}

async function patchRow(id: string, values: Record<string, unknown>) {
  const { error } = await db().from("posts").update(values).eq("id", id);
  if (error) throw new Error(error.message);
}

/** Schedule a 'ready' post at its scheduled_at, or publish now only when explicitly asked. */
export async function schedulePost(actorId: string, id: string, opts: { publishNow?: boolean } = {}) {
  await scheduleJob(actorId, id, opts);
  await markIdeaPostedIfDone(id);
}

async function scheduleJob(actorId: string, id: string, opts: { publishNow?: boolean }) {
  const r = await load(id);
  if (r.status !== "ready") throw new Error(`Only "ready" posts can be scheduled (this one is ${r.status}).`);
  if (!r.video_url) throw new Error("Upload a video first.");
  if (!r.platforms.length) throw new Error("Pick at least one platform.");
  const errors = checkPost({ title: r.title, caption: r.caption, platforms: r.platforms, sizeBytes: r.video_size_bytes, durationS: r.video_duration_s })
    .filter((i) => i.level === "error");
  if (errors.length) throw new Error(errors.map((e) => e.msg).join(" "));

  const publishNow = opts.publishNow === true;
  if (!publishNow) {
    if (!r.scheduled_at) throw new Error("Set a time first.");
    if (new Date(r.scheduled_at).getTime() < Date.now() + MIN_LEAD_MS) {
      throw new Error("The time must be at least 2 minutes from now.");
    }
  }
  const scheduledAt = publishNow ? now() : r.scheduled_at!;

  // Atomic claim: only one caller can move ready → scheduled.
  const { data: claimed, error: claimErr } = await db()
    .from("posts")
    .update({ status: "scheduled", scheduled_at: scheduledAt, scheduled_by: actorId, upload_post: { state: "submitting", at: now() } })
    .eq("id", id)
    .eq("status", "ready")
    .select("id");
  if (claimErr) throw new Error(claimErr.message);
  if (!claimed?.length) throw new Error("Someone else just changed this post. Reload.");

  try {
    const res = await createJob(jobPost(r), publishNow ? { publishNow: true } : { scheduledAt });
    await patchRow(id, {
      upload_post_job_id: res.jobId,
      upload_post_request_id: res.requestId,
      scheduled_at: res.scheduledDate ?? scheduledAt,
      upload_post: { state: publishNow ? "publishing" : "scheduled", at: now() },
    });
  } catch (e) {
    const err = e as Error;
    if (e instanceof UploadPostError && e.uncertain) {
      // Maybe created. Look for it instead of retrying (no idempotency key on /upload).
      let found: string | null = null;
      if (!publishNow) found = await findJob(jobPost(r), scheduledAt).catch(() => null);
      if (found) {
        await patchRow(id, { upload_post_job_id: found, upload_post: { state: "scheduled", at: now() } });
        return;
      }
      await patchRow(id, { upload_post: { state: "uncertain", error: err.message, at: now() } });
      throw new Error(
        `${err.message} — it may or may not have been scheduled. Check the Upload-Post dashboard before trying again; ` +
          `if it isn't there, use "Mark as not scheduled".`,
      );
    }
    // Definite failure: nothing was created. Back to ready.
    await patchRow(id, { status: "ready", scheduled_by: null, upload_post: { error: err.message, at: now() } });
    throw err;
  }
}

/** Edit a scheduled post's time and/or text. Upload-Post first, then the DB. */
export async function updateScheduled(
  id: string,
  edit: { scheduledAt?: string | null; title?: string; caption?: string; igTrial?: boolean; igTrialGraduation?: "SS_PERFORMANCE" | "MANUAL"; manychatKeyword?: string | null; notes?: string | null },
) {
  const r = await load(id);
  if (r.status !== "scheduled" || !r.upload_post_job_id) throw new Error("This post isn't a pending scheduled post.");
  if (r.scheduled_at && new Date(r.scheduled_at).getTime() < Date.now() + MIN_LEAD_MS) {
    throw new Error("Too late to edit: it publishes within 2 minutes.");
  }
  const next: Row = {
    ...r,
    title: edit.title ?? r.title,
    caption: edit.caption ?? r.caption,
    ig_trial: (edit.igTrial ?? r.ig_trial) && r.platforms.includes("ig"),
    ig_trial_graduation: edit.igTrialGraduation ?? r.ig_trial_graduation,
  };
  const errors = checkPost({ title: next.title, caption: next.caption, platforms: next.platforms, sizeBytes: r.video_size_bytes, durationS: r.video_duration_s })
    .filter((i) => i.level === "error");
  if (errors.length) throw new Error(errors.map((e) => e.msg).join(" "));

  const timeChanged = !!edit.scheduledAt && new Date(edit.scheduledAt).getTime() !== new Date(r.scheduled_at ?? 0).getTime();
  const textChanged =
    next.title !== r.title || next.caption !== r.caption || next.ig_trial !== r.ig_trial || next.ig_trial_graduation !== r.ig_trial_graduation;

  let newTime = r.scheduled_at;
  if (timeChanged || textChanged) {
    const res = await updateJob(r.upload_post_job_id, {
      scheduledAt: timeChanged ? edit.scheduledAt! : undefined,
      post: textChanged ? jobPost(next) : undefined,
    });
    if (timeChanged) newTime = res.scheduled_date ?? edit.scheduledAt!;
  }
  await patchRow(id, {
    title: next.title, caption: next.caption, ig_trial: next.ig_trial, ig_trial_graduation: next.ig_trial_graduation,
    scheduled_at: newTime,
    ...(edit.manychatKeyword !== undefined && { manychat_keyword: edit.manychatKeyword?.trim().toUpperCase() || null }),
    ...(edit.notes !== undefined && { notes: edit.notes?.trim() || null }),
  });
}

/** Cancel at Upload-Post and move back to 'ready' (to change video/platforms, or to drop it). */
export async function unschedulePost(id: string) {
  const r = await load(id);
  if (r.status !== "scheduled") throw new Error("Only scheduled posts can be unscheduled.");
  if (r.upload_post_job_id) {
    try {
      await cancelJob(r.upload_post_job_id);
    } catch (e) {
      if (!(e instanceof UploadPostError && e.status === 404)) throw e;
      // 404: gone from the queue. Either cancelled already or it has started publishing — find out which.
      const st = await getStatus({ jobId: r.upload_post_job_id }).catch(() => null);
      if (st && (st.status !== "pending" || Object.keys(st.results).length)) {
        throw new Error("It has already started publishing; it can't be unscheduled. Refresh status.");
      }
    }
  } else if (r.upload_post?.state !== "uncertain") {
    throw new Error("Publishing now; it can't be unscheduled.");
  }
  await patchRow(id, {
    status: "ready", upload_post_job_id: null, upload_post_request_id: null, scheduled_by: null,
    upload_post: { at: now() },
  });
}

/** Pull the job status and update the post. Returns the new status. */
export async function syncPostStatus(id: string, opts: { includePosted?: boolean } = {}): Promise<string> {
  const r = await load(id);
  // 'posted' is re-checked only to pick up late TikTok post IDs (released after moderation, up to 24 h).
  if (r.status !== "scheduled" && r.status !== "failed" && !(opts.includePosted && r.status === "posted")) return r.status;
  if (!r.upload_post_job_id && !r.upload_post_request_id) return r.status;
  const st = await getStatus({ jobId: r.upload_post_job_id, requestId: r.upload_post_request_id });

  const results = { ...(r.upload_post?.results ?? {}), ...st.results };
  const done = r.platforms.filter((p) => results[p]?.success != null);
  const anyFail = r.platforms.some((p) => results[p]?.success === false);
  const allOk = r.platforms.every((p) => results[p]?.success === true);

  let status = r.status;
  let state: UpState["state"] = r.upload_post?.state;
  if (allOk) { status = "posted"; state = "done"; }
  else if (st.status === "completed" || (anyFail && done.length === r.platforms.length)) { status = anyFail ? "failed" : "posted"; state = "done"; }
  else if (done.length) state = "publishing";

  await patchRow(id, { status, upload_post: { ...r.upload_post, state, results, error: null, synced_at: now() } });
  return status;
}

/** Retry the failed platforms of a failed post (Upload-Post reuses its stored media). */
export async function retryPost(actorId: string, id: string) {
  const r = await load(id);
  if (r.status !== "failed") throw new Error("Only failed posts can be retried.");
  const res = await retryJob({ jobId: r.upload_post_job_id, requestId: r.upload_post_request_id });
  await patchRow(id, {
    status: "scheduled", scheduled_by: actorId,
    ...(res.request_id && !r.upload_post_job_id && { upload_post_request_id: res.request_id }),
    upload_post: { ...r.upload_post, state: "publishing", error: null, at: now() },
  });
}

/** Human resolution of an uncertain create, after checking the Upload-Post dashboard. */
export async function markNotScheduled(id: string) {
  const r = await load(id);
  if (r.status !== "scheduled" || r.upload_post?.state !== "uncertain" || r.upload_post_job_id) {
    throw new Error("Only for posts whose scheduling result was uncertain.");
  }
  await patchRow(id, { status: "ready", scheduled_by: null, upload_post: { at: now() } });
}
