import { localInputToUtc, utcToLocalInput } from "@/lib/time";

// Calendar-day math on plain "YYYY-MM-DD" strings (no timezone involved), converted to UTC
// bounds only at the edges via the app timezone. Weeks start on Monday.

const toDate = (d: string) => new Date(`${d}T00:00:00Z`);
const fmt = (dt: Date) => dt.toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => fmt(new Date(toDate(d).getTime() + n * 86_400_000));
export const isDay = (s: string | undefined): s is string => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(toDate(s).getTime());
export const todayIn = (tz: string) => utcToLocalInput(new Date().toISOString(), tz).slice(0, 10);
export const dayOf = (iso: string, tz: string) => utcToLocalInput(iso, tz).slice(0, 10);
export const weekday = (d: string) => (toDate(d).getUTCDay() + 6) % 7; // Mon=0
export const startOfWeek = (d: string) => addDays(d, -weekday(d));

export function addMonths(d: string, n: number) {
  const dt = toDate(d);
  return fmt(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + n, 1)));
}

/** Days shown for a view, plus the UTC range to query. */
export function range(view: "week" | "month", anchor: string, tz: string) {
  let first: string, count: number;
  if (view === "week") {
    first = startOfWeek(anchor);
    count = 7;
  } else {
    const monthStart = anchor.slice(0, 8) + "01";
    const nextMonth = addMonths(monthStart, 1);
    first = startOfWeek(monthStart);
    const last = addDays(startOfWeek(addDays(nextMonth, -1)), 6);
    count = Math.round((toDate(last).getTime() - toDate(first).getTime()) / 86_400_000) + 1;
  }
  const days = Array.from({ length: count }, (_, i) => addDays(first, i));
  return {
    days,
    fromUtc: localInputToUtc(`${days[0]}T00:00`, tz),
    toUtc: localInputToUtc(`${addDays(days[days.length - 1], 1)}T00:00`, tz),
  };
}

export function label(view: "week" | "month", anchor: string) {
  const dt = toDate(view === "week" ? startOfWeek(anchor) : anchor);
  if (view === "month") return dt.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
  const end = toDate(addDays(startOfWeek(anchor), 6));
  const o: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", timeZone: "UTC" };
  return `${dt.toLocaleDateString("en-US", o)} – ${end.toLocaleDateString("en-US", { ...o, year: "numeric" })}`;
}
