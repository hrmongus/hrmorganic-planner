"use server";

import { revalidatePath } from "next/cache";
import { requireOwner, requireUser } from "@/lib/auth/user";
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

export async function addAllowedUser(formData: FormData) {
  const owner = await requireOwner();
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const name = String(formData.get("name") ?? "").trim() || email.split("@")[0];
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("Invalid email");
  const { error } = await createAdminClient().from("profiles").insert({ email, name });
  if (error && !/duplicate/i.test(error.message)) throw error;
  await logActivity({ userId: owner.profileId, source: "web", action: "user.add", details: { email } });
  revalidatePath("/settings");
}

export async function removeAllowedUser(formData: FormData) {
  const owner = await requireOwner();
  const id = String(formData.get("id"));
  if (id === owner.profileId) throw new Error("The owner can't remove themselves");
  const admin = createAdminClient();
  const { data: p } = await admin.from("profiles").select("email, user_id").eq("id", id).maybeSingle();
  if (!p) return;
  // Deleting the profile cascades their API keys; also delete the auth user so sessions die.
  await admin.from("profiles").delete().eq("id", id);
  if (p.user_id) await admin.auth.admin.deleteUser(p.user_id);
  await logActivity({ userId: owner.profileId, source: "web", action: "user.remove", details: { email: p.email } });
  revalidatePath("/settings");
}
