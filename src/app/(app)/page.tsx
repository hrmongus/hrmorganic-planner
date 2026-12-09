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

const STATUS: Record<string, string> = {
  idea: "border-dashed border-neutral-300 bg-white text-neutral-600",
  ready: "border-dashed border-amber-400 bg-amber-50",
  scheduled: "border-sky-300 bg-sky-50",
  posted: "border-emerald-300 bg-emerald-50",
  failed: "border-red-400 bg-red-50 text-red-800",
};
const SHORT: Record<Platform, string> = { yt: "YT", ig: "IG", tt: "TT" };

function Chip({ p, tz, homeTz, showTime = true }: { p: P; tz: string; homeTz: string; showTime?: boolean }) {
  const warn = p.upload_post?.state === "uncertain";
  return (
    <Link href={`/posts/${p.id}`} className={`block rounded border px-1.5 py-1 text-xs leading-tight hover:shadow ${STATUS[p.status] ?? ""}`}
      title={p.scheduled_at && homeTz ? `${timeInZone(p.scheduled_at, homeTz)} ${homeTz.split("/").pop()}` : undefined}>
      <div className="flex gap-1">
        {showTime && p.scheduled_at && <b>{new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(p.scheduled_at))}</b>}
        <span className="truncate">{p.title || "(untitled)"}</span>
      </div>
      <div className="mt-0.5 flex flex-wrap gap-1 text-[10px] text-neutral-500">
        <span>{p.platforms.map((x) => SHORT[x]).join(" ")}</span>
        {p.ig_trial && <span>· trial</span>}
        {p.manychat_keyword && <span>· {p.manychat_keyword}</span>}
        {p.status !== "scheduled" && p.status !== "idea" && <span>· {p.status}</span>}
        {p.status === "ready" && p.scheduled_at && <span className="text-amber-700">not scheduled</span>}
        {!p.video_url && <span>· no video</span>}
        {warn && <span className="text-red-700">· check!</span>}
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
  const nav = "rounded border bg-white px-2.5 py-1 text-sm";

  return (
    <div className="flex gap-6">
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Link href={href(view, prev)} className={nav}>←</Link>
          <Link href={href(view, today)} className={nav}>Today</Link>
          <Link href={href(view, next)} className={nav}>→</Link>
          <h1 className="ml-2 text-lg font-semibold">{label(view, anchor)}</h1>
          <span className="text-xs text-neutral-500">{tz.replace("_", " ")} time</span>
          <div className="ml-auto flex gap-1">
            <Link href={href("week", anchor)} className={`${nav} ${view === "week" ? "bg-black text-white" : ""}`}>Week</Link>
            <Link href={href("month", anchor)} className={`${nav} ${view === "month" ? "bg-black text-white" : ""}`}>Month</Link>
          </div>
          <Link href="/posts/new" className="rounded bg-black px-3 py-1.5 text-sm text-white">New post</Link>
        </div>

        <div className="grid grid-cols-7 border-l border-t text-xs text-neutral-500">
          {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => <div key={d} className="border-b border-r bg-white px-2 py-1">{d}</div>)}
          {days.map((d) => {
            const posts = byDay.get(d) ?? [];
            const dim = view === "month" && d.slice(0, 7) !== month;
            return (
              <div key={d} className={`group flex flex-col gap-1 border-b border-r p-1 ${view === "week" ? "min-h-96" : "min-h-28"} ${dim ? "bg-neutral-100" : "bg-white"}`}>
                <div className="flex items-center justify-between px-0.5">
                  <span className={d === today ? "rounded bg-black px-1.5 text-white" : ""}>{Number(d.slice(8))}</span>
                  {d >= today && <Link href={`/posts/new?date=${d}`} className="invisible text-neutral-400 hover:text-black group-hover:visible">+ add</Link>}
                </div>
                {posts.map((p) => <Chip key={p.id} p={p} tz={tz} homeTz={homeTz} />)}
              </div>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-neutral-500">Dashed = not scheduled yet (idea/ready) · blue = scheduled · green = posted · red = failed. Hover a post for Prague time.</p>
      </div>

      <aside className="w-64 shrink-0">
        <h2 className="mb-2 text-sm font-semibold">Backlog <span className="font-normal text-neutral-500">({backlog?.length ?? 0})</span></h2>
        <div className="flex flex-col gap-1.5">
          {!backlog?.length && <p className="text-xs text-neutral-500">No ideas or ready posts.</p>}
          {((backlog ?? []) as P[]).map((p) => <Chip key={p.id} p={p} tz={tz} homeTz={homeTz} showTime={false} />)}
        </div>
      </aside>
    </div>
  );
}
