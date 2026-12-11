"use client";

import { useRef, useState } from "react";
import * as tus from "tus-js-client";
import { createClient } from "@/lib/supabase/browser";

export type UploadedVideo = {
  url: string;
  path: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationS: number | null;
};

const ACCEPT = ["video/mp4", "video/quicktime"];

function readMeta(file: File): Promise<{ width: number; height: number; durationS: number } | null> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      resolve({ width: v.videoWidth, height: v.videoHeight, durationS: Math.round(v.duration * 100) / 100 });
      URL.revokeObjectURL(v.src);
    };
    v.onerror = () => resolve(null); // e.g. HEVC .mov in a browser without HEVC: upload anyway
    v.src = URL.createObjectURL(file);
  });
}

function safeName(name: string) {
  return name.normalize("NFKD").replace(/[^\w.\-]+/g, "_").slice(-80);
}

export function VideoUpload({ onUploaded }: { onUploaded: (v: UploadedVideo) => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const uploadRef = useRef<tus.Upload | null>(null);

  async function start(file: File) {
    setError(null);
    if (!ACCEPT.includes(file.type)) return setError("Only .mp4 or .mov files.");
    if (file.size > 1024 * 1024 * 1024) return setError("Max 1 GB.");

    const meta = await readMeta(file);
    const supabase = createClient();
    const { data } = await supabase.auth.getSession(); // raw token only; storage verifies it server-side
    const token = data.session?.access_token;
    if (!token) return setError("Session expired. Reload and sign in again.");

    const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0];
    const path = `${new Date().getUTCFullYear()}/${crypto.randomUUID()}/${safeName(file.name)}`;

    const upload = new tus.Upload(file, {
      endpoint: `https://${ref}.storage.supabase.co/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: { authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: 6 * 1024 * 1024, // Supabase requires exactly 6 MB
      metadata: { bucketName: "videos", objectName: path, contentType: file.type, cacheControl: "3600" },
      onError: (e) => {
        setProgress(null);
        setError(`Upload failed: ${e.message}`);
      },
      onProgress: (sent, total) => setProgress(Math.round((sent / total) * 100)),
      onSuccess: () => {
        setProgress(100);
        const { data: pub } = supabase.storage.from("videos").getPublicUrl(path);
        onUploaded({ url: pub.publicUrl, path, sizeBytes: file.size, width: meta?.width ?? null, height: meta?.height ?? null, durationS: meta?.durationS ?? null });
      },
    });
    uploadRef.current = upload;
    const previous = await upload.findPreviousUploads();
    if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
    upload.start();
  }

  return (
    <div className="flex flex-col gap-2">
      <input
        type="file"
        accept=".mp4,.mov,video/mp4,video/quicktime"
        disabled={progress !== null && progress < 100}
        onChange={(e) => e.target.files?.[0] && start(e.target.files[0])}
        className="text-xs file:mr-3 file:border-2 file:border-ink file:bg-paper-2 file:px-3 file:py-1.5 file:text-[10px] file:font-bold file:uppercase file:tracking-[.14em]"
      />
      {progress !== null && (
        <div className="flex items-center gap-3">
          <div className="h-2 w-48 overflow-hidden bg-desk">
            <div className="h-full bg-brand transition-all" style={{ width: `${progress}%` }} />
          </div>
          <span className="font-slogan text-sm tabular-nums">{progress}%</span>
          {progress < 100 && (
            <button type="button" className="text-sm underline" onClick={() => { uploadRef.current?.abort(); setProgress(null); }}>
              Cancel
            </button>
          )}
        </div>
      )}
      {error && <p className="text-sm text-red-700">{error}</p>}
    </div>
  );
}
