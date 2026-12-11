"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { IDEA_BUCKET, IDEA_STATUSES, IDEA_TEMPLATE, type IdeaStatus } from "@/lib/ideas";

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
