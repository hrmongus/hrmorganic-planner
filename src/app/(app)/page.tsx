import Link from "next/link";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { timeInZone } from "@/lib/time";
import { addDays, addMonths, dayOf, isDay, label, range, todayIn } from "@/lib/calendar";
import { type Platform } from "@/lib/rules";

type P = {
  id: string; title: string; status: string; platforms: Platform[]; scheduled_at: string | null;
  ig_trial: boolean; manychat_keyword: string | null; video_url: string | null; upload_post: { state?: string } | null;
};

// Status = surface treatment, on-palette: dashed = not scheduled yet, cobalt bar = scheduled, ink = posted, red = failed.
const STATUS: Record<string, string> = {
  idea: "border-2 border-dashed border-ink/40 bg-paper-2 text-ink/75",
  ready: "border-2 border-dashed border-brand bg-paper-2",
  scheduled: "border-2 border-ink border-l-[6px] border-l-cobalt bg-paper-2",
  posted: "border-2 border-ink bg-ink text-paper",
  failed: "border-2 border-brand bg-brand text-paper",
};
const SHORT: Record<Platform, string> = { yt: "YT", ig: "IG", tt: "TT" };

function Chip({ p, tz, homeTz, showTime = true }: { p: P; tz: string; homeTz: string; showTime?: boolean }) {
  const warn = p.upload_post?.state === "uncertain";
  const dark = p.status === "posted" || p.status === "failed";
  return (
    <Link href={`/posts/${p.id}`} className={`block px-1.5 py-1 text-xs leading-tight hover:opacity-85 ${STATUS[p.status] ?? ""}`}
      title={p.scheduled_at && homeTz ? `${timeInZone(p.scheduled_at, homeTz)} ${homeTz.split("/").pop()}` : undefined}>
      <div className="flex gap-1.5">
        {showTime && p.scheduled_at && <b className="tabular-nums">{new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(p.scheduled_at))}</b>}
        <span className="truncate font-bold">{p.title || "(untitled)"}</span>
      </div>
      <div className={`mt-1 flex flex-wrap gap-x-1.5 text-[9px] font-bold uppercase tracking-[.14em] ${dark ? "text-paper/70" : "text-ink/55"}`}>
        <span>{p.platforms.map((x) => SHORT[x]).join(" · ")}</span>
        {p.ig_trial && <span>Trial</span>}
        {p.manychat_keyword && <span>{p.manychat_keyword}</span>}
        {p.status === "failed" && <span>Failed</span>}
        {p.status === "ready" && p.scheduled_at && <span className="text-brand">Not scheduled</span>}
        {!p.video_url && <span>No video</span>}
        {warn && <span className={dark ? "" : "text-brand"}>Check!</span>}
      </div>
    </Link>
  );
}

