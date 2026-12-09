"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { deletePost, savePost, type PostInput } from "@/lib/posts";
import {
  markNotScheduled, retryPost, schedulePost, syncPostStatus, unschedulePost, updateScheduled,
} from "@/lib/scheduling";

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
