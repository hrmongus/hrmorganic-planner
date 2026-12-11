"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import ReactMarkdown from "react-markdown";
import { downloadZip } from "client-zip";
import { createClient } from "@/lib/supabase/browser";
import { uploadResumable } from "@/lib/tus-upload";
import { IDEA_BUCKET, IDEA_LABEL, IDEA_STATUSES, nextStatus, safeFileName, slug, type IdeaStatus } from "@/lib/ideas";
import { deleteIdeaAction, updateIdeaAction } from "@/app/(app)/ideas/actions";

type Idea = { id: string; name: string; status: IdeaStatus; body: string; updated_at: string };
type StoredFile = { name: string; size: number; type: string };
type Uploading = { name: string; pct: number };

const mb = (b: number) => (b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0);
const isImage = (type: string, name: string) => type.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif)$/i.test(name);
/** Module-level so React's purity lint doesn't see it as render work. */
const pasteName = (ext: string) => `paste-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}.${ext}`;

function uniqueName(name: string, taken: Set<string>) {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}${ext}`)) return `${base}-${i}${ext}`;
}

export function IdeaEditor({ idea }: { idea: Idea }) {
  const supabase = useRef(createClient()).current;
  const [name, setName] = useState(idea.name);
  const [status, setStatus] = useState<IdeaStatus>(idea.status);
  const [body, setBody] = useState(idea.body);
  const [save, setSave] = useState<"saved" | "saving" | "error">("saved");
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [uploading, setUploading] = useState<Uploading[]>([]);
  const [exporting, setExporting] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const textRef = useRef<HTMLTextAreaElement>(null);
  const first = useRef(true);
  const taken = useRef(new Set<string>());

  const loadFiles = useCallback(async () => {
    const { data, error: e } = await supabase.storage.from(IDEA_BUCKET).list(idea.id, { limit: 1000, sortBy: { column: "name", order: "asc" } });
    if (e) return setError(e.message);
    const list = (data ?? []).filter((f) => f.id).map((f) => ({ name: f.name, size: f.metadata?.size ?? 0, type: f.metadata?.mimetype ?? "" }));
    taken.current = new Set(list.map((f) => f.name));
    setFiles(list);
    if (list.length) {
      const { data: signed } = await supabase.storage.from(IDEA_BUCKET).createSignedUrls(list.map((f) => `${idea.id}/${f.name}`), 3600);
      setUrls(Object.fromEntries((signed ?? []).flatMap((s) => (s.signedUrl && s.path ? [[s.path.slice(idea.id.length + 1), s.signedUrl]] : []))));
    }
  }, [supabase, idea.id]);

  useEffect(() => { void loadFiles(); }, [loadFiles]);

  // Autosave name + body 800 ms after typing stops.
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSave("saving");
    const t = setTimeout(async () => {
      const res = await updateIdeaAction(idea.id, { name, body });
      setSave(res.error ? "error" : "saved");
      if (res.error) setError(res.error);
    }, 800);
    return () => clearTimeout(t);
  }, [name, body, idea.id]);

  async function changeStatus(s: IdeaStatus) {
    setStatus(s);
    const res = await updateIdeaAction(idea.id, { status: s });
    if (res.error) setError(res.error);
  }

  /** Uploads files; returns the stored names in order (null for failures). */
  async function upload(list: File[]): Promise<(string | null)[]> {
    const out: (string | null)[] = [];
    for (const f of list) {
      const stored = uniqueName(safeFileName(f.name), taken.current);
      taken.current.add(stored);
      setUploading((u) => [...u, { name: stored, pct: 0 }]);
      try {
        const h = await uploadResumable(IDEA_BUCKET, `${idea.id}/${stored}`, f, {
          contentType: f.type,
          onProgress: (pct) => setUploading((u) => u.map((x) => (x.name === stored ? { ...x, pct } : x))),
        });
        await h.done;
        out.push(stored);
      } catch (e) {
        taken.current.delete(stored);
        setError(`${stored}: ${(e as Error).message}`);
        out.push(null);
      } finally {
        setUploading((u) => u.filter((x) => x.name !== stored));
      }
    }
    await loadFiles();
    return out;
  }

  /** Paste/drop into the text: upload, then insert ![name](assets/name) at the cursor. */
  async function insertFiles(list: File[]) {
    const el = textRef.current;
    const at = el?.selectionStart ?? body.length;
    const named = list.map((f) => (f.name && f.name !== "image.png" ? f : new File([f], pasteName(f.type.split("/")[1] || "png"), { type: f.type })));
    const stored = await upload(named);
    const md = stored
      .map((s, i) => (s ? `${isImage(named[i].type, s) ? "!" : ""}[${s}](assets/${s})` : ""))
      .filter(Boolean).join("\n");
    if (md) setBody((b) => `${b.slice(0, at)}\n${md}\n${b.slice(at)}`);
  }

  async function removeFile(f: StoredFile) {
    if (!confirm(`Delete ${f.name}?`)) return;
    const { error: e } = await supabase.storage.from(IDEA_BUCKET).remove([`${idea.id}/${f.name}`]);
    if (e) return setError(e.message);
    await loadFiles();
  }

  /** ZIP: <slug>/idea.md + <slug>/assets/*. idea.md links assets by relative path, so Claude Code reads the folder as-is. */
  async function exportZip() {
    setError(null);
    const folder = slug(name);
    const md = [
      `# ${name}`, "",
      `- Status: ${IDEA_LABEL[status]}`,
      `- Exported: ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC`,
      ...(files.length ? ["- Files:", ...files.map((f) => `  - assets/${f.name} (${mb(f.size)} MB)`)] : []),
      "", "---", "", body, "",
    ].join("\n");
    const { data: signed, error: e } = files.length
      ? await supabase.storage.from(IDEA_BUCKET).createSignedUrls(files.map((f) => `${idea.id}/${f.name}`), 3600)
      : { data: [], error: null };
    if (e) return setError(e.message);

    async function* entries() {
      yield { name: `${folder}/idea.md`, input: md };
      for (const [i, f] of files.entries()) {
        setExporting(`${f.name} (${i + 1}/${files.length})`);
        const url = signed?.[i]?.signedUrl;
        if (!url) throw new Error(`Couldn't sign ${f.name}`);
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Couldn't download ${f.name}`);
        yield { name: `${folder}/assets/${f.name}`, input: res, size: f.size || undefined };
      }
    }

    try {
      setExporting("starting…");
      const zip = downloadZip(entries());
      const picker = (window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
      if (picker) {
        // Chrome/Edge: stream straight to disk (works for multi-GB recordings).
        const handle = await picker({ suggestedName: `${folder}.zip`, types: [{ description: "ZIP", accept: { "application/zip": [".zip"] } }] });
        await zip.body!.pipeTo(await handle.createWritable());
      } else {
        const blob = await zip.blob();
        const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${folder}.zip` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") setError(`Export failed: ${(err as Error).message}`);
    } finally {
      setExporting(null);
    }
  }

  const next = nextStatus(status);
  const step = IDEA_STATUSES.indexOf(status);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <Link href="/ideas" className="pg-meta hover:text-brand">← Video ideas</Link>
        <input value={name} onChange={(e) => setName(e.target.value)} aria-label="Idea name"
          className="w-full border-0 border-b-[3px] border-ink bg-transparent pb-1 font-slogan text-4xl uppercase leading-none outline-none focus:border-brand" />
        {/* Status as a numbered strip: click any step; current = red, done = ink. */}
        <div className="flex flex-wrap items-center gap-1">
          {IDEA_STATUSES.map((s, n) => (
            <button key={s} type="button" onClick={() => changeStatus(s)} aria-pressed={s === status}
              className={`border-2 px-2 py-1 text-[9px] font-bold uppercase tracking-[.14em] ${s === status ? "border-brand bg-brand text-paper" : n < step ? "border-ink bg-ink text-paper" : "border-ink/30 text-ink/55"}`}>
              {String(n + 1).padStart(2, "0")} {IDEA_LABEL[s]}
            </button>
          ))}
          {next && <button type="button" onClick={() => changeStatus(next)} className="pg-btn pg-btn-sm ml-2">Next: {IDEA_LABEL[next]} →</button>}
          <span className="pg-meta ml-auto">{save === "saving" ? "Saving…" : save === "error" ? "Not saved" : "Saved"}</span>
        </div>
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setPreview(false)} aria-pressed={!preview} className="pg-btn pg-btn-sm">Write</button>
            <button type="button" onClick={() => setPreview(true)} aria-pressed={preview} className="pg-btn pg-btn-sm">Preview</button>
            <span className="pg-meta ml-auto">Paste or drop images and files into the text · Markdown</span>
          </div>
          {preview ? (
            <div className="min-h-[32rem] border-2 border-ink bg-paper-2 p-6 leading-relaxed [&_a]:text-brand [&_a]:underline [&_h1]:font-slogan [&_h1]:text-3xl [&_h1]:uppercase [&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:border-b-[3px] [&_h2]:border-ink [&_h2]:pb-1 [&_h2]:font-slogan [&_h2]:text-xl [&_h2]:uppercase [&_h3]:mt-4 [&_h3]:font-bold [&_img]:my-3 [&_img]:max-h-[28rem] [&_img]:border-2 [&_img]:border-ink [&_li]:ml-5 [&_li]:list-disc [&_ol>li]:list-decimal [&_p]:my-2 [&_blockquote]:border-l-[6px] [&_blockquote]:border-brand [&_blockquote]:pl-3 [&_code]:bg-desk [&_code]:px-1">
              <ReactMarkdown
                components={{
                  img: ({ src, alt }) => {
                    const s = typeof src === "string" ? src : "";
                    const resolved = s.startsWith("assets/") ? urls[s.slice(7)] : s;
                    // eslint-disable-next-line @next/next/no-img-element
                    return resolved ? <img src={resolved} alt={alt ?? ""} /> : <span className="text-brand">[missing {s}]</span>;
                  },
                  a: ({ href, children }) => {
                    const h = href?.startsWith("assets/") ? urls[href.slice(7)] : href;
                    return <a href={h} target="_blank" rel="noreferrer">{children}</a>;
                  },
                }}
              >
                {body}
              </ReactMarkdown>
            </div>
          ) : (
            <textarea
              ref={textRef}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              onPaste={(e) => {
                const list = Array.from(e.clipboardData.files);
                if (list.length) { e.preventDefault(); void insertFiles(list); }
              }}
              onDrop={(e) => {
                const list = Array.from(e.dataTransfer.files);
                if (list.length) { e.preventDefault(); void insertFiles(list); }
              }}
              className="pg-input min-h-[32rem] p-5 font-mono text-sm leading-relaxed"
            />
          )}
        </section>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-20">
          <div className="pg-panel">
            <div className="mb-2 flex items-baseline justify-between">
              <span className="pg-meta">Files</span>
              <span className="font-slogan text-lg">{files.length}</span>
            </div>
            <p className="mb-3 text-xs text-ink/60">Screen recordings, screenshots, visual scripts. Up to 5 GB each.</p>
            <label className="pg-btn mb-3 w-full">
              + Add files
              <input type="file" multiple className="sr-only" onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length) void upload(l); }} />
            </label>
            {uploading.map((u) => (
              <div key={u.name} className="mb-2 text-xs">
                <div className="flex justify-between font-bold"><span className="truncate">{u.name}</span><span className="font-slogan">{u.pct}%</span></div>
                <div className="mt-1 h-1.5 bg-desk"><div className="h-full bg-brand" style={{ width: `${u.pct}%` }} /></div>
              </div>
            ))}
            <ul className="flex flex-col text-xs">
              {files.map((f) => (
                <li key={f.name} className="flex items-center gap-2 border-t border-ink/15 py-1.5">
                  <a href={urls[f.name]} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-bold underline" title={f.name}>{f.name}</a>
                  <span className="tabular-nums text-ink/55">{mb(f.size)} MB</span>
                  <button type="button" onClick={() => removeFile(f)} className="px-1 font-bold text-brand" aria-label={`Delete ${f.name}`}>×</button>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-col gap-2">
            <button type="button" onClick={exportZip} disabled={!!exporting || uploading.length > 0} className="pg-btn pg-btn-ink py-3 text-xs">
              {exporting ? `Exporting ${exporting}` : "Download ZIP for Claude ↓"}
            </button>
            <p className="text-xs text-ink/60">Unzips to a folder with <code>idea.md</code> + <code>assets/</code>. Claude reads text and images, not video. Recordings are in there for the editor.</p>
          </div>

          {status === "approved" && (
            <Link href={`/posts/new?title=${encodeURIComponent(name)}`} className="pg-btn pg-btn-primary py-3 text-xs">Create post from this idea →</Link>
          )}
          {error && <p className="border-l-[6px] border-brand bg-red-50 p-2 text-xs text-red-800">{error}</p>}
          <button type="button" disabled={pending} onClick={() => confirm("Delete this idea and all its files?") && startTransition(() => deleteIdeaAction(idea.id))} className="self-start text-[10px] font-bold uppercase tracking-[.16em] text-brand underline">
            Delete idea
          </button>
        </aside>
      </div>
    </div>
  );
}
