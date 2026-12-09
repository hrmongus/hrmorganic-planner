import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

export type ActorSource = "web" | "mcp" | "cron" | "webhook";

/** Append-only audit trail. Every mutating action calls this. Never throws into the caller. */
export async function logActivity(entry: {
  userId: string | null;
  source: ActorSource;
  action: string;
  postId?: string | null;
  details?: Record<string, unknown>;
}) {
  const { error } = await createAdminClient().from("activity_log").insert({
    user_id: entry.userId,
    source: entry.source,
    action: entry.action,
    post_id: entry.postId ?? null,
    details: entry.details ?? {},
  });
  if (error) console.error("activity_log insert failed", error);
}
