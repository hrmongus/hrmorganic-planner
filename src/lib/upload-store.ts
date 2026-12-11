"use client";

import { uploadResumable } from "@/lib/tus-upload";

/**
 * App-wide upload queue. Lives at module level, so uploads keep going when you move between pages
 * (client-side navigation keeps this module alive). Only closing/reloading the tab stops them.
 */
export type UploadItem = {
  id: string;
  group: string; // e.g. the idea id, so a page can show its own uploads
  href?: string; // where the file lives in the app (dock links there)
  bucket: string;
  dir: string;
  name: string;
  size: number;
  pct: number;
  state: "uploading" | "done" | "error";
  error?: string;
  started: number;
};

let items: UploadItem[] = [];
const listeners = new Set<() => void>();
const aborts = new Map<string, () => void>();
const cancelled = new Set<string>();
const EMPTY: UploadItem[] = [];

function set(next: UploadItem[]) {
  items = next;
  for (const l of listeners) l();
}
const patch = (id: string, p: Partial<UploadItem>) => set(items.map((x) => (x.id === id ? { ...x, ...p } : x)));

export const uploads = {
  subscribe(l: () => void) { listeners.add(l); return () => { listeners.delete(l); }; },
  get: () => items,
  getServer: () => EMPTY,
  /** Names still in flight in a folder: reserve them so a new file never takes the same path. */
  inFlight: (dir: string) => items.filter((x) => x.dir === dir && x.state === "uploading").map((x) => x.name),
  cancel(id: string) {
    // tus abort() doesn't settle the upload's promise; abort(true) also deletes the partial on the server.
    cancelled.add(id);
    aborts.get(id)?.();
    aborts.delete(id);
    set(items.filter((x) => x.id !== id));
  },
  dismiss: (id: string) => set(items.filter((x) => x.id !== id)),
  clearFinished: () => set(items.filter((x) => x.state === "uploading")),
};

function nextName(name: string, taken: (n: string) => boolean) {
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 2; ; i++) if (!taken(`${base}-${i}${ext}`)) return `${base}-${i}${ext}`;
}

/** Upload one file; resolves to the stored name, or null if it failed or was cancelled. */
export async function startUpload(o: {
  bucket: string; dir: string; name: string; file: File; group: string; href?: string;
  taken?: Set<string>; onDone?: (name: string) => void;
}): Promise<string | null> {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  set([...items, { id, group: o.group, href: o.href, bucket: o.bucket, dir: o.dir, name: o.name, size: o.file.size, pct: 0, state: "uploading", started: Date.now() }]);
  let name = o.name;
  const isTaken = (n: string) => !!o.taken?.has(n) || uploads.inFlight(o.dir).includes(n);
  for (let attempt = 0; ; attempt++) {
    try {
      const h = await uploadResumable(o.bucket, `${o.dir}/${name}`, o.file, {
        contentType: o.file.type,
        onProgress: (pct) => patch(id, { pct }),
      });
      if (cancelled.has(id)) { h.abort(); throw new Error("cancelled"); }
      aborts.set(id, h.abort);
      await h.done;
      aborts.delete(id);
      patch(id, { pct: 100, state: "done" });
      o.onDone?.(name);
      return name;
    } catch (e) {
      aborts.delete(id);
      if (cancelled.delete(id)) { o.taken?.delete(name); return null; }
      // Path held by an earlier, abandoned upload: same file under the next free name (…-2.mp4).
      if ((e as { status?: number }).status === 409 && attempt < 3) {
        const next = nextName(name, isTaken);
        o.taken?.add(next);
        name = next;
        patch(id, { name, pct: 0, started: Date.now() });
        continue;
      }
      o.taken?.delete(name);
      patch(id, { state: "error", error: (e as Error).message });
      return null;
    }
  }
}
