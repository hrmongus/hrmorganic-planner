import "server-only";
import { redirect } from "next/navigation";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";

export type AppUser = { profileId: string; authId: string; email: string; name: string; isOwner: boolean };

export function isOwnerEmail(email: string | null | undefined) {
  return !!email && email.trim().toLowerCase() === env.ownerEmail();
}

/**
 * Current allowlisted user, or null. The owner is bootstrapped into `profiles`
 * on first login so the allowlist is never empty.
 */
export const getUser = cache(async (): Promise<AppUser | null> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  return resolveAppUser(claims?.sub, claims?.email as string | undefined);
});

/** Map an authenticated identity to an allowlisted profile (bootstrapping the owner). */
export async function resolveAppUser(
  authId: string | undefined,
  rawEmail: string | undefined,
): Promise<AppUser | null> {
  const email = rawEmail?.trim().toLowerCase();
  if (!authId || !email) return null;

  const admin = createAdminClient();
  let { data: profile } = await admin
    .from("profiles")
    .select("id, email, name, user_id")
    .ilike("email", email)
    .maybeSingle();

  if (!profile && isOwnerEmail(email)) {
    const { data: created, error } = await admin
      .from("profiles")
      .insert({ email, name: email.split("@")[0], user_id: authId })
      .select("id, email, name, user_id")
      .single();
    if (error) throw error;
    profile = created;
  }
  if (!profile) return null;

  if (!profile.user_id) {
    await admin.from("profiles").update({ user_id: authId }).eq("id", profile.id);
  }
  return { profileId: profile.id, authId, email, name: profile.name, isOwner: isOwnerEmail(email) };
}

export async function requireUser(): Promise<AppUser> {
  const user = await getUser();
  if (!user) redirect("/login?error=not_allowed");
  return user;
}

export async function requireOwner(): Promise<AppUser> {
  const user = await requireUser();
  if (!user.isOwner) redirect("/?error=owner_only");
  return user;
}
