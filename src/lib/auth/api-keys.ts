import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

export function generateApiKey() {
  const key = `hrm_${randomBytes(32).toString("base64url")}`;
  return { key, hash: hashApiKey(key), prefix: key.slice(0, 8) };
}

export function hashApiKey(key: string) {
  return createHash("sha256").update(key).digest("hex");
}

/** Resolve `Authorization: Bearer <key>` to an allowlisted profile, or null. */
export async function verifyApiKey(authHeader: string | null) {
  const m = authHeader?.match(/^Bearer\s+(hrm_[A-Za-z0-9_-]{20,})$/);
  if (!m) return null;
  const admin = createAdminClient();
  const { data } = await admin
    .from("api_keys")
    .select("id, user_id, revoked_at, profiles!inner(id, email, name)")
    .eq("key_hash", hashApiKey(m[1]))
    .maybeSingle();
  if (!data || data.revoked_at) return null;
  // Profile removed from allowlist → cascade deletes keys, but double-check anyway.
  const profile = Array.isArray(data.profiles) ? data.profiles[0] : data.profiles;
  if (!profile) return null;
  await admin.from("api_keys").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return { profileId: profile.id as string, email: profile.email as string, name: profile.name as string };
}
