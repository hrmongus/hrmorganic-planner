"use client";

import * as tus from "tus-js-client";
import { createClient } from "@/lib/supabase/browser";

/** Resumable upload to Supabase Storage with the user's session (RLS applies). Returns a handle with abort(). */
export async function uploadResumable(
  bucket: string,
  path: string,
  file: File | Blob,
  opts: { contentType: string; onProgress?: (pct: number) => void },
): Promise<{ done: Promise<void>; abort: () => void }> {
  const { data } = await createClient().auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Session expired. Reload and sign in again.");
  const ref = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0];

  let upload!: tus.Upload;
  const done = new Promise<void>((resolve, reject) => {
    upload = new tus.Upload(file, {
      endpoint: `https://${ref}.storage.supabase.co/storage/v1/upload/resumable`,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      headers: { authorization: `Bearer ${token}`, apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! },
      uploadDataDuringCreation: true,
      removeFingerprintOnSuccess: true,
      chunkSize: 6 * 1024 * 1024, // Supabase requires exactly 6 MB
      metadata: { bucketName: bucket, objectName: path, contentType: opts.contentType || "application/octet-stream", cacheControl: "3600" },
      // 409 = an object (or an abandoned, unfinished upload) already holds this path. tus would retry it
      // for ~40 s while the bar sits at 1%; fail fast instead so the caller can pick a new name.
      onShouldRetry: (err) => {
        const status = (err as tus.DetailedError).originalResponse?.getStatus?.() ?? 0;
        if (status === 409) return false;
        return (status === 0 || status >= 500 || status === 423) && navigator.onLine;
      },
      onError: (e) => {
        const status = (e as tus.DetailedError).originalResponse?.getStatus?.() ?? 0;
        reject(Object.assign(new Error(`Upload failed: ${e.message}`), { status }));
      },
      onProgress: (sent, total) => opts.onProgress?.(Math.round((sent / total) * 100)),
      onSuccess: () => resolve(),
    });
  });
  const previous = await upload.findPreviousUploads();
  if (previous.length) upload.resumeFromPreviousUpload(previous[0]);
  upload.start();
  return { done, abort: () => void upload.abort(true) };
}
