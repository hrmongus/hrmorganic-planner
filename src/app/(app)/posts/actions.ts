"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { deletePost, savePost, type PostInput } from "@/lib/posts";
import {
  markNotScheduled, retryPost, schedulePost, syncPostStatus, unschedulePost, updateScheduled,
} from "@/lib/scheduling";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateCopy, loadIdeaScript } from "@/lib/copywriter";
import { IDEA_BUCKET } from "@/lib/ideas";

type Result = { error?: string; id?: string };

async function run(fn: () => Promise<string | void>, id?: string): Promise<Result> {
  try {
    const out = await fn();
    revalidatePath("/");
    if (id) revalidatePath(`/posts/${id}`);
    return { id: typeof out === "string" ? out : id };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function savePostAction(input: PostInput, id?: string): Promise<Result> {
  const user = await requireUser();
  return run(() => savePost(user.profileId, input, id), id);
}

/** Save edits as "ready", then schedule (or publish now, only when explicitly confirmed in the UI). */
export async function scheduleAction(input: PostInput, id: string | undefined, publishNow: boolean): Promise<Result> {
  const user = await requireUser();
  let postId = id;
  try {
    postId = await savePost(user.profileId, { ...input, status: "ready" }, id);
    await schedulePost(user.profileId, postId, { publishNow });
  } catch (e) {
    revalidatePath("/");
    return { error: (e as Error).message, id: postId };
  }
  revalidatePath("/");
  return { id: postId };
}

export async function updateScheduledAction(id: string, edit: Parameters<typeof updateScheduled>[1]): Promise<Result> {
  await requireUser();
  return run(() => updateScheduled(id, edit), id);
}

export async function unscheduleAction(id: string): Promise<Result> {
  await requireUser();
  return run(() => unschedulePost(id), id);
}

export async function refreshStatusAction(id: string): Promise<Result> {
  await requireUser();
  return run(async () => { await syncPostStatus(id); }, id);
}

export async function retryAction(id: string): Promise<Result> {
  const user = await requireUser();
  return run(() => retryPost(user.profileId, id), id);
}

export async function markNotScheduledAction(id: string): Promise<Result> {
  await requireUser();
  return run(() => markNotScheduled(id), id);
}

export async function deletePostAction(id: string) {
  await requireUser();
  await deletePost(id);
  revalidatePath("/");
  redirect("/");
}

/** AI draft of 3 titles + a caption, from the linked idea's script (or the post's notes). */
export async function generateCopyAction(p: {
  ideaId: string | null; postId?: string; notes: string; keyword: string | null; extra: string | null;
  version?: string | null; versionCount?: number;
  currentTitle: string; currentCaption: string;
}): Promise<{ error?: string; titles?: string[]; caption?: string }> {
  await requireUser();
  try {
    const idea = p.ideaId ? await loadIdeaScript(p.ideaId) : null;
    const script = [idea?.body ?? "", p.notes ? `Notes: ${p.notes}` : ""].filter((s) => s.trim()).join("\n\n");
    const out = await generateCopy({
      name: idea?.name ?? p.currentTitle ?? "", script, keyword: p.keyword, extra: p.extra?.trim() || null,
      currentTitle: p.currentTitle, currentCaption: p.currentCaption, postId: p.postId,
      version: p.version ?? null, versionCount: p.versionCount ?? 0,
    });
    return out;
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** Server-side copy of an idea's video into the public `videos` bucket, so the post can use it without re-uploading. */
export async function pickIdeaVideoAction(ideaId: string, fileName: string): Promise<{ error?: string; url?: string; path?: string; sizeBytes?: number }> {
  await requireUser();
  if (fileName.includes("/") || !/^[0-9a-f-]{36}$/i.test(ideaId)) return { error: "Bad file." };
  const admin = createAdminClient();
  const path = `${new Date().getUTCFullYear()}/${crypto.randomUUID()}/${fileName.replace(/[^\w.\-]+/g, "_").slice(-80)}`;
  const { error } = await admin.storage.from(IDEA_BUCKET).copy(`${ideaId}/${fileName}`, path, { destinationBucket: "videos" });
  if (error) return { error: `Couldn't copy the video: ${error.message}` };
  const { data: list } = await admin.storage.from("videos").list(path.split("/").slice(0, 2).join("/"));
  const size = Number(list?.[0]?.metadata?.size ?? 0);
  return { url: admin.storage.from("videos").getPublicUrl(path).data.publicUrl, path, sizeBytes: size };
}
