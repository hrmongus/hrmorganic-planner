"use server";

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { isOwnerEmail } from "@/lib/auth/user";

export type LoginState = { ok: boolean; message: string } | null;

const GENERIC = "If this email is on the allowlist, a login link is on its way.";

export async function sendMagicLink(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, message: "Enter a valid email." };

  const admin = createAdminClient();
  const { data: profile } = await admin.from("profiles").select("id").ilike("email", email).maybeSingle();
  // Same answer whether or not the email is allowed: don't reveal the allowlist.
  if (!profile && !isOwnerEmail(email)) return { ok: true, message: GENERIC };

  // Public signups are disabled in Supabase, so allowlisted users are created here (idempotent).
  const { error: createErr } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (createErr && !/already|registered|exists/i.test(createErr.message)) {
    console.error("createUser failed", createErr);
    return { ok: false, message: "Could not send the link. Try again." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: `${env.siteUrl()}/auth/callback` },
  });
  if (error) {
    console.error("signInWithOtp failed", error);
    return { ok: false, message: error.message };
  }
  return { ok: true, message: GENERIC };
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
}
