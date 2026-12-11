"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { VideoUpload, type UploadedVideo } from "@/components/video-upload";
import { checkPost, PLATFORMS, PLATFORM_LABEL, type Platform } from "@/lib/rules";
import { formatInZone, localInputToUtc, timeInZone, utcToLocalInput } from "@/lib/time";
import {
  deletePostAction, markNotScheduledAction, refreshStatusAction, retryAction, savePostAction,
  scheduleAction, unscheduleAction, updateScheduledAction, generateCopyAction, pickIdeaVideoAction,
} from "@/app/(app)/posts/actions";

export type IdeaLink = {
  id: string; name: string; autoGenerate: boolean;
  videos: { name: string; size: number; type: string; url: string | null }[];
  /** "v2" when this post is one final version of the idea; siblings = all version posts of that idea. */
  version?: string | null;
  siblings?: { id: string; idea_version: string; status: string; title: string }[];
};

/** Width/height/duration of a remote video (signed URL); null if the browser can't decode it. */
function probe(url: string): Promise<{ width: number; height: number; durationS: number } | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => resolve({ width: v.videoWidth, height: v.videoHeight, durationS: Math.round(v.duration * 100) / 100 });
    v.onerror = () => resolve(null);
    v.src = url;
  });
}

type PlatformResult = { success: boolean | null; message: string | null; postId: string | null; url: string | null };
export type EditorPost = {
  id?: string;
  title: string;
  caption: string;
  platforms: Platform[];
  scheduled_at: string | null;
  status: string;
  ig_trial: boolean;
  ig_trial_graduation: "SS_PERFORMANCE" | "MANUAL";
  manychat_keyword: string | null;
  notes: string | null;
  video_url: string | null;
  video_path: string | null;
  video_size_bytes: number | null;
  video_width: number | null;
  video_height: number | null;
  video_duration_s: number | null;
  upload_post?: { state?: string; error?: string | null; results?: Partial<Record<Platform, PlatformResult>> } | null;
};

const MIN_LEAD_MS = 2 * 60 * 1000;
/** Module-level so React's purity lint doesn't treat it as render work. */
function tooSoon(iso: string) {
  return new Date(iso).getTime() < Date.now() + MIN_LEAD_MS;
}

