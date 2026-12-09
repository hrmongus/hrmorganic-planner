"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { generateApiKey } from "@/lib/auth/api-keys";
import { logActivity } from "@/lib/activity";

export type KeyState = { key?: string; error?: string } | null;

export async function createApiKey(_prev: KeyState, formData: FormData): Promise<KeyState> {
  const user = await requireUser();
  const label = String(formData.get("label") ?? "").trim().slice(0, 60) || "Claude Code";
  const { key, hash, prefix } = generateApiKey();
  const { data, error } = await createAdminClient()
    .from("api_keys")
    .insert({ user_id: user.profileId, key_hash: hash, key_prefix: prefix, label })
    .select("id")
    .single();
  if (error) return { error: error.message };
  await logActivity({ userId: user.profileId, source: "web", action: "api_key.create", details: { id: data.id, label } });
  revalidatePath("/settings");
  return { key }; // shown once, never stored in plain text
}

export async function revokeApiKey(formData: FormData) {
  const user = await requireUser();
  const id = String(formData.get("id"));
  const admin = createAdminClient();
  const { data: key } = await admin.from("api_keys").select("user_id").eq("id", id).maybeSingle();
  if (!key) return;
  if (key.user_id !== user.profileId && !user.isOwner) throw new Error("Only the owner can revoke other users' keys");
  await admin.from("api_keys").update({ revoked_at: new Date().toISOString() }).eq("id", id).is("revoked_at", null);
  await logActivity({ userId: user.profileId, source: "web", action: "api_key.revoke", details: { id, owner_of_key: key.user_id } });
  revalidatePath("/settings");
}
