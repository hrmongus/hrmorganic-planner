import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { checkPost, PLATFORMS, type Platform } from "@/lib/rules";

export type PostInput = {
  title: string;
  caption: string;
  platforms: Platform[];
  scheduledAt: string | null; // UTC ISO; a planned time, NOT a schedule (scheduling is a separate action)
  status: "idea" | "ready";
  igTrial: boolean;
  igTrialGraduation: "SS_PERFORMANCE" | "MANUAL";
  manychatKeyword: string | null;
  notes: string | null;
  /** Set once, when a post is created from an approved idea. Needs the copywriter migration. */
  ideaId?: string | null;
  video?: { url: string; path: string; sizeBytes: number; width: number | null; height: number | null; durationS: number | null } | null;
};

export const POST_COLUMNS =
  "id, title, caption, platforms, scheduled_at, status, ig_trial, ig_trial_graduation, manychat_keyword, notes, video_url, video_path, video_size_bytes, video_width, video_height, video_duration_s, views, upload_post, created_by, scheduled_by, created_at";

export function normalizeInput(raw: PostInput): PostInput {
  const platforms = [...new Set(raw.platforms)].filter((p): p is Platform => (PLATFORMS as readonly string[]).includes(p));
  return {
    ...raw,
    title: raw.title.trim(),
    caption: raw.caption,
    platforms,
    igTrial: raw.igTrial && platforms.includes("ig"),
    manychatKeyword: raw.manychatKeyword?.trim().toUpperCase() || null,
    notes: raw.notes?.trim() || null,
  };
}

/** Create or update an unscheduled post (idea/ready). Scheduled posts change only via scheduling actions. */
export async function savePost(actorId: string, raw: PostInput, id?: string) {
  const input = normalizeInput(raw);
  const admin = createAdminClient();

  if (id) {
    const { data: existing } = await admin.from("posts").select("status").eq("id", id).maybeSingle();
    if (!existing) throw new Error("Post not found");
    if (existing.status !== "idea" && existing.status !== "ready") {
      throw new Error(`This post is ${existing.status}; change it through reschedule/cancel instead.`);
    }
  }

  const hardErrors = checkPost({
    title: input.title, caption: input.caption, platforms: input.platforms,
    sizeBytes: input.video?.sizeBytes, durationS: input.video?.durationS,
  }).filter((i) => i.level === "error");
  // Only block "ready" posts on hard errors; ideas can be incomplete.
  if (input.status === "ready" && hardErrors.length) throw new Error(hardErrors.map((e) => e.msg).join(" "));

  const row = {
    title: input.title,
    caption: input.caption,
    platforms: input.platforms,
    scheduled_at: input.scheduledAt,
    status: input.status,
    ig_trial: input.igTrial,
    ig_trial_graduation: input.igTrialGraduation,
    manychat_keyword: input.manychatKeyword,
    notes: input.notes,
    upload_post: {}, // clears a stale scheduling error
    ...(input.video !== undefined && {
      video_url: input.video?.url ?? null,
      video_path: input.video?.path ?? null,
      video_size_bytes: input.video?.sizeBytes ?? null,
      video_width: input.video?.width ?? null,
      video_height: input.video?.height ?? null,
      video_duration_s: input.video?.durationS ?? null,
    }),
  };

  const q = id
    ? admin.from("posts").update(row).eq("id", id)
    : admin.from("posts").insert({ ...row, created_by: actorId, ...(input.ideaId ? { idea_id: input.ideaId } : {}) });
  const { data, error } = await q.select("id").single();
  if (error) throw new Error(error.message);
  return data.id as string;
}

export async function deletePost(id: string) {
  const admin = createAdminClient();
  const { data: post } = await admin.from("posts").select("status, video_path").eq("id", id).maybeSingle();
  if (!post) return;
  if (post.status === "scheduled") throw new Error("Cancel the schedule first.");
  const { error } = await admin.from("posts").delete().eq("id", id);
  if (error) throw new Error(error.message);
  if (post.video_path) await admin.storage.from("videos").remove([post.video_path]);
}