export function PostEditor({ post, keywords, tz, homeTz, mode, idea = null }: { post: EditorPost; keywords: string[]; tz: string; homeTz: string; mode: "private" | "public"; idea?: IdeaLink | null }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(post.title);
  const [caption, setCaption] = useState(post.caption);
  const [platforms, setPlatforms] = useState<Platform[]>(
    post.platforms.length ? post.platforms : mode === "private" ? ["yt", "tt"] : [...PLATFORMS],
  );
  const [when, setWhen] = useState(post.scheduled_at ? utcToLocalInput(post.scheduled_at, tz) : "");
  const [igTrial, setIgTrial] = useState(post.ig_trial);
  const [grad, setGrad] = useState(post.ig_trial_graduation);
  const [keyword, setKeyword] = useState(post.manychat_keyword ?? "");
  const [notes, setNotes] = useState(post.notes ?? "");
  const [video, setVideo] = useState<UploadedVideo | null>(
    post.video_url && post.video_path
      ? { url: post.video_url, path: post.video_path, sizeBytes: post.video_size_bytes ?? 0, width: post.video_width, height: post.video_height, durationS: post.video_duration_s }
      : null,
  );
  const [videoChanged, setVideoChanged] = useState(false);
  // AI drafts
  const [gen, setGen] = useState<"idle" | "working">("idle");
  const [genError, setGenError] = useState<string | null>(null);
  const [titleOptions, setTitleOptions] = useState<string[]>([]);
  const [extra, setExtra] = useState("");
  const [undo, setUndo] = useState<{ title: string; caption: string } | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const autoRan = useRef(false);

  // Posts created from final versions start without dimensions/duration: read them from the video once.
  useEffect(() => {
    if (!video || video.width || !(post.status === "idea" || post.status === "ready")) return;
    let alive = true;
    void probe(video.url).then((m) => {
      if (!alive || !m) return;
      setVideo((v) => (v ? { ...v, ...m } : v));
      setVideoChanged(true);
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function generate() {
    setGen("working");
    setGenError(null);
    const res = await generateCopyAction({
      ideaId: idea?.id ?? null, postId: post.id, notes, version: idea?.version ?? null,
      versionCount: idea?.siblings?.length ?? 0, keyword: keyword || null, extra: extra || null,
      currentTitle: title, currentCaption: caption,
    });
    setGen("idle");
    if (res.error || !res.titles || res.caption === undefined) return setGenError(res.error ?? "No draft came back.");
    setUndo({ title, caption });
    setTitleOptions(res.titles);
    if (res.titles[0]) setTitle(res.titles[0]);
    setCaption(res.caption);
  }

  async function pickIdeaVideo(v: IdeaLink["videos"][number]) {
    setPicking(v.name);
    setError(null);
    const meta = v.url ? await probe(v.url) : null;
    const res = await pickIdeaVideoAction(idea!.id, v.name);
    setPicking(null);
    if (res.error || !res.url || !res.path) return setError(res.error ?? "Couldn't use that video.");
    setVideo({ url: res.url, path: res.path, sizeBytes: res.sizeBytes || v.size, width: meta?.width ?? null, height: meta?.height ?? null, durationS: meta?.durationS ?? null });
    setVideoChanged(true);
  }

  const s = post.status;
  const draft = s === "idea" || s === "ready";
  const scheduled = s === "scheduled";
  const up = post.upload_post ?? {};
  const uncertain = scheduled && up.state === "uncertain";
  const [tooLate] = useState(() => scheduled && !!post.scheduled_at && tooSoon(post.scheduled_at));
  const textEditable = draft || (scheduled && !tooLate && !uncertain && up.state !== "publishing");
  const mediaEditable = draft;

  // Coming from an approved idea with empty fields: draft the title + caption straight away.
  useEffect(() => {
    if (autoRan.current || !idea?.autoGenerate || !textEditable || caption.trim()) return;
    autoRan.current = true;
    const t = setTimeout(() => void generate(), 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const issues = useMemo(
    () => checkPost({ title, caption, platforms, sizeBytes: video?.sizeBytes, width: video?.width, height: video?.height, durationS: video?.durationS, knownKeywords: keywords }),
    [title, caption, platforms, video, keywords],
  );
  const hardError = issues.some((i) => i.level === "error");
  const whenUtc = when ? localInputToUtc(when, tz) : null;
  const igBlocked = mode === "private" && platforms.includes("ig");

  const input = (status: "idea" | "ready") => ({
    title, caption, platforms, scheduledAt: whenUtc, status, igTrial, igTrialGraduation: grad,
    manychatKeyword: keyword || null, notes: notes || null,
    ...(videoChanged ? { video } : {}),
    ...(!post.id && idea ? { ideaId: idea.id } : {}),
  });

  function act(fn: () => Promise<{ error?: string; id?: string }>, after: "list" | "stay" = "stay") {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (res.error) {
        setError(res.error);
        if (res.id && !post.id) router.replace(`/posts/${res.id}`);
        router.refresh();
        return;
      }
      if (after === "list") router.push("/");
      else if (res.id && !post.id) router.replace(`/posts/${res.id}`);
      router.refresh();
    });
  }

  function schedule(publishNow: boolean) {
    if (publishNow) {
      const where = platforms.map((p) => PLATFORM_LABEL[p]).join(", ");
      const typed = prompt(`This publishes IMMEDIATELY to ${where}${mode === "private" ? " (private mode)" : ""}.\nType PUBLISH to confirm.`);
      if (typed !== "PUBLISH") return;
    } else {
      if (!whenUtc) return setError("Set a time first.");
      if (tooSoon(whenUtc)) return setError("The time must be at least 2 minutes from now.");
    }
    act(() => scheduleAction(input("ready"), post.id, publishNow));
  }

  function saveScheduled() {
    if (whenUtc && tooSoon(whenUtc)) return setError("The time must be at least 2 minutes from now.");
    act(() => updateScheduledAction(post.id!, {
      scheduledAt: whenUtc, title, caption, igTrial, igTrialGraduation: grad, manychatKeyword: keyword || null, notes: notes || null,
    }));
  }

  const toggle = (p: Platform) => setPlatforms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <div>
          <p className="pg-meta mb-1">{post.id ? "Post" : "New post"}</p>
          <h1 className="pg-h1">{title.trim() || "Untitled"}<span className="text-brand">.</span></h1>
        </div>
        <span className={`pg-tag ml-1 ${s === "failed" ? "pg-tag-red" : s === "scheduled" ? "pg-tag-cobalt" : s === "posted" ? "" : "pg-tag-outline"}`}>{s}</span>
        {mode === "private" && <span className="pg-tag pg-tag-cobalt">Private test mode</span>}
      </div>

      {mode === "private" && (
        <p className="border-l-[6px] border-cobalt bg-sky-50 p-3 text-sm">
          <b>Private test mode:</b> TikTok posts as “only me”, YouTube as private, Instagram is off. Set <code>UPLOADPOST_MODE=public</code> in Vercel to go live.
        </p>
      )}

      {!draft && (
        <section className="border-2 border-ink bg-paper p-4 text-sm">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className="pg-h2">{s}</span>
            {post.scheduled_at && <span className="font-bold">{formatInZone(post.scheduled_at, tz)}{homeTz && <span className="font-medium text-ink/60"> · {timeInZone(post.scheduled_at, homeTz)} {homeTz.split("/").pop()}</span>}</span>}
            {up.state && up.state !== "done" && <span className="pg-meta">{up.state}</span>}
          </p>
          {uncertain && (
            <p className="mt-2 border-l-[6px] border-brand bg-red-50 p-2 text-red-800">
              Scheduling result is uncertain ({up.error}). Check the Upload-Post dashboard. If the post isn&apos;t there, click “Mark as not scheduled”. If it is there, don&apos;t schedule it again.
            </p>
          )}
          <div className="mt-2 flex flex-col gap-1">
            {post.platforms.map((p) => {
              const r = up.results?.[p];
              if (!r) return null;
              return (
                <p key={p} className={r.success === false ? "text-red-700" : ""}>
                  <b>{PLATFORM_LABEL[p]}</b> {r.success === true ? "· posted" : r.success === false ? "· failed" : "· publishing…"}
                  {r.url && <> · <a href={r.url} target="_blank" rel="noreferrer" className="underline">open →</a></>}
                  {r.message && r.success === false && <> · {r.message}</>}
                  {p === "tt" && r.success && !r.postId && <span className="text-ink/60"> · TikTok ID pending moderation (up to 24 h)</span>}
                </p>
              );
            })}
          </div>
        </section>
      )}
      {draft && up.error && <p className="border-l-[6px] border-brand bg-red-50 p-3 text-sm text-red-800">Last scheduling attempt failed: {up.error}</p>}

      {idea?.siblings && idea.siblings.length > 1 && (
        <nav className="flex flex-wrap items-stretch gap-0 border-b-[3px] border-ink" aria-label="Versions">
          <span className="pg-meta self-center pr-3">Versions of <Link href={`/ideas/${idea.id}`} className="underline">{idea.name}</Link></span>
          {idea.siblings.map((sib) => {
            const on = sib.id === post.id;
            return (
              <Link key={sib.id} href={`/posts/${sib.id}`} aria-current={on ? "page" : undefined}
                className={`flex items-baseline gap-2 border-2 border-b-0 px-3 py-1.5 ${on ? "border-ink bg-ink text-paper" : "border-transparent hover:border-ink/30"}`}>
                <span className="font-slogan text-lg uppercase">{sib.idea_version}</span>
                <span className={`text-[9px] font-bold uppercase tracking-[.14em] ${on ? "text-paper/70" : "text-ink/50"}`}>{sib.status}</span>
              </Link>
            );
          })}
        </nav>
      )}

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Left: words */}
        <div className="flex flex-col gap-5">
          {textEditable && (
            <section className="border-2 border-ink bg-paper-2">
              <div className="flex flex-wrap items-center gap-2 border-b-2 border-ink bg-ink px-3 py-2 text-paper">
                <span className="text-[9px] font-bold uppercase tracking-[.2em]">AI draft</span>
                <span className="text-xs text-paper/70">
                  {idea ? <>from the script of <Link href={`/ideas/${idea.id}`} className="font-bold text-paper underline">{idea.name}</Link></> : "from the Notes field"} · follows your <Link href="/voice" className="font-bold text-paper underline">voice</Link>
                </span>
              </div>
              <div className="flex flex-col gap-2 p-3">
                <div className="flex gap-0">
                  <input value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="Optional: anything specific for this one (e.g. shorter, mention the free template)"
                    className="pg-input min-w-0 border-r-0 text-sm" onKeyDown={(e) => { if (e.key === "Enter" && gen === "idle") { e.preventDefault(); void generate(); } }} />
                  <button type="button" onClick={() => void generate()} disabled={gen === "working"} className="pg-btn pg-btn-primary shrink-0">
                    {gen === "working" ? "Writing…" : title || caption ? "Rewrite ↻" : "Write it →"}
                  </button>
                </div>
                {gen === "working" && <div className="h-1 overflow-hidden bg-desk"><div className="h-full w-1/3 animate-[pgload_1.1s_ease-in-out_infinite] bg-brand" /></div>}
                {genError && <p className="border-l-[6px] border-brand bg-red-50 p-2 text-xs text-red-800">{genError}</p>}
                {titleOptions.length > 1 && (
                  <div className="flex flex-col gap-1">
                    <span className="pg-meta">Title options · click to use</span>
                    {titleOptions.map((t) => (
                      <button key={t} type="button" onClick={() => setTitle(t)} aria-pressed={t === title}
                        className={`border-2 px-2 py-1.5 text-left text-sm font-bold ${t === title ? "border-ink bg-ink text-paper" : "border-ink/30 hover:border-ink"}`}>
                        {t} <span className="ml-1 text-[10px] font-medium opacity-60">{t.length}</span>
                      </button>
                    ))}
                  </div>
                )}
                {undo && gen === "idle" && (
                  <button type="button" className="self-start text-[10px] font-bold uppercase tracking-[.16em] underline"
                    onClick={() => { setTitle(undo.title); setCaption(undo.caption); setUndo(null); setTitleOptions([]); }}>
                    ← Undo AI draft
                  </button>
                )}
                {!idea && !notes.trim() && <p className="text-xs text-ink/55">No script linked. Write what the video says in Notes, or create the post from an approved idea.</p>}
              </div>
            </section>
          )}

          <label className="pg-label">
            <span className="flex justify-between"><span className="pg-meta">Title · YouTube</span><span className={`pg-meta ${title.length > 100 ? "text-brand" : ""}`}>{title.length}/100</span></span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={!textEditable} className="pg-input text-base font-bold" placeholder="What's the video called?" />
          </label>

          <label className="pg-label">
            <span className="flex justify-between"><span className="pg-meta">Caption · IG + TikTok caption, YouTube description</span><span className={`pg-meta ${caption.length > 2200 ? "text-brand" : ""}`}>{caption.length}/2200</span></span>
            <textarea value={caption} onChange={(e) => setCaption(e.target.value)} disabled={!textEditable} rows={10} className="pg-input leading-relaxed" placeholder="Hook first. Comment KEYWORD for the guide." />
          </label>

          <div className="grid gap-5 sm:grid-cols-2">
            <label className="pg-label">
              <span className="pg-meta">ManyChat keyword</span>
              <select value={keyword} onChange={(e) => setKeyword(e.target.value)} disabled={!textEditable} className="pg-input">
                <option value="">None</option>
                {keywords.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </label>
            <label className="pg-label">
              <span className="pg-meta">Notes</span>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!textEditable} className="pg-input" placeholder="Internal only" />
            </label>
          </div>
        </div>

        {/* Right: media, where, when, checks, actions */}
        <aside className="flex flex-col gap-4 lg:sticky lg:top-20">
          <section className="pg-panel flex flex-col gap-3">
            <span className="pg-meta">Video</span>
            {video ? (
              <div className="flex items-start gap-3">
                <video src={video.url} controls className="h-56 bg-ink" />
                <div className="flex flex-col gap-1 text-xs font-bold">
                  <span>{(video.sizeBytes / 1024 / 1024).toFixed(1)} MB</span>
                  {video.width && <span>{video.width}×{video.height}</span>}
                  {video.durationS && <span>{video.durationS.toFixed(1)} s</span>}
                  {mediaEditable && <button type="button" className="mt-2 text-left text-[10px] uppercase tracking-[.16em] underline" onClick={() => { setVideo(null); setVideoChanged(true); }}>Replace</button>}
                </div>
              </div>
            ) : (
              <>
                {idea && idea.videos.length > 0 && mediaEditable && (
                  <div className="flex flex-col gap-2">
                    <span className="text-xs text-ink/60">From the idea&apos;s files:</span>
                    {idea.videos.map((v) => (
                      <div key={v.name} className="flex items-center gap-2 border-2 border-ink/20 p-1.5">
                        {v.url
                          ? <video src={`${v.url}#t=0.5`} preload="metadata" muted playsInline className="h-16 w-9 shrink-0 bg-ink object-cover" />
                          : <span className="h-16 w-9 shrink-0 bg-ink" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-bold" title={v.name}>{v.name}</span>
                          <span className="text-[10px] text-ink/55">{(v.size / 1024 / 1024).toFixed(1)} MB</span>
                        </span>
                        <button type="button" disabled={!!picking} onClick={() => void pickIdeaVideo(v)} className="pg-btn pg-btn-sm shrink-0">
                          {picking === v.name ? "Copying…" : "Use"}
                        </button>
                      </div>
                    ))}
                    <span className="pg-meta mt-1">or upload</span>
                  </div>
                )}
                <VideoUpload onUploaded={(v) => { setVideo(v); setVideoChanged(true); }} />
              </>
            )}
          </section>

          <section className="pg-panel flex flex-col gap-3">
            <span className="pg-meta">Platforms</span>
            <div className="flex gap-1.5">
              {PLATFORMS.map((p) => (
                <button key={p} type="button" disabled={!mediaEditable} aria-pressed={platforms.includes(p)} onClick={() => toggle(p)} className="pg-btn pg-btn-sm flex-1">
                  {PLATFORM_LABEL[p]}
                </button>
              ))}
            </div>
            {scheduled && <span className="text-xs text-ink/60">Unschedule to change video or platforms.</span>}
            {platforms.includes("ig") && (
              <div className="flex flex-col gap-2 border-t border-ink/15 pt-3 text-sm">
                <label className="flex items-center gap-2 font-bold">
                  <input type="checkbox" checked={igTrial} onChange={(e) => setIgTrial(e.target.checked)} disabled={!textEditable} className="h-4 w-4 accent-[#d8301f]" /> Instagram trial reel
                </label>
                {igTrial && (
                  <select value={grad} onChange={(e) => setGrad(e.target.value as typeof grad)} disabled={!textEditable} className="pg-input text-sm">
                    <option value="SS_PERFORMANCE">Auto-share to followers if it performs</option>
                    <option value="MANUAL">Don&apos;t share to followers (I decide)</option>
                  </select>
                )}
              </div>
            )}
          </section>

          <section className="pg-panel flex flex-col gap-2">
            <span className="pg-meta">When · {tz.split("/").pop()?.replace("_", " ")} time</span>
            <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} disabled={!textEditable} className="pg-input" />
            {whenUtc && homeTz && <span className="text-xs font-bold text-ink/60">= {timeInZone(whenUtc, homeTz)} {homeTz.split("/").pop()}</span>}
          </section>

          {textEditable && issues.length > 0 && (
            <ul className="flex flex-col gap-1.5 text-sm">
              {issues.map((i, n) => (
                <li key={n} className={`border-l-[6px] p-2 ${i.level === "error" ? "border-brand bg-red-50 text-red-800" : "border-spark bg-amber-50 text-amber-800"}`}>{i.msg}</li>
              ))}
            </ul>
          )}
          {igBlocked && draft && <p className="border-l-[6px] border-spark bg-amber-50 p-2 text-sm text-amber-800">Private test mode: untick Instagram to schedule.</p>}
          {error && <p className="border-l-[6px] border-brand bg-red-50 p-2 text-sm text-red-800">{error}</p>}

          <div className="flex flex-col gap-2">
            {draft && (
              <>
                <button type="button" disabled={pending || !video || hardError || !whenUtc || igBlocked || !platforms.length} onClick={() => schedule(false)} className="pg-btn pg-btn-primary py-3 text-xs">Schedule →</button>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" disabled={pending} onClick={() => act(() => savePostAction(input("idea"), post.id), "list")} className="pg-btn">Save as idea</button>
                  <button type="button" disabled={pending || !video || hardError} onClick={() => act(() => savePostAction(input("ready"), post.id), "list")} className="pg-btn">Save as ready</button>
                </div>
                <button type="button" disabled={pending || !video || hardError || igBlocked || !platforms.length} onClick={() => schedule(true)} className="pg-btn pg-btn-danger">Publish now…</button>
              </>
            )}
            {scheduled && textEditable && <button type="button" disabled={pending || hardError} onClick={saveScheduled} className="pg-btn pg-btn-primary py-3 text-xs">Save changes</button>}
            {scheduled && !tooLate && up.state !== "publishing" && !uncertain && (
              <button type="button" disabled={pending} onClick={() => confirm("Cancel the schedule at Upload-Post and move this back to ready?") && act(() => unscheduleAction(post.id!))} className="pg-btn">Unschedule</button>
            )}
            {uncertain && <button type="button" disabled={pending} onClick={() => confirm("Only do this if the post is NOT in the Upload-Post dashboard. Continue?") && act(() => markNotScheduledAction(post.id!))} className="pg-btn">Mark as not scheduled</button>}
            {(scheduled || s === "failed") && !uncertain && <button type="button" disabled={pending} onClick={() => act(() => refreshStatusAction(post.id!))} className="pg-btn">Refresh status</button>}
            {s === "failed" && <button type="button" disabled={pending} onClick={() => confirm("Retry the failed platforms now?") && act(() => retryAction(post.id!))} className="pg-btn pg-btn-primary">Retry failed platforms</button>}
            {pending && <p className="pg-meta text-center">Working…</p>}
            {post.id && draft && (
              <button type="button" disabled={pending} className="mt-2 self-start text-[10px] font-bold uppercase tracking-[.16em] text-brand underline"
                onClick={() => confirm("Delete this post and its video?") && startTransition(() => deletePostAction(post.id!))}>
                Delete post
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
