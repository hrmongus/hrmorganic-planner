"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { VideoUpload, type UploadedVideo } from "@/components/video-upload";
import { checkPost, PLATFORMS, PLATFORM_LABEL, type Platform } from "@/lib/rules";
import { formatInZone, localInputToUtc, timeInZone, utcToLocalInput } from "@/lib/time";
import {
  deletePostAction, markNotScheduledAction, refreshStatusAction, retryAction, savePostAction,
  scheduleAction, unscheduleAction, updateScheduledAction,
} from "@/app/(app)/posts/actions";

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

export function PostEditor({ post, keywords, tz, homeTz, mode }: { post: EditorPost; keywords: string[]; tz: string; homeTz: string; mode: "private" | "public" }) {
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

  const s = post.status;
  const draft = s === "idea" || s === "ready";
  const scheduled = s === "scheduled";
  const up = post.upload_post ?? {};
  const uncertain = scheduled && up.state === "uncertain";
  const [tooLate] = useState(() => scheduled && !!post.scheduled_at && tooSoon(post.scheduled_at));
  const textEditable = draft || (scheduled && !tooLate && !uncertain && up.state !== "publishing");
  const mediaEditable = draft;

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
  const btn = "rounded border px-4 py-2 text-sm disabled:opacity-40";
  const primary = "rounded bg-black px-4 py-2 text-sm text-white disabled:opacity-40";

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      {mode === "private" && (
        <p className="rounded bg-sky-50 p-3 text-sm">
          <b>Private test mode:</b> TikTok posts as “only me”, YouTube as private, Instagram is disabled. Set <code>UPLOADPOST_MODE=public</code> in Vercel to go live.
        </p>
      )}

      {!draft && (
        <section className="rounded border bg-white p-3 text-sm">
          <p>
            <b className="capitalize">{s}</b>
            {post.scheduled_at && <> · {formatInZone(post.scheduled_at, tz)}{homeTz && ` (${timeInZone(post.scheduled_at, homeTz)} ${homeTz.split("/").pop()})`}</>}
            {up.state && up.state !== "done" && <span className="text-neutral-500"> · {up.state}</span>}
          </p>
          {uncertain && (
            <p className="mt-2 text-amber-800">
              Scheduling result is uncertain ({up.error}). Check the Upload-Post dashboard. If the post isn&apos;t there, click “Mark as not scheduled”. If it is there, don&apos;t schedule it again.
            </p>
          )}
          {post.platforms.map((p) => {
            const r = up.results?.[p];
            if (!r) return null;
            return (
              <p key={p} className={r.success === false ? "text-red-700" : ""}>
                {PLATFORM_LABEL[p]}: {r.success === true ? "✓ posted" : r.success === false ? "✕ failed" : "…"}
                {r.url && <> · <a href={r.url} target="_blank" rel="noreferrer" className="underline">open</a></>}
                {r.message && r.success === false && <> · {r.message}</>}
                {p === "tt" && r.success && !r.postId && <span className="text-neutral-500"> · TikTok ID pending moderation (up to 24 h)</span>}
              </p>
            );
          })}
        </section>
      )}
      {draft && up.error && <p className="rounded bg-red-50 p-3 text-sm text-red-800">Last scheduling attempt failed: {up.error}</p>}

      <section className="flex flex-col gap-2">
        <label className="text-sm font-medium">Video</label>
        {video ? (
          <div className="flex items-start gap-4">
            <video src={video.url} controls className="h-64 rounded bg-black" />
            <div className="text-sm text-neutral-600">
              <p>{(video.sizeBytes / 1024 / 1024).toFixed(1)} MB</p>
              {video.width && <p>{video.width}×{video.height}</p>}
              {video.durationS && <p>{video.durationS.toFixed(1)} s</p>}
              {mediaEditable && <button type="button" className="mt-2 underline" onClick={() => { setVideo(null); setVideoChanged(true); }}>Replace</button>}
            </div>
          </div>
        ) : (
          <VideoUpload onUploaded={(v) => { setVideo(v); setVideoChanged(true); }} />
        )}
      </section>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Title <span className="font-normal text-neutral-500">(YouTube title, max 100)</span></span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={!textEditable} className="rounded border px-3 py-2" />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Caption <span className="font-normal text-neutral-500">(IG + TikTok caption, YouTube description) · {caption.length}/2200</span></span>
        <textarea value={caption} onChange={(e) => setCaption(e.target.value)} disabled={!textEditable} rows={6} className="rounded border px-3 py-2" />
      </label>

      <fieldset className="flex gap-4 text-sm" disabled={!mediaEditable}>
        {PLATFORMS.map((p) => (
          <label key={p} className="flex items-center gap-1.5">
            <input type="checkbox" checked={platforms.includes(p)} onChange={() => toggle(p)} /> {PLATFORM_LABEL[p]}
          </label>
        ))}
        {scheduled && <span className="text-neutral-500">Unschedule to change video or platforms.</span>}
      </fieldset>

      {platforms.includes("ig") && (
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={igTrial} onChange={(e) => setIgTrial(e.target.checked)} disabled={!textEditable} /> Instagram trial reel
          </label>
          {igTrial && (
            <select value={grad} onChange={(e) => setGrad(e.target.value as typeof grad)} disabled={!textEditable} className="rounded border px-2 py-1">
              <option value="SS_PERFORMANCE">Auto-share to followers if it performs</option>
              <option value="MANUAL">Don&apos;t share to followers (I decide)</option>
            </select>
          )}
        </div>
      )}

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Time ({tz.split("/").pop()?.replace("_", " ")})</span>
        <div className="flex items-center gap-3">
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} disabled={!textEditable} className="rounded border px-3 py-2" />
          {whenUtc && homeTz && <span className="text-neutral-500">= {timeInZone(whenUtc, homeTz)} {homeTz.split("/").pop()}</span>}
        </div>
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">ManyChat keyword</span>
        <select value={keyword} onChange={(e) => setKeyword(e.target.value)} disabled={!textEditable} className="w-48 rounded border px-2 py-1.5">
          <option value="">—</option>
          {keywords.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Notes</span>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} disabled={!textEditable} className="rounded border px-3 py-2" />
      </label>

      {textEditable && issues.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {issues.map((i, n) => <li key={n} className={i.level === "error" ? "text-red-700" : "text-amber-700"}>{i.level === "error" ? "✕" : "⚠"} {i.msg}</li>)}
          </ul>
      )}
      {igBlocked && draft && <p className="text-sm text-amber-700">⚠ Private test mode: untick Instagram to schedule.</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}

      <div className="flex flex-wrap gap-3">
        {draft && (
          <>
            <button type="button" disabled={pending} onClick={() => act(() => savePostAction(input("idea"), post.id), "list")} className={btn}>Save as idea</button>
            <button type="button" disabled={pending || !video || hardError} onClick={() => act(() => savePostAction(input("ready"), post.id), "list")} className={btn}>Save as ready</button>
            <button type="button" disabled={pending || !video || hardError || !whenUtc || igBlocked || !platforms.length} onClick={() => schedule(false)} className={primary}>Schedule</button>
            <button type="button" disabled={pending || !video || hardError || igBlocked || !platforms.length} onClick={() => schedule(true)} className="text-sm text-red-700 underline disabled:opacity-40">Publish now…</button>
          </>
        )}
        {scheduled && textEditable && <button type="button" disabled={pending || hardError} onClick={saveScheduled} className={primary}>Save changes</button>}
        {scheduled && !tooLate && up.state !== "publishing" && !uncertain && (
          <button type="button" disabled={pending} onClick={() => confirm("Cancel the schedule at Upload-Post and move this back to ready?") && act(() => unscheduleAction(post.id!))} className={btn}>Unschedule</button>
        )}
        {uncertain && <button type="button" disabled={pending} onClick={() => confirm("Only do this if the post is NOT in the Upload-Post dashboard. Continue?") && act(() => markNotScheduledAction(post.id!))} className={btn}>Mark as not scheduled</button>}
        {(scheduled || s === "failed") && !uncertain && <button type="button" disabled={pending} onClick={() => act(() => refreshStatusAction(post.id!))} className={btn}>Refresh status</button>}
        {s === "failed" && <button type="button" disabled={pending} onClick={() => confirm("Retry the failed platforms now?") && act(() => retryAction(post.id!))} className={primary}>Retry failed platforms</button>}
        {post.id && draft && (
          <button type="button" disabled={pending} className="ml-auto text-sm text-red-700 underline"
            onClick={() => confirm("Delete this post and its video?") && startTransition(() => deletePostAction(post.id!))}>
            Delete
          </button>
        )}
      </div>
      {pending && <p className="text-sm text-neutral-500">Working…</p>}
    </div>
  );
}
