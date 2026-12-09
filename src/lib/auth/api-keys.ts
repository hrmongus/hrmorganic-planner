import "server-only";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * MCP auth. Keys live in the env var MCP_KEYS as comma-separated "key:email" pairs, e.g.
 *   MCP_KEYS=hrm_abc...:you@example.com,hrm_def...:victoria@example.com
 * Generate a key with:  openssl rand -base64 32 | tr -d '=+/' | sed 's/^/hrm_/'
 * Revoke = remove it from the env var and redeploy.
 */
function parseKeys(): { key: string; email: string }[] {
  return (process.env.MCP_KEYS ?? "")
    .split(",")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const i = pair.lastIndexOf(":");
      return { key: pair.slice(0, i), email: pair.slice(i + 1).toLowerCase() };
    })
    .filter((k) => k.key.length >= 24 && k.email.includes("@"));
}

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** Resolve `Authorization: Bearer <key>` to a profile, or null. */
export async function verifyApiKey(authHeader: string | null) {
  const token = authHeader?.match(/^Bearer\s+(\S+)$/)?.[1];
  if (!token) return null;
  const match = parseKeys().find((k) => safeEqual(k.key, token));
  if (!match) return null;
  const { data } = await createAdminClient()
    .from("profiles")
    .select("id, email, name")
    .ilike("email", match.email)
    .maybeSingle();
  return data ? { profileId: data.id as string, email: data.email as string, name: data.name as string } : null;
}
