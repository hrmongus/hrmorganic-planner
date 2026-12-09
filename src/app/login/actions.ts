"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { resolveAppUser } from "@/lib/auth/user";
import { logActivity } from "@/lib/activity";

export type LoginState = { error: string } | null;

export async function signIn(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const password = String(formData.get("password") ?? "");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error || !data.user) return { error: "Wrong email or password." };

  const user = await resolveAppUser(data.user.id, data.user.email);
  if (!user) {
    await supabase.auth.signOut();
    return { error: "This account has no access." };
  }
  await logActivity({ userId: user.profileId, source: "web", action: "auth.login" });
  redirect("/");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
}
