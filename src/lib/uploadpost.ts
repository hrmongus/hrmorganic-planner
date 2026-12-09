import "server-only";
import type { Platform } from "@/lib/rules";

// The only module that talks to Upload-Post. Checked against docs.upload-post.com/openapi.json on 2026-12-09.
// Rules baked in here (see PLAN.md §2):
//  - `title` is the IG/TikTok caption; the YouTube title goes in `youtube_title`.
//  - `scheduled_date` is sent in UTC with "Z"; `timezone` is never sent.
//  - No `scheduled_date` = publish immediately, so createJob refuses unless publishNow is explicit.
//  - POST /upload has no idempotency key: network errors / 5xx are reported as `uncertain`, never retried here.

const BASE = "https://api.upload-post.com/api";
const UP_PLATFORM: Record<Platform, string> = { yt: "youtube", ig: "instagram", tt: "tiktok" };
const FROM_UP: Record<string, Platform> = { youtube: "yt", instagram: "ig", tiktok: "tt" };
export const MIN_LEAD_MS = 2 * 60 * 1000;

export class UploadPostError extends Error {
  constructor(
    message: string,
    public status: number | null,
    /** true = the request may have been applied (network error, timeout, 5xx). Don't blindly retry. */
    public uncertain = false,
    public code?: string,
  ) {
    super(message);
  }
}

function cfg() {
  const key = process.env.UPLOADPOST_API_KEY;
  const user = process.env.UPLOADPOST_PROFILE;
  if (!key || !user) throw new UploadPostError("UPLOADPOST_API_KEY / UPLOADPOST_PROFILE are not set in Vercel.", null);
  return { key, user };
}

/** "private" (default) posts TikTok as only-me and YouTube as private, and refuses Instagram (it has no private mode). */
export function postingMode(): "private" | "public" {
  return process.env.UPLOADPOST_MODE === "public" ? "public" : "private";
}

async function call<T>(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const { key } = cfg();
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      ...init,
      headers: { Authorization: `Apikey ${key}`, ...(init.headers ?? {}) },
      signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
      cache: "no-store",
    });
  } catch (e) {
    throw new UploadPostError(`Upload-Post unreachable: ${(e as Error).message}`, null, true);
  }
  const text = await res.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { message: text.slice(0, 300) };
  }
  if (!res.ok) {
    const msg = String(body.error ?? body.message ?? `HTTP ${res.status}`);
    throw new UploadPostError(`Upload-Post ${res.status}: ${msg}`, res.status, res.status >= 500, body.error_code as string | undefined);
  }
  return body as T;
}

export type JobPost = {
  title: string;
  caption: string;
  platforms: Platform[];
  videoUrl: string;
  igTrial: boolean;
  igTrialGraduation: "SS_PERFORMANCE" | "MANUAL";
};

/** Text + per-platform options, as upload form fields. Shared by create and PATCH so they never drift. */
export function jobFields(p: JobPost): Record<string, string> {
  const priv = postingMode() === "private";
  const f: Record<string, string> = {
    // Default caption (IG + TikTok). YouTube requires a non-empty `title`; youtube_title overrides it there.
    title: p.caption.trim() ? p.caption : p.title,
  };
  if (p.platforms.includes("yt")) {
    f.youtube_title = p.title;
    f.youtube_description = p.caption;
    f.privacyStatus = priv ? "private" : "public";
    f.selfDeclaredMadeForKids = "false";
  }
  if (p.platforms.includes("ig")) {
    f.media_type = "REELS";
    f.share_mode = !p.igTrial
      ? "CUSTOM"
      : p.igTrialGraduation === "MANUAL"
        ? "TRIAL_REELS_DONT_SHARE_TO_FOLLOWERS"
        : "TRIAL_REELS_SHARE_TO_FOLLOWERS_IF_LIKED";
    if (!p.igTrial) f.share_to_feed = "true";
  }
  if (p.platforms.includes("tt")) {
    f.privacy_level = priv ? "SELF_ONLY" : "PUBLIC_TO_EVERYONE";
    f.post_mode = "DIRECT_POST";
    f.disable_duet = "false";
    f.disable_stitch = "false";
    f.disable_comment = "false";
    f.is_aigc = "false";
    f.brand_content_toggle = "false";
    f.brand_organic_toggle = "false";
  }
  return f;
}

export type CreateResult = { jobId: string | null; requestId: string | null; scheduledDate: string | null };

export async function createJob(
  p: JobPost,
  when: { scheduledAt: string; publishNow?: false } | { publishNow: true },
): Promise<CreateResult> {
  const { user } = cfg();
  if (postingMode() === "private" && p.platforms.includes("ig")) {
    throw new UploadPostError("Private test mode: Instagram has no private option. Untick Instagram or set UPLOADPOST_MODE=public.", null);
  }
  const fd = new FormData();
  fd.append("user", user);
  for (const pl of p.platforms) fd.append("platform[]", UP_PLATFORM[pl]);
  fd.append("video", p.videoUrl);
  for (const [k, v] of Object.entries(jobFields(p))) fd.append(k, v);

  if (when.publishNow === true) {
    fd.append("async_upload", "true");
  } else {
    const t = new Date(when.scheduledAt);
    if (Number.isNaN(t.getTime())) throw new UploadPostError("Invalid scheduled time.", null);
    if (t.getTime() < Date.now() + MIN_LEAD_MS) {
      throw new UploadPostError("Scheduled time must be at least 2 minutes in the future (otherwise use Publish now).", null);
    }
    fd.append("scheduled_date", t.toISOString()); // UTC, ends in Z. Never send `timezone`.
  }

  const r = await call<{ job_id?: string; request_id?: string; scheduled_date?: string; pending_approval?: boolean }>("/upload", {
    method: "POST",
    body: fd,
    timeoutMs: 120_000,
  });
  if (r.pending_approval) throw new UploadPostError("Upload-Post put this post into approval instead of scheduling it.", 202);
  const res = { jobId: r.job_id ?? null, requestId: r.request_id ?? null, scheduledDate: r.scheduled_date ?? null };
  if (!res.jobId && !res.requestId) throw new UploadPostError("Upload-Post accepted the post but returned no job id.", 200, true);
  return res;
}

