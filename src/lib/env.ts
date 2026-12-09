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
  siteUrl: () => (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, ""),
  /** Zone the calendar/editor show and accept (posting times). Stored values are always UTC. */
  timezone: () => process.env.APP_TIMEZONE ?? "America/New_York",
  /** Shown next to times as a convenience ("= 21:00 Prague"). Empty string disables it. */
  homeTimezone: () => process.env.HOME_TIMEZONE ?? "Europe/Prague",
};
