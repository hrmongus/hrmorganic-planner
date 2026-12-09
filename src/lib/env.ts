// Central env access. Throws early with a clear message instead of failing deep in a request.
function req(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing env var ${name}`);
  return value;
}

export const env = {
  supabaseUrl: () => req("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabasePublishableKey: () =>
    req("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
  supabaseSecretKey: () => req("SUPABASE_SECRET_KEY", process.env.SUPABASE_SECRET_KEY),
  ownerEmail: () => req("OWNER_EMAIL", process.env.OWNER_EMAIL).trim().toLowerCase(),
  siteUrl: () => (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  timezone: () => process.env.APP_TIMEZONE ?? "Europe/Prague",
};