export default async function CalendarPage({ searchParams }: { searchParams: Promise<{ view?: string; date?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const tz = env.timezone();
  const homeTz = env.homeTimezone();
  const view = sp.view === "month" ? "month" : "week";
  const today = todayIn(tz);
  const anchor = isDay(sp.date) ? sp.date : today;
  const { days, fromUtc, toUtc } = range(view, anchor, tz);

  const cols = "id, title, status, platforms, scheduled_at, ig_trial, manychat_keyword, video_url, upload_post";
  const admin = createAdminClient();
  const [{ data: inRange }, { data: backlog }] = await Promise.all([
    admin.from("posts").select(cols).gte("scheduled_at", fromUtc).lt("scheduled_at", toUtc).order("scheduled_at"),
    admin.from("posts").select(cols).in("status", ["idea", "ready"]).order("status", { ascending: false }).order("created_at", { ascending: false }),
  ]);
  const byDay = new Map<string, P[]>();
  for (const p of (inRange ?? []) as P[]) {
    const d = dayOf(p.scheduled_at!, tz);
    byDay.set(d, [...(byDay.get(d) ?? []), p]);
  }

  const prev = view === "week" ? addDays(anchor, -7) : addMonths(anchor, -1);
  const next = view === "week" ? addDays(anchor, 7) : addMonths(anchor, 1);
  const href = (v: string, d: string) => `/?view=${v}&date=${d}`;
  const month = anchor.slice(0, 7);
  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <div className="min-w-0 flex-1">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="mr-2">
            <p className="pg-meta mb-1">{tz.replace("_", " ")} time<span className="hidden md:inline"> · hover a post for {homeTz.split("/").pop()}</span></p>
            <h1 className="pg-h1">{label(view, anchor)}</h1>
          </div>
          <div className="flex gap-1">
            <Link href={href(view, prev)} className="pg-btn pg-btn-sm" aria-label="Previous">←</Link>
            <Link href={href(view, today)} className="pg-btn pg-btn-sm">Today</Link>
            <Link href={href(view, next)} className="pg-btn pg-btn-sm" aria-label="Next">→</Link>
          </div>
          <div className="ml-auto flex gap-1">
            <Link href={href("week", anchor)} aria-pressed={view === "week"} className="pg-btn pg-btn-sm">Week</Link>
            <Link href={href("month", anchor)} aria-pressed={view === "month"} className="pg-btn pg-btn-sm">Month</Link>
          </div>
          <Link href="/posts/new" className="pg-btn pg-btn-primary">+ New post</Link>
        </div>

        {/* Phone: days stacked as an agenda. md+: 7-column grid. */}
        <div className="grid grid-cols-1 border-2 border-ink bg-paper md:grid-cols-7">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
            <div key={d} className="hidden border-b-[3px] border-ink px-2 py-1.5 text-[10px] font-bold uppercase tracking-[.2em] text-ink/60 md:block">{d}</div>
          ))}
          {days.map((d, i) => {
            const posts = byDay.get(d) ?? [];
            const dim = view === "month" && d.slice(0, 7) !== month;
            const isToday = d === today;
            return (
              <div key={d} className={`group flex-col gap-1 p-2 md:p-1.5 ${dim ? "hidden bg-desk/60 md:flex" : "flex"} ${i ? "border-t border-ink/15" : ""} ${i % 7 ? "md:border-l" : ""} ${i < 7 ? "md:border-t-0" : ""} ${view === "week" ? "md:min-h-[28rem]" : "md:min-h-32"}`}>
                <div className="flex items-center justify-between">
                  <span className="flex items-baseline gap-2">
                    <span className={`font-slogan text-lg leading-none ${isToday ? "bg-brand px-1.5 py-0.5 text-paper" : dim ? "text-ink/35" : ""}`}>{Number(d.slice(8))}</span>
                    <span className="text-[10px] font-bold uppercase tracking-[.2em] text-ink/50 md:hidden">{new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })}</span>
                  </span>
                  {d >= today && <Link href={`/posts/new?date=${d}`} className="px-1 py-1 text-[10px] font-bold uppercase tracking-[.16em] text-ink/50 hover:text-brand md:invisible md:py-0 md:text-[9px] md:group-hover:visible">+ Add</Link>}
                </div>
                {posts.map((p) => <Chip key={p.id} p={p} tz={tz} homeTz={homeTz} />)}
              </div>
            );
          })}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-[9px] font-bold uppercase tracking-[.16em] text-ink/60">
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-4 border-2 border-dashed border-ink/40" /> Idea</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-4 border-2 border-dashed border-brand" /> Ready, not scheduled</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-4 border-2 border-ink border-l-[5px] border-l-cobalt" /> Scheduled</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-4 bg-ink" /> Posted</span>
          <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-4 bg-brand" /> Failed</span>
        </div>
      </div>

      <aside className="w-full shrink-0 lg:w-64">
        <div className="mb-3 flex items-baseline justify-between border-b-[3px] border-ink pb-1.5">
          <h2 className="pg-h2">Backlog</h2>
          <span className="font-slogan text-lg text-brand">{backlog?.length ?? 0}</span>
        </div>
        <div className="flex flex-col gap-1.5">
          {!backlog?.length && <p className="pg-statement py-6 text-sm text-ink/60">Nothing waiting. Make something<span className="text-brand">.</span></p>}
          {((backlog ?? []) as P[]).map((p) => <Chip key={p.id} p={p} tz={tz} homeTz={homeTz} showTime={false} />)}
        </div>
      </aside>
    </div>
  );
}
