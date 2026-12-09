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

/** Current user with a profile, or null. */
export const getUser = cache(async (): Promise<AppUser | null> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const claims = data?.claims;
  return resolveAppUser(claims?.sub, claims?.email as string | undefined);
});

/** Map an authenticated identity to its profile. No profile row = no access (defense in depth). */
export async function resolveAppUser(
  authId: string | undefined,
  rawEmail: string | undefined,
): Promise<AppUser | null> {
  const email = rawEmail?.trim().toLowerCase();
  if (!authId || !email) return null;

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from("profiles")
    .select("id, email, name, user_id")
    .ilike("email", email)
    .maybeSingle();

  if (!profile) return null;

  if (!profile.user_id) {
    await admin.from("profiles").update({ user_id: authId }).eq("id", profile.id);
  }
  return { profileId: profile.id, authId, email, name: profile.name, isOwner: isOwnerEmail(email) };
}

export async function requireUser(): Promise<AppUser> {
  const user = await getUser();
  if (!user) redirect("/login");
  return user;
}

export async function requireOwner(): Promise<AppUser> {
  const user = await requireUser();
  if (!user.isOwner) redirect("/?error=owner_only");
  return user;
}
