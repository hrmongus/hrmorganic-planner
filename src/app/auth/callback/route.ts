import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { resolveAppUser } from "@/lib/auth/user";
import { logActivity } from "@/lib/activity";

// Handles both PKCE (?code=) and token-hash (?token_hash=&type=) magic links.
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const supabase = await createClient();
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  const result = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : tokenHash && type
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type })
      : null;

  const authUser = result?.data.user;
  if (!result || result.error || !authUser) return NextResponse.redirect(new URL("/login?error=link", url));

  // Use the identity returned by the exchange itself (cookies set in this request aren't re-read reliably).
  const user = await resolveAppUser(authUser.id, authUser.email);
  if (!user) {
    await supabase.auth.signOut();
    return NextResponse.redirect(new URL("/login?error=not_allowed", url));
  }
  await logActivity({ userId: user.profileId, source: "web", action: "auth.login" });
  return NextResponse.redirect(new URL("/", url));
}
