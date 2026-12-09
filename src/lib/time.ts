import { TZDate } from "@date-fns/tz";

/** "2026-12-10T21:00" entered in `tz` → UTC ISO string. Handles DST via the IANA database. */
export function localInputToUtc(local: string, tz: string): string {
  const m = local.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (!m) throw new Error(`Bad datetime: ${local}`);
  const [, y, mo, d, h, mi] = m.map(Number);
  return new Date(new TZDate(y, mo - 1, d, h, mi, tz).getTime()).toISOString();
}

/** UTC ISO → "YYYY-MM-DDTHH:mm" in `tz` (value for <input type="datetime-local">). */
export function utcToLocalInput(iso: string, tz: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** Human display, e.g. "Thu, Dec 10, 21:00 EST". */
export function formatInZone(iso: string, tz: string, withZone = true): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz, weekday: "short", day: "numeric", month: "short",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    ...(withZone ? { timeZoneName: "short" } : {}),
  }).format(new Date(iso));
}

/** "21:00" style time in a zone, for the "= 03:00 Prague" hint. */
export function timeInZone(iso: string, tz: string): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
  }).format(new Date(iso));
}
