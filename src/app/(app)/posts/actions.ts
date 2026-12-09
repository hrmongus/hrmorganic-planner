"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { deletePost, savePost, type PostInput } from "@/lib/posts";

export async function savePostAction(input: PostInput, id?: string): Promise<{ error?: string; id?: string }> {
  const user = await requireUser();
  try {
    const savedId = await savePost(user.profileId, input, id);
    revalidatePath("/");
    return { id: savedId };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function deletePostAction(id: string) {
  await requireUser();
  await deletePost(id);
  revalidatePath("/");
  redirect("/");
}
