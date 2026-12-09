"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { VideoUpload, type UploadedVideo } from "@/components/video-upload";
import { checkPost, PLATFORMS, PLATFORM_LABEL, type Platform } from "@/lib/rules";
import { localInputToUtc, timeInZone, utcToLocalInput } from "@/lib/time";
import { deletePostAction, savePostAction } from "@/app/(app)/posts/actions";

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
};

export function PostEditor({ post, keywords, tz, homeTz }: { post: EditorPost; keywords: string[]; tz: string; homeTz: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [title, setTitle] = useState(post.title);
  const [caption, setCaption] = useState(post.caption);
  const [platforms, setPlatforms] = useState<Platform[]>(post.platforms.length ? post.platforms : [...PLATFORMS]);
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
  const locked = post.status !== "idea" && post.status !== "ready";

  const issues = useMemo(
    () => checkPost({ title, caption, platforms, sizeBytes: video?.sizeBytes, width: video?.width, height: video?.height, durationS: video?.durationS, knownKeywords: keywords }),
    [title, caption, platforms, video, keywords],
  );
  const whenUtc = when ? localInputToUtc(when, tz) : null;

  function save(status: "idea" | "ready") {
    setError(null);
    startTransition(async () => {
      const res = await savePostAction(
        {
          title, caption, platforms, scheduledAt: whenUtc, status, igTrial, igTrialGraduation: grad,
          manychatKeyword: keyword || null, notes: notes || null,
          ...(videoChanged ? { video } : {}),
        },
        post.id,
      );
      if (res.error) return setError(res.error);
      router.push("/");
      router.refresh();
    });
  }

  const toggle = (p: Platform) => setPlatforms((cur) => (cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]));

  return (
    <div className="flex max-w-2xl flex-col gap-5">
      {locked && <p className="rounded bg-amber-50 p-3 text-sm">This post is {post.status}. Editing scheduled posts comes with the scheduling step.</p>}

      <section className="flex flex-col gap-2">
        <label className="text-sm font-medium">Video</label>
        {video ? (
          <div className="flex items-start gap-4">
            <video src={video.url} controls className="h-64 rounded bg-black" />
            <div className="text-sm text-neutral-600">
              <p>{(video.sizeBytes / 1024 / 1024).toFixed(1)} MB</p>
              {video.width && <p>{video.width}×{video.height}</p>}
              {video.durationS && <p>{video.durationS.toFixed(1)} s</p>}
              {!locked && <button type="button" className="mt-2 underline" onClick={() => { setVideo(null); setVideoChanged(true); }}>Replace</button>}
            </div>
          </div>
        ) : (
          <VideoUpload onUploaded={(v) => { setVideo(v); setVideoChanged(true); }} />
        )}
      </section>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Title <span className="font-normal text-neutral-500">(YouTube title, max 100)</span></span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} disabled={locked} className="rounded border px-3 py-2" />
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Caption <span className="font-normal text-neutral-500">(IG + TikTok caption, YouTube description) · {caption.length}/2200</span></span>
        <textarea value={caption} onChange={(e) => setCaption(e.target.value)} disabled={locked} rows={6} className="rounded border px-3 py-2" />
      </label>

      <fieldset className="flex gap-4 text-sm" disabled={locked}>
        {PLATFORMS.map((p) => (
          <label key={p} className="flex items-center gap-1.5">
            <input type="checkbox" checked={platforms.includes(p)} onChange={() => toggle(p)} /> {PLATFORM_LABEL[p]}
          </label>
        ))}
      </fieldset>

      {platforms.includes("ig") && (
        <div className="flex items-center gap-3 text-sm">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={igTrial} onChange={(e) => setIgTrial(e.target.checked)} disabled={locked} /> Instagram trial reel
          </label>
          {igTrial && (
            <select value={grad} onChange={(e) => setGrad(e.target.value as typeof grad)} disabled={locked} className="rounded border px-2 py-1">
              <option value="SS_PERFORMANCE">Auto-share to followers if it performs</option>
              <option value="MANUAL">Don&apos;t share to followers (I decide)</option>
            </select>
          )}
        </div>
      )}

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Planned time ({tz.split("/").pop()?.replace("_", " ")})</span>
        <div className="flex items-center gap-3">
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} disabled={locked} className="rounded border px-3 py-2" />
          {whenUtc && homeTz && <span className="text-neutral-500">= {timeInZone(whenUtc, homeTz)} {homeTz.split("/").pop()}</span>}
        </div>
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">ManyChat keyword</span>
        <select value={keyword} onChange={(e) => setKeyword(e.target.value)} disabled={locked} className="w-48 rounded border px-2 py-1.5">
          <option value="">—</option>
          {keywords.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
      </label>

      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Notes</span>
        <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} disabled={locked} className="rounded border px-3 py-2" />
      </label>

      {issues.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {issues.map((i, n) => <li key={n} className={i.level === "error" ? "text-red-700" : "text-amber-700"}>{i.level === "error" ? "✕" : "⚠"} {i.msg}</li>)}
        </ul>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}

      {!locked && (
        <div className="flex gap-3">
          <button type="button" disabled={pending} onClick={() => save("idea")} className="rounded border px-4 py-2 text-sm">Save as idea</button>
          <button type="button" disabled={pending || !video || issues.some((i) => i.level === "error")} onClick={() => save("ready")} className="rounded bg-black px-4 py-2 text-sm text-white disabled:opacity-40">Save as ready</button>
          {post.id && (
            <button type="button" disabled={pending} className="ml-auto text-sm text-red-700 underline"
              onClick={() => confirm("Delete this post and its video?") && startTransition(() => deletePostAction(post.id!))}>
              Delete
            </button>
          )}
        </div>
      )}
    </div>
  );
}
