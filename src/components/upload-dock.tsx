"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { uploads, type UploadItem } from "@/lib/upload-store";

const left = (u: UploadItem) => {
  const secs = (Date.now() - u.started) / 1000;
  if (u.pct < 2 || secs < 3) return null;
  return (secs / u.pct) * (100 - u.pct);
};
const fmt = (s: number) => (s < 60 ? "less than a minute" : s < 3600 ? `${Math.ceil(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);

/** Drive-style box, bottom right: every upload in the app, on every page. */
export function UploadDock() {
  const items = useSyncExternalStore(uploads.subscribe, uploads.get, uploads.getServer);
  const [open, setOpen] = useState(true);
  const active = items.filter((u) => u.state === "uploading");
  const busy = active.length > 0;

  // Closing or reloading the tab kills uploads: ask first. Moving between pages is fine.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  if (!items.length) return null;
  const eta = Math.max(0, ...active.map((u) => left(u) ?? 0));
  const failed = items.filter((u) => u.state === "error").length;
  const title = busy
    ? `Uploading ${active.length} item${active.length > 1 ? "s" : ""}`
    : `${items.length - failed} upload${items.length - failed === 1 ? "" : "s"} complete${failed ? ` · ${failed} failed` : ""}`;

  function close() {
    if (busy && !confirm("Cancel all uploads in progress?")) return;
    for (const u of active) uploads.cancel(u.id);
    uploads.clearFinished();
  }

  return (
    <div className="fixed bottom-3 right-3 z-50 w-[min(22rem,calc(100vw-1.5rem))] border-2 border-ink bg-paper-2 shadow-[4px_4px_0_var(--color-ink)]">
      <div className="flex items-center gap-2 bg-ink px-3 py-2 text-paper">
        <span className="flex-1 text-sm font-bold">{title}</span>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-label={open ? "Collapse" : "Expand"} className="px-1.5 text-sm">{open ? "▾" : "▴"}</button>
        <button type="button" onClick={close} aria-label="Close" className="px-1.5 text-lg leading-none">×</button>
      </div>
      {open && <>
        {busy && <p className="border-b border-ink/15 px-3 py-1.5 text-xs text-ink/60">{eta ? `${fmt(eta)} left.` : "Estimating time…"} Keep this tab open; other pages are fine.</p>}
        <ul className="max-h-64 overflow-y-auto">
          {items.map((u) => (
            <li key={u.id} className="flex items-center gap-2 border-b border-ink/10 px-3 py-2 text-xs last:border-0">
              {u.href ? <Link href={u.href} className="min-w-0 flex-1 truncate font-bold hover:underline" title={u.name}>{u.name}</Link>
                : <span className="min-w-0 flex-1 truncate font-bold" title={u.name}>{u.name}</span>}
              {u.state === "uploading" && <>
                <span className="w-9 text-right font-slogan tabular-nums">{u.pct}%</span>
                <span className="relative h-1.5 w-14 bg-desk"><span className="absolute inset-y-0 left-0 bg-brand" style={{ width: `${u.pct}%` }} /></span>
                <button type="button" onClick={() => uploads.cancel(u.id)} aria-label={`Cancel ${u.name}`} className="px-1 font-bold text-brand">×</button>
              </>}
              {u.state === "done" && <span className="font-bold text-[#2f8f5b]" aria-label="Uploaded">✓</span>}
              {u.state === "error" && <>
                <span className="font-bold text-brand" title={u.error}>Failed</span>
                <button type="button" onClick={() => uploads.dismiss(u.id)} aria-label="Dismiss" className="px-1 text-ink/50">×</button>
              </>}
            </li>
          ))}
        </ul>
      </>}
    </div>
  );
}
