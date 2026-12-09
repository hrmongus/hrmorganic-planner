import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { PLATFORMS, type Platform } from "@/lib/rules";
import { syncPostStatus, type UpState } from "@/lib/scheduling";
import { postViews } from "@/lib/uploadpost";

const DAY = 86_400_000;

/** Hourly: due scheduled posts, failed posts from the last 3 days, and posted ones still missing a TikTok ID (≤48 h). */
export async function syncStatuses() {
  const admin = createAdminClient();
  const now = Date.now();
  const { data, error } = await admin
    .from("posts")
    .select("id, status, scheduled_at, platforms, upload_post")
    .in("status", ["scheduled", "failed", "posted"])
    .lte("scheduled_at", new Date(now + 5 * 60_000).toISOString())
    .gte("scheduled_at", new Date(now - 3 * DAY).toISOString());
  if (error) throw new Error(error.message);

  const out: Record<string, string> = {};
  for (const p of data ?? []) {
    const up = (p.upload_post ?? {}) as UpState;
    if (p.status === "posted") {
      const missingId = (p.platforms as Platform[]).some((pl) => up.results?.[pl]?.success && !up.results?.[pl]?.postId);
      if (!missingId || now - new Date(p.scheduled_at!).getTime() > 2 * DAY) continue;
    }
    try {
      out[p.id] = await syncPostStatus(p.id, { includePosted: p.status === "posted" });
    } catch (e) {
      out[p.id] = `error: ${(e as Error).message}`;
    }
  }
  return out;
}

/**
 * Every 6 h: live views for posted platforms that have a platform post ID.
 * Posts ≤ 90 days old every run; older ones at most weekly. Max 90 Upload-Post calls per run
 * (their limit is 100 per 5 min). Missing value = null, never 0.
 */
export async function syncViews() {
  const admin = createAdminClient();
  const now = Date.now();
  const { data, error } = await admin
    .from("posts")
    .select("id, platforms, scheduled_at, upload_post, views, views_synced_at")
    .in("status", ["posted", "failed"])
    .not("scheduled_at", "is", null)
    .order("views_synced_at", { ascending: true, nullsFirst: true });
  if (error) throw new Error(error.message);

  let calls = 0;
  const summary = { posts: 0, calls: 0, errors: [] as string[] };
  for (const p of data ?? []) {
    const age = now - new Date(p.scheduled_at!).getTime();
    const last = p.views_synced_at ? now - new Date(p.views_synced_at).getTime() : Infinity;
    if (age > 90 * DAY && last < 7 * DAY) continue;
    const up = (p.upload_post ?? {}) as UpState;
    const targets = (p.platforms as Platform[]).filter((pl) => PLATFORMS.includes(pl) && up.results?.[pl]?.success && up.results?.[pl]?.postId);
    if (!targets.length) continue;
    if (calls + targets.length > 90) break;

    const views: Record<string, number | null> = { ...(p.views ?? {}) };
    const capturedAt = new Date().toISOString();
    const rows: { post_id: string; platform: Platform; views: number | null; captured_at: string }[] = [];
    for (const pl of targets) {
      calls++;
      try {
        const v = await postViews(pl, up.results![pl]!.postId!);
        views[pl] = v;
        rows.push({ post_id: p.id, platform: pl, views: v, captured_at: capturedAt });
      } catch (e) {
        summary.errors.push(`${p.id}/${pl}: ${(e as Error).message}`);
      }
    }
    if (rows.length) {
      const { error: mErr } = await admin.from("metrics").insert(rows);
      if (mErr) summary.errors.push(`${p.id}: ${mErr.message}`);
      await admin.from("posts").update({ views, views_synced_at: capturedAt }).eq("id", p.id);
      summary.posts++;
    }
  }
  summary.calls = calls;
  return summary;
}
