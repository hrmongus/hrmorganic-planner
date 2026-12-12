import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { IDEA_BUCKET, versionOf } from "@/lib/ideas";

/**
 * After a post is scheduled: if every final version of its idea now has a scheduled (or published) post,
 * move the idea to "posted". An idea without final versions counts as done once one of its posts is scheduled.
 * Best effort: never throws, so scheduling itself is never affected.
 */
export async function markIdeaPostedIfDone(postId: string) {
  try {
    const admin = createAdminClient();
    const { data: post } = await admin.from("posts").select("idea_id").eq("id", postId).maybeSingle();
    const ideaId = (post as { idea_id?: string | null } | null)?.idea_id;
    if (!ideaId) return;
    const [{ data: files }, { data: posts }] = await Promise.all([
      admin.storage.from(IDEA_BUCKET).list(ideaId, { limit: 1000 }),
      admin.from("posts").select("idea_version, status").eq("idea_id", ideaId),
    ]);
    const finals = (files ?? []).flatMap((f) => { const v = f.id ? versionOf(f.name) : null; return v?.kind === "final" ? [`v${v.n}`] : []; });
    const live = (posts ?? []).filter((p) => p.status === "scheduled" || p.status === "posted");
    const done = finals.length
      ? finals.every((v) => live.some((p) => p.idea_version === v))
      : live.length > 0;
    if (done) await admin.from("ideas").update({ status: "posted" }).eq("id", ideaId).neq("status", "posted");
  } catch {
    // Missing migration or a storage hiccup: leave the idea as it is.
  }
}