export type ScheduledJob = { job_id: string; scheduled_date: string; title?: string; profile_username?: string };

export async function listScheduled(): Promise<ScheduledJob[]> {
  const r = await call<{ scheduled_posts?: ScheduledJob[] }>("/uploadposts/schedule");
  return r.scheduled_posts ?? [];
}

/** After an uncertain create: find a pending job with our exact time and caption. */
export async function findJob(p: JobPost, scheduledAt: string): Promise<string | null> {
  const want = new Date(scheduledAt).getTime();
  const title = jobFields(p).title.trim();
  const hit = (await listScheduled()).find(
    (j) => Math.abs(new Date(j.scheduled_date).getTime() - want) < 60_000 && (j.title ?? "").trim() === title,
  );
  return hit?.job_id ?? null;
}

/** PATCH a pending job. Media, profile and platforms can't change here. 409 = too late (≤60 s or already picked up). */
export async function updateJob(jobId: string, patch: { scheduledAt?: string; post?: JobPost }) {
  const body: Record<string, unknown> = {};
  if (patch.scheduledAt) {
    const t = new Date(patch.scheduledAt);
    if (t.getTime() < Date.now() + MIN_LEAD_MS) throw new UploadPostError("New time must be at least 2 minutes in the future.", null);
    body.scheduled_date = t.toISOString();
  }
  if (patch.post) {
    const { title, ...rest } = jobFields(patch.post);
    body.title = title; // applies to every platform; youtube_title below overrides it on YouTube
    body.fields = rest;
  }
  try {
    return await call<{ scheduled_date?: string }>(`/uploadposts/schedule/${encodeURIComponent(jobId)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (e) {
    if (e instanceof UploadPostError && e.status === 409) {
      throw new UploadPostError("Too late to edit: it's publishing now or within 60 seconds.", 409);
    }
    throw e;
  }
}

export async function cancelJob(jobId: string) {
  return call(`/uploadposts/schedule/${encodeURIComponent(jobId)}`, { method: "DELETE" });
}

export type PlatformResult = {
  success: boolean | null;
  message: string | null;
  postId: string | null;
  url: string | null;
  at: string | null;
};
export type JobStatus = {
  status: "pending" | "in_progress" | "completed" | "unknown";
  results: Partial<Record<Platform, PlatformResult>>;
};

export async function getStatus(ids: { jobId?: string | null; requestId?: string | null }): Promise<JobStatus> {
  const q = ids.jobId ? `job_id=${encodeURIComponent(ids.jobId)}` : `request_id=${encodeURIComponent(ids.requestId ?? "")}`;
  const r = await call<{
    status?: string;
    results?: { platform: string; success?: boolean; message?: string; platform_post_id?: string | null; post_url?: string | null; upload_timestamp?: string }[];
  }>(`/uploadposts/status?${q}`);
  const results: JobStatus["results"] = {};
  for (const x of r.results ?? []) {
    const p = FROM_UP[x.platform];
    if (!p) continue;
    results[p] = {
      success: x.success ?? null,
      message: x.message ?? null,
      postId: x.platform_post_id ?? null,
      url: x.post_url ?? null,
      at: x.upload_timestamp ?? null,
    };
  }
  const s = r.status;
  return { status: s === "pending" || s === "in_progress" || s === "completed" ? s : "unknown", results };
}

export async function retryJob(ids: { jobId?: string | null; requestId?: string | null }) {
  return call<{ request_id?: string }>("/uploadposts/posts/retry", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ids.jobId ? { job_id: ids.jobId } : { request_id: ids.requestId }),
  });
}

/** Live view count, or null if the platform doesn't report one. Never returns a made-up 0. */
export async function postViews(platform: Platform, platformPostId: string): Promise<number | null> {
  const { user } = cfg();
  const q = new URLSearchParams({ platform_post_id: platformPostId, platform: UP_PLATFORM[platform], user });
  const r = await call<{
    platforms?: Record<string, { post_metrics?: Record<string, unknown>; primary_impressions_field?: string }>;
  }>(`/uploadposts/post-analytics?${q}`);
  const m = r.platforms?.[UP_PLATFORM[platform]] ?? Object.values(r.platforms ?? {})[0];
  if (!m?.post_metrics) return null;
  for (const key of [m.primary_impressions_field, "views", "view_count", "video_views", "plays"]) {
    if (!key) continue;
    const v = m.post_metrics[key];
    const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    if (Number.isFinite(n)) return n;
  }
  return null;
}
