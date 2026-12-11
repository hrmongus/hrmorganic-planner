import Link from "next/link";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { addDays, todayIn } from "@/lib/calendar";
import { formatInZone, localInputToUtc } from "@/lib/time";
import { PLATFORMS, PLATFORM_LABEL, type Platform } from "@/lib/rules";
import { ViewsChart, type Point } from "@/components/views-chart";

type PostRow = {
  id: string; title: string; status: string; platforms: Platform[]; scheduled_at: string;
  ig_trial: boolean; manychat_keyword: string | null; views: Partial<Record<Platform, number | null>> | null;
};
type Metric = { post_id: string; platform: Platform; views: number | null; captured_at: string };

const RANGES = [7, 30, 90] as const;
const fmt = (n: number) => n.toLocaleString("en-US");
const compact = (n: number) => new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);

/** Sum of known per-platform views; null when no platform reported any. */
function total(v: PostRow["views"]): number | null {
  const known = Object.values(v ?? {}).filter((x): x is number => typeof x === "number");
  return known.length ? known.reduce((a, b) => a + b, 0) : null;
}

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  await requireUser();
  const tz = env.timezone();
  const d = (RANGES as readonly number[]).includes(Number((await searchParams).d)) ? Number((await searchParams).d) : 30;
  const today = todayIn(tz);
  const firstDay = addDays(today, -(d - 1));
  const fromUtc = localInputToUtc(`${firstDay}T00:00`, tz);
  const nowIso = new Date().toISOString();
  const weekAhead = new Date(Date.parse(nowIso) + 7 * 86_400_000).toISOString();

  const admin = createAdminClient();
  const [{ data: postsData }, { count: upcoming }, { data: metricsData }] = await Promise.all([
    admin.from("posts").select("id, title, status, platforms, scheduled_at, ig_trial, manychat_keyword, views")
      .in("status", ["posted", "failed"]).gte("scheduled_at", fromUtc).lte("scheduled_at", nowIso).order("scheduled_at", { ascending: false }),
    admin.from("posts").select("id", { count: "exact", head: true }).eq("status", "scheduled").gte("scheduled_at", nowIso).lte("scheduled_at", weekAhead),
    // 8 extra days so each post's last snapshot before the range is known (views sync runs every 6 h; old posts weekly).
    admin.from("metrics").select("post_id, platform, views, captured_at")
      .gte("captured_at", localInputToUtc(`${addDays(firstDay, -8)}T00:00`, tz)).order("captured_at").limit(20000),
  ]);
  const posts = (postsData ?? []) as PostRow[];
  const metrics = (metricsData ?? []) as Metric[];

  // KPIs
  const withViews = posts.filter((p) => total(p.views) != null);
  const totalViews = withViews.reduce((a, p) => a + total(p.views)!, 0);
  const perPlatform = PLATFORMS.map((pl) => {
    const vals = posts.map((p) => p.views?.[pl]).filter((x): x is number => typeof x === "number");
    return { pl, sum: vals.length ? vals.reduce((a, b) => a + b, 0) : null };
  });

  // Views over time: per platform, sum of each post's latest cumulative snapshot as of each day's end.
  const days = Array.from({ length: d }, (_, i) => addDays(firstDay, i));
  const series = new Map<string, Metric[]>();
  for (const m of metrics) if (m.views != null) series.set(`${m.post_id}|${m.platform}`, [...(series.get(`${m.post_id}|${m.platform}`) ?? []), m]);
  const points: Point[] = days.map((day) => {
    const end = localInputToUtc(`${addDays(day, 1)}T00:00`, tz);
    const pt: Point = { day, yt: null, ig: null, tt: null };
    for (const [key, snaps] of series) {
      const pl = key.split("|")[1] as Platform;
      let v: number | null = null;
      for (const s of snaps) { if (s.captured_at < end) v = s.views; else break; }
      if (v != null) pt[pl] = (pt[pl] ?? 0) + v;
    }
    return pt;
  });
  const chartPlatforms = PLATFORMS.filter((pl) => points.some((p) => p[pl] != null));

  const ranked = [...withViews].sort((a, b) => total(b.views)! - total(a.views)!);
  const top = ranked.slice(0, 10);
  const bottom = ranked.length > 10 ? [...ranked].reverse().slice(0, 10) : [];
  const noViews = posts.length - withViews.length;

  const big = "font-slogan text-5xl leading-none";
  return (
    <div className="flex max-w-6xl flex-col gap-6">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <p className="pg-meta mb-1">Last {d} days · {tz.replace("_", " ")}</p>
          <h1 className="pg-h1">Dashboard<span className="text-brand">.</span></h1>
        </div>
        <div className="ml-auto flex gap-1">
          {RANGES.map((r) => (
            <Link key={r} href={`/dashboard?d=${r}`} aria-pressed={r === d} className="pg-btn pg-btn-sm">{r} days</Link>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 border-2 border-ink md:grid-cols-4">
        <div className="border-ink p-4 md:border-r-2"><p className="pg-meta mb-2">Published</p><p className={big}>{posts.length}</p></div>
        <div className="border-ink bg-brand p-4 text-paper md:border-r-2">
          <p className="mb-2 text-[9px] font-bold uppercase tracking-[.2em] text-paper/80">Views on those posts</p>
          <p className={big}>{withViews.length ? compact(totalViews) : "—"}</p>
          <p className="mt-2 text-[10px] font-bold uppercase tracking-[.12em] text-paper/85">{perPlatform.map(({ pl, sum }) => `${PLATFORM_LABEL[pl]} ${sum == null ? "—" : compact(sum)}`).join(" · ")}</p>
        </div>
        <div className="border-t-2 border-ink p-4 md:border-t-0 md:border-r-2"><p className="pg-meta mb-2">Avg views / post</p><p className={big}>{withViews.length ? compact(Math.round(totalViews / withViews.length)) : "—"}</p></div>
        <div className="border-t-2 border-ink bg-ink p-4 text-paper md:border-t-0"><p className="mb-2 text-[9px] font-bold uppercase tracking-[.2em] text-paper/70">Scheduled · next 7 days</p><p className={big}>{upcoming ?? 0}</p></div>
      </div>

      <section className="pg-panel">
        <h2 className="pg-h2 mb-1">Total views over time</h2>
        <p className="mb-3 text-xs text-ink/60">Cumulative views across all posts, per platform, as of each day ({tz.replace("_", " ")}). Updated every 6 hours.</p>
        {chartPlatforms.length ? (
          <>
            <ViewsChart data={points} platforms={chartPlatforms} />
            <details className="mt-3 text-xs">
              <summary className="pg-meta cursor-pointer">Show data table</summary>
              <table className="pg-table mt-2 max-w-md text-right">
                <thead><tr><th className="text-left">Day</th>{chartPlatforms.map((pl) => <th key={pl}>{PLATFORM_LABEL[pl]}</th>)}</tr></thead>
                <tbody>{points.map((p) => <tr key={p.day}><td className="text-left">{p.day}</td>{chartPlatforms.map((pl) => <td key={pl}>{p[pl] == null ? "—" : fmt(p[pl]!)}</td>)}</tr>)}</tbody>
              </table>
            </details>
          </>
        ) : (
          <p className="py-12 text-center"><span className="pg-statement block text-ink/60">No views yet<span className="text-brand">.</span></span><span className="mt-2 block text-xs text-ink/55">They show up a few hours after the first post goes out.</span></p>
        )}
      </section>

      <RankTable title={`Top ${Math.min(10, top.length) || 10}`} rows={top} tz={tz} empty={posts.length ? "No views reported yet for posts in this range." : "Nothing published in this range."} />
      {bottom.length > 0 && <RankTable title="Bottom 10" rows={bottom} tz={tz} empty="" />}
      {noViews > 0 && <p className="text-xs text-ink/55">{noViews} published post{noViews > 1 ? "s" : ""} in this range have no views reported yet and aren&apos;t ranked.</p>}
    </div>
  );
}

function RankTable({ title, rows, tz, empty }: { title: string; rows: PostRow[]; tz: string; empty: string }) {
  return (
    <section className="pg-panel">
      <h2 className="pg-h2 mb-3">{title}</h2>
      {!rows.length ? <p className="text-sm text-ink/55">{empty}</p> : (
        <div className="overflow-x-auto"><table className="pg-table min-w-[40rem]">
          <thead>
            <tr className="text-left"><th>Post</th><th>Published</th>{PLATFORMS.map((p) => <th key={p} className="text-right">{PLATFORM_LABEL[p]}</th>)}<th className="text-right">Total</th><th className="pl-4">Keyword</th><th>IG trial</th></tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td><Link href={`/posts/${p.id}`} className="font-bold underline">{p.title || "(untitled)"}</Link>{p.status === "failed" && <span className="pg-tag pg-tag-red ml-2">partly failed</span>}</td>
                <td className="text-ink/60">{formatInZone(p.scheduled_at, tz, false)}</td>
                {PLATFORMS.map((pl) => (
                  <td key={pl} className="text-right tabular-nums">{!p.platforms.includes(pl) ? "" : p.views?.[pl] == null ? "—" : fmt(p.views[pl]!)}</td>
                ))}
                <td className="text-right font-slogan text-base tabular-nums">{fmt(total(p.views)!)}</td>
                <td className="pl-4">{p.manychat_keyword ?? ""}</td>
                <td>{p.ig_trial ? "yes" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      )}
    </section>
  );
}
