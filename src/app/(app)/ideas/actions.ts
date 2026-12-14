"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { IDEA_BUCKET, IDEA_STATUSES, IDEA_TEMPLATE, versionOf, type IdeaStatus } from "@/lib/ideas";

export async function createIdeaAction(formData: FormData) {
  const user = await requireUser();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return;
  const { data, error } = await createAdminClient()
    .from("ideas").insert({ name, body: IDEA_TEMPLATE, created_by: user.profileId }).select("id").single();
  if (error) redirect(`/ideas?error=${encodeURIComponent(error.message)}`);
  revalidatePath("/ideas");
  redirect(`/ideas/${data.id}`);
}

export async function updateIdeaAction(id: string, patch: { name?: string; status?: IdeaStatus; body?: string }): Promise<{ error?: string }> {
  await requireUser();
  const row: Record<string, string> = {};
  if (patch.name !== undefined) {
    if (!patch.name.trim()) return { error: "Name can't be empty." };
    row.name = patch.name.trim();
  }
  if (patch.status !== undefined) {
    if (!IDEA_STATUSES.includes(patch.status)) return { error: "Unknown status." };
    row.status = patch.status;
  }
  if (patch.body !== undefined) row.body = patch.body;
  const { error } = await createAdminClient().from("ideas").update(row).eq("id", id);
  if (error) return { error: error.message };
  revalidatePath("/ideas");
  return {};
}

export async function deleteIdeaAction(id: string) {
  await requireUser();
  const admin = createAdminClient();
  const { data: files } = await admin.storage.from(IDEA_BUCKET).list(id, { limit: 1000 });
  if (files?.length) await admin.storage.from(IDEA_BUCKET).remove(files.map((f) => `${id}/${f.name}`));
  const { error } = await admin.from("ideas").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/ideas");
  redirect("/ideas");
}

/**
 * Approved idea → posts. One post per final version (v1, v2, ...), each with its own copy of the
 * video, so titles, captions and times can differ. Re-running only adds versions that have no post yet.
 * No final versions: falls back to one new post linked to the idea.
 */
export async function schedulePostsFromIdeaAction(ideaId: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const admin = createAdminClient();
  const [{ data: idea }, { data: objs }] = await Promise.all([
    admin.from("ideas").select("id, name").eq("id", ideaId).maybeSingle(),
    admin.storage.from(IDEA_BUCKET).list(ideaId, { limit: 1000 }),
  ]);
  if (!idea) return { error: "Idea not found." };
  const finals = (objs ?? []).filter((o) => o.id).map((o) => ({ o, v: versionOf(o.name) }))
    .filter((x): x is { o: (typeof x)["o"]; v: NonNullable<(typeof x)["v"]> } => x.v?.kind === "final")
    .sort((a, b) => a.v.n - b.v.n);
  if (!finals.length) redirect(`/posts/new?idea=${ideaId}`);

  const { data: existing, error: exErr } = await admin.from("posts").select("id, idea_version").eq("idea_id", ideaId);
  if (exErr) return { error: `${exErr.message} (run the copywriter + idea versions migrations in Supabase)` };
  const byVersion = new Map((existing ?? []).map((p) => [p.idea_version as string, p.id as string]));

  let firstId: string | null = null;
  for (const { o, v } of finals) {
    const label = `v${v.n}`;
    let id = byVersion.get(label) ?? null;
    if (!id) {
      const path = `${new Date().getUTCFullYear()}/${crypto.randomUUID()}/${v.base}`;
      const { error: cpErr } = await admin.storage.from(IDEA_BUCKET).copy(`${ideaId}/${o.name}`, path, { destinationBucket: "videos" });
      if (cpErr) return { error: `Couldn't copy ${o.name}: ${cpErr.message}` };
      const { data: row, error: insErr } = await admin.from("posts").insert({
        title: idea.name.slice(0, 100), caption: "", status: "idea", created_by: user.profileId,
        idea_id: ideaId, idea_version: label,
        video_url: admin.storage.from("videos").getPublicUrl(path).data.publicUrl, video_path: path,
        video_size_bytes: Number(o.metadata?.size ?? 0) || null,
      }).select("id").single();
      if (insErr) return { error: insErr.message };
      id = row.id as string;
    }
    firstId ??= id;
  }
  revalidatePath("/");
  redirect(`/posts/${firstId}`);
}

export type Feedback = { id: string; body: string; created_at: string; author: string | null; mine: boolean; done?: { file: string | null } | null };

export async function addFeedbackAction(ideaId: string, body: string): Promise<{ error?: string; item?: Feedback }> {
  const user = await requireUser();
  const text = body.trim();
  if (!text) return { error: "Write something first." };
  const { data, error } = await createAdminClient()
    .from("idea_feedback").insert({ idea_id: ideaId, author: user.profileId, body: text }).select("id, body, created_at").single();
  if (error) return { error: /idea_feedback/.test(error.message) ? "Run the idea_feedback migration in Supabase first." : error.message };
  return { item: { ...data, author: user.name, mine: true } };
}

export async function deleteFeedbackAction(id: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const { error } = await createAdminClient().from("idea_feedback").delete().eq("id", id).eq("author", user.profileId);
  return error ? { error: error.message } : {};
}

export async function setAssigneeAction(ideaId: string, profileId: string | null): Promise<{ error?: string }> {
  await requireUser();
  const { error } = await createAdminClient().from("ideas").update({ assignee: profileId }).eq("id", ideaId);
  if (error) return { error: /assignee/.test(error.message) ? "Run the idea_assignee migration in Supabase first." : error.message };
  revalidatePath("/ideas");
  return {};
}
