"use client";

import { useState, useTransition } from "react";
import { saveStyleAction } from "./actions";

export function VoiceEditor({ initial, fallback, custom }: { initial: string; fallback: string; custom: boolean }) {
  const [value, setValue] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dirty = value !== saved;

  function save(v: string) {
    setError(null);
    start(async () => {
      const res = await saveStyleAction(v);
      if (res.error) setError(res.error);
      else { setSaved(v); setValue(v); }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <textarea value={value} onChange={(e) => setValue(e.target.value)} rows={26} className="pg-input p-5 font-mono text-sm leading-relaxed" />
      {error && <p className="border-l-[6px] border-brand bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      <div className="flex items-center gap-2">
        <button type="button" disabled={!dirty || pending} onClick={() => save(value)} className="pg-btn pg-btn-primary">{pending ? "Saving…" : "Save voice"}</button>
        {dirty && <button type="button" onClick={() => setValue(saved)} className="pg-btn">Discard</button>}
        <span className="pg-meta ml-2">{dirty ? "Unsaved" : custom || saved !== fallback ? "Saved" : "Default"}</span>
        {value !== fallback && (
          <button type="button" onClick={() => confirm("Reset to the default voice?") && save(fallback)} className="ml-auto text-[10px] font-bold uppercase tracking-[.16em] text-brand underline">Reset to default</button>
        )}
      </div>
    </div>
  );
}
