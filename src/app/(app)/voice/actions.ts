"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { STYLE_KEY } from "@/lib/copywriter";

export async function saveStyleAction(value: string): Promise<{ error?: string }> {
  const user = await requireUser();
  const { error } = await createAdminClient().from("settings")
    .upsert({ key: STYLE_KEY, value, updated_by: user.profileId, updated_at: new Date().toISOString() });
  if (error) return { error: /settings/.test(error.message) ? `${error.message} (run the copywriter migration in Supabase)` : error.message };
  revalidatePath("/voice");
  return {};
}
