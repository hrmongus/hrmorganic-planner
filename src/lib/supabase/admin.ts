import "server-only";
import { createClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";

/**
 * Secret-key client: bypasses RLS. Use only after an explicit authorization check
 * (owner routes, MCP after API-key verification, cron after CRON_SECRET check).
 */
export function createAdminClient() {
  return createClient(env.supabaseUrl(), env.supabaseSecretKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
