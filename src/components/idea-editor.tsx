"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import ReactMarkdown, { type Components } from "react-markdown";
import { downloadZip } from "client-zip";
import { createClient } from "@/lib/supabase/browser";
import { startUpload, uploads } from "@/lib/upload-store";
import { ScriptEditor, type ScriptEditorHandle } from "@/components/script-editor";
import { IDEA_BUCKET, IDEA_LABEL, IDEA_STATUSES, initialOf, nextStatus, ownerPill, safeFileName, slug, versionFileName, versionLabel, versionOf, type IdeaVersion, type IdeaStatus } from "@/lib/ideas";
import { addFeedbackAction, deleteFeedbackAction, deleteIdeaAction, setAssigneeAction, schedulePostsFromIdeaAction, updateIdeaAction, type Feedback } from "@/app/(app)/ideas/actions";

type Field = "body" | "fb" | "pop";
type Idea = { id: string; name: string; status: IdeaStatus; body: string; updated_at: string };
type StoredFile = { name: string; size: number; type: string };

const mb = (b: number) => (b / 1024 / 1024).toFixed(b < 10 * 1024 * 1024 ? 1 : 0);
const isImage = (type: string, name: string) => type.startsWith("image/") || /\.(png|jpe?g|gif|webp|avif)$/i.test(name);
/** Module-level so React's purity lint doesn't see it as render work. */
const pasteName = (ext: string) => `paste-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14)}.${ext}`;

const isVideo = (type: string, name: string) => type.startsWith("video/") || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(name);
const kind = (f: StoredFile) => (isImage(f.type, f.name) ? "IMG" : isVideo(f.type, f.name) ? "VID" : "FILE");

/** Pixel position of the caret inside a textarea (mirror-div technique), relative to the textarea's box. */
function caretXY(el: HTMLTextAreaElement, pos: number) {
  const cs = getComputedStyle(el);
  const div = document.createElement("div");
  for (const p of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "letterSpacing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth", "boxSizing", "tabSize"] as const)
    div.style[p] = cs[p];
  Object.assign(div.style, { position: "absolute", visibility: "hidden", whiteSpace: "pre-wrap", overflowWrap: "break-word", width: `${el.offsetWidth}px`, top: "0", left: "-9999px" });
  div.textContent = el.value.slice(0, pos);
  const mark = document.createElement("span");
  mark.textContent = "\u200b";
  div.appendChild(mark);
  document.body.appendChild(div);
  const out = { x: mark.offsetLeft, y: mark.offsetTop + mark.offsetHeight - el.scrollTop };
  div.remove();
  return out;
}

function uniqueName(name: string, taken: Set<string>) {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
  for (let i = 2; ; i++) if (!taken.has(`${base}-${i}${ext}`)) return `${base}-${i}${ext}`;
}

/** Square thumbnail: image, first frame of a video, or a type label. */
function Thumb({ f, url, size = "h-10 w-10" }: { f: StoredFile; url?: string; size?: string }) {
  const k = kind(f);
  if (url && k === "IMG")
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" loading="lazy" className={`${size} shrink-0 border border-ink object-cover`} />;
  if (url && k === "VID")
    return (
      <span className={`relative ${size} shrink-0 overflow-hidden border border-ink bg-ink`}>
        <video src={`${url}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
        <span className="absolute bottom-0 right-0 bg-ink px-0.5 text-[7px] font-bold text-paper">▶</span>
      </span>
    );
  return <span className={`flex ${size} shrink-0 items-center justify-center border border-ink text-[8px] font-bold tracking-[.1em]`}>{k}</span>;
}

/** Pop-up preview. Esc / backdrop closes, ← → steps through files. */
/** 75 -> "1:15", 3725 -> "1:02:05". */
const clock = (t: number) => {
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(Math.floor(t % 60)).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};
const enc = (n: string) => encodeURI(n);
/** The "[@file](assets/file)" a pop-up note starts with; redundant under that version's heading. */
const leadTag = (file: string) => new RegExp(`^\\[@[^\\]]*\\]\\(assets/${enc(file).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\)\\s*`);

function Lightbox({ files, urls, index, onIndex, onClose, onTag, videoRef, start, footer }: {
  files: StoredFile[]; urls: Record<string, string>; index: number;
  onIndex: (i: number) => void; onClose: () => void; onTag?: (f: StoredFile) => void;
  videoRef?: React.Ref<HTMLVideoElement>; start?: number; footer?: React.ReactNode;
}) {
  const f = files[index];
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.("textarea, input");
      if (e.defaultPrevented) return; // e.g. Esc that closed the @ list
      if (e.key === "Escape") onClose();
      else if (typing) return;
      else if (e.key === "ArrowRight") onIndex((index + 1) % files.length);
      else if (e.key === "ArrowLeft") onIndex((index - 1 + files.length) % files.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, files.length, onIndex, onClose]);
  if (!f) return null;
  const url = urls[f.name];
  const k = kind(f);
  const ver = versionOf(f.name);
  return (
    <div role="dialog" aria-modal="true" aria-label={f.name} onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/80 p-4">
      <div onClick={(e) => e.stopPropagation()} className="flex max-h-full w-full max-w-4xl flex-col overflow-y-auto border-2 border-ink bg-paper-2">
        <div className="flex items-center gap-2 border-b-2 border-ink bg-ink px-3 py-2 text-paper">
          <span className="text-[9px] font-bold tracking-[.16em] opacity-70">{ver ? versionLabel(ver).toUpperCase() : k}</span>
          <span className="min-w-0 flex-1 truncate text-sm font-bold" title={f.name}>{f.name}</span>
          <span className="text-xs tabular-nums opacity-70">{mb(f.size)} MB · {index + 1}/{files.length}</span>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-2 px-2 text-xl leading-none">×</button>
        </div>
        <div className="relative flex min-h-0 flex-1 items-center justify-center bg-desk p-3">
          {!url ? <p className="text-sm text-ink/60">Loading…</p>
            : k === "IMG" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={url} alt={f.name} className="max-h-[72vh] max-w-full border-2 border-ink object-contain" />
            ) : k === "VID" ? (
              <video key={url} ref={videoRef} src={url} controls autoPlay playsInline onLoadedMetadata={(e) => { if (start) e.currentTarget.currentTime = start; }} className="max-h-[60vh] max-w-full border-2 border-ink bg-ink" />
            ) : /\.pdf$/i.test(f.name) ? (
              <iframe src={url} title={f.name} className="h-[72vh] w-full border-2 border-ink bg-paper" />
            ) : (
              <p className="py-16 text-sm text-ink/60">No preview for this file type.</p>
            )}
          {files.length > 1 && <>
            <button type="button" onClick={() => onIndex((index - 1 + files.length) % files.length)} aria-label="Previous" className="absolute left-2 top-1/2 -translate-y-1/2 border-2 border-ink bg-paper-2 px-2 py-1 font-bold">←</button>
            <button type="button" onClick={() => onIndex((index + 1) % files.length)} aria-label="Next" className="absolute right-2 top-1/2 -translate-y-1/2 border-2 border-ink bg-paper-2 px-2 py-1 font-bold">→</button>
          </>}
        </div>
        <div className="flex items-center gap-2 border-t-2 border-ink px-3 py-2">
          {onTag && <button type="button" onClick={() => onTag(f)} className="pg-btn pg-btn-sm">@ Tag in text</button>}
          {url && <a href={url} download={f.name} className="pg-btn pg-btn-sm">Download ↓</a>}
          <span className="pg-meta ml-auto hidden sm:inline">Esc close · ← → browse</span>
        </div>
        {footer}
      </div>
    </div>
  );
}

export function IdeaEditor({ idea, feedback, me = "H", people = [], assignee = null }: {
  idea: Idea; feedback: Feedback[]; me?: string; people?: { id: string; name: string }[]; assignee?: string | null;
}) {
  const [owner, setOwner] = useState(assignee);
  async function changeOwner(id: string) {
    const prev = owner;
    setOwner(id);
    const res = await setAssigneeAction(idea.id, id);
    if (res.error) { setOwner(prev); setError(res.error); }
  }
  const supabase = useRef(createClient()).current;
  const [name, setName] = useState(idea.name);
  const [status, setStatus] = useState<IdeaStatus>(idea.status);
  const [body, setBody] = useState(idea.body);
  const [save, setSave] = useState<"saved" | "saving" | "error">("saved");
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"write" | "feedback">("write");
  const [thread, setThread] = useState(feedback);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const fbRef = useRef<HTMLTextAreaElement>(null);
  const popRef = useRef<HTMLTextAreaElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [popText, setPopText] = useState("");
  const [popState, setPopState] = useState<"idle" | "sending" | "sent">("idle");
  const [seek, setSeek] = useState<number | undefined>();
  const [files, setFiles] = useState<StoredFile[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const allUploads = useSyncExternalStore(uploads.subscribe, uploads.get, uploads.getServer);
  const mine = allUploads.filter((u) => u.group === idea.id);
  const uploading = mine.filter((u) => u.state === "uploading");
  const doneCount = mine.filter((u) => u.state === "done").length;
  const [exporting, setExporting] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const scriptRef = useRef<ScriptEditorHandle | null>(null);
  const first = useRef(true);
  const taken = useRef(new Set<string>());
  const [viewing, setViewing] = useState<number | null>(null);
  const openFile = (name: string, t?: number) => { const i = files.findIndex((x) => x.name === name); if (i >= 0) { setSeek(t); setViewing(i); } };

  /** Insert an @tag for a file at the cursor (from the pop-up). */
  function tagFile(f: StoredFile) {
    setViewing(null);
    if (tab !== "feedback") return scriptRef.current?.insertTags([{ name: f.name, img: false }]);
    const at = fbRef.current?.selectionStart ?? draft.length;
    const tag = `[@${f.name}](assets/${encodeURI(f.name)}) `;
    setDraft((b) => `${b.slice(0, at)}${tag}${b.slice(at)}`);
  }
  // @-mention: start = index of "@", q = text typed after it, i = highlighted row.
  const [mention, setMention] = useState<{ target: Field; start: number; q: string; i: number; x: number; y: number } | null>(null);
  const matches = mention ? files.filter((f) => f.name.toLowerCase().includes(mention.q.toLowerCase())).slice(0, 8) : [];

  /** Close the @ list after blur, unless focus came straight back (e.g. after clicking ⏱). */
  const closeMentionSoon = (e: React.FocusEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    setTimeout(() => { if (document.activeElement !== el) setMention(null); }, 120);
  };

  function detectMention(el: HTMLTextAreaElement, target: Field = "body") {
    const pos = el.selectionStart;
    const m = /(^|[\s(])@([^\s@()\[\]]*)$/.exec(el.value.slice(0, pos));
    if (!m || el.selectionEnd !== pos) return setMention(null);
    const start = pos - m[2].length - 1;
    const c = caretXY(el, start);
    const x = Math.max(0, Math.min(c.x, el.offsetWidth - 330)), y = c.y;
    setMention((cur) => ({ target, start, q: m[2], i: cur && cur.start === start && cur.target === target ? cur.i : 0, x, y }));
  }

  // The three text boxes that take @tags: script, feedback tab, feedback in the pop-up.
  const fields = { fb: [fbRef, draft, setDraft], pop: [popRef, popText, setPopText] } as const;

  function pickMention(f: StoredFile) {
    if (!mention) return;
    if (mention.target === "body") { scriptRef.current?.pickMention(mention, f.name); setMention(null); return; }
    const [ref, text, setText] = fields[mention.target];
    const el = ref.current;
    if (!el) return;
    const tag = `[@${f.name}](assets/${encodeURI(f.name)})`;
    const end = mention.start + 1 + mention.q.length;
    setText(`${text.slice(0, mention.start)}${tag} ${text.slice(end)}`);
    setMention(null);
    const caret = mention.start + tag.length + 1;
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(caret, caret); });
  }

  const loadFiles = useCallback(async () => {
    const { data, error: e } = await supabase.storage.from(IDEA_BUCKET).list(idea.id, { limit: 1000, sortBy: { column: "name", order: "asc" } });
    if (e) return setError(e.message);
    const list = (data ?? []).filter((f) => f.id).map((f) => ({ name: f.name, size: f.metadata?.size ?? 0, type: f.metadata?.mimetype ?? "" }));
    // Add, don't replace: names of uploads still in flight must stay reserved.
    for (const f of list) taken.current.add(f.name);
    for (const n of uploads.inFlight(idea.id)) taken.current.add(n);
    setFiles(list);
    if (list.length) {
      const { data: signed } = await supabase.storage.from(IDEA_BUCKET).createSignedUrls(list.map((f) => `${idea.id}/${f.name}`), 3600);
      setUrls(Object.fromEntries((signed ?? []).flatMap((s) => (s.signedUrl && s.path ? [[s.path.slice(idea.id.length + 1), s.signedUrl]] : []))));
    }
  }, [supabase, idea.id]);

  // Reload on mount and whenever one of this idea's uploads finishes (also if it finished while you were on another page).
  useEffect(() => { void loadFiles(); }, [loadFiles, doneCount]);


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

  /** Uploads files in parallel via the app-wide queue (keeps going if you leave this page); stored names in order, null for failures. */
  async function upload(list: File[]): Promise<(string | null)[]> {
    return Promise.all(list.map(async (f) => {
      const name = uniqueName(safeFileName(f.name), taken.current);
      taken.current.add(name);
      const stored = await startUpload({ bucket: IDEA_BUCKET, dir: idea.id, name, file: f, group: idea.id, href: `/ideas/${idea.id}`, taken: taken.current });
      if (!stored) {
        const failed = uploads.get().find((u) => u.group === idea.id && u.name === name && u.state === "error");
        if (failed) setError(`${name}: ${failed.error}`);
      }
      return stored;
    }));
  }

  const onCancelClick = (e: React.MouseEvent<HTMLButtonElement>) => uploads.cancel(e.currentTarget.dataset.id!);

  /** Paste/drop into the script: upload, then put a pill for each file where it was dropped. */
  async function insertFiles(list: File[], at: number) {
    const named = list.map((f) => (f.name && f.name !== "image.png" ? f : new File([f], pasteName(f.type.split("/")[1] || "png"), { type: f.type })));
    const stored = await upload(named);
    const tags = stored.flatMap((s, i) => (s ? [{ name: s, img: isImage(named[i].type, s) }] : []));
    if (tags.length) scriptRef.current?.insertTags(tags, at);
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
      if (thread.length) yield { name: `${folder}/feedback.md`, input: feedbackMarkdown() };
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

  // Edit versions (Draft edits from "For editing", Final edits from "Draft edit"): files named <kind>-v<n>--<name>.
  const versionsOf = (k: IdeaVersion["kind"]) => files
    .flatMap((f) => { const v = versionOf(f.name); return v && v.kind === k ? [{ f, v }] : []; })
    .sort((a, b) => a.v.n - b.v.n);
  const drafts = versionsOf("draft");
  const finals = versionsOf("final");
  const plainFiles = files.filter((f) => !versionOf(f.name));
  const showDrafts = step >= IDEA_STATUSES.indexOf("for_editing") || drafts.length > 0;
  const showFinals = step >= IDEA_STATUSES.indexOf("draft_edit") || finals.length > 0;

  function addVersions(k: IdeaVersion["kind"], list: File[]) {
    const pending = uploading.map((u) => versionOf(u.name)).filter((v) => v?.kind === k).map((v) => v!.n);
    let n = Math.max(0, ...versionsOf(k).map((x) => x.v.n), ...pending) + 1;
    void upload(list.map((f) => new File([f], versionFileName(k, n++, f.name), { type: f.type, lastModified: f.lastModified })));
  }

  const [scheduling, setScheduling] = useState(false);
  async function scheduleFromIdea() {
    setScheduling(true);
    setError(null);
    const res = await schedulePostsFromIdeaAction(idea.id); // redirects on success
    if (res?.error) { setError(res.error); setScheduling(false); }
  }

  const versionRow = (k: IdeaVersion["kind"], title: string, hint: string, list: { f: StoredFile; v: IdeaVersion }[]) => {
    const ups = uploading.filter((u) => versionOf(u.name)?.kind === k);
    const nextN = Math.max(0, ...list.map((x) => x.v.n), ...ups.map((u) => versionOf(u.name)!.n)) + 1;
    return (
      <section className="pg-panel"
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }}
        onDrop={(e) => { const l = Array.from(e.dataTransfer.files); if (l.length) { e.preventDefault(); addVersions(k, l); } }}>
        <div className="mb-3 flex flex-wrap items-baseline gap-3 border-b-[3px] border-ink pb-2">
          <h2 className="pg-h2">{title}</h2>
          <span className="font-slogan text-lg text-brand">{list.length}</span>
          <span className="text-xs text-ink/60">{hint}</span>
          <label className="pg-btn pg-btn-sm ml-auto cursor-pointer">
            + Upload v{nextN}
            <input type="file" multiple accept="video/*,image/*" className="sr-only"
              onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length) addVersions(k, l); }} />
          </label>
        </div>
        <div className="flex gap-3 overflow-x-auto pb-1">
          {list.map(({ f, v }) => (
            <div key={f.name} className="flex w-40 shrink-0 flex-col border-2 border-ink bg-paper">
              <button type="button" onClick={() => openFile(f.name)} title={`Preview ${f.name}`} className="relative block aspect-[9/16] w-full overflow-hidden bg-ink hover:opacity-85">
                {urls[f.name] && kind(f) === "VID" && <video src={`${urls[f.name]}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {urls[f.name] && kind(f) === "IMG" && <img src={urls[f.name]} alt="" className="h-full w-full object-cover" />}
                <span className="absolute left-0 top-0 bg-brand px-2 py-0.5 font-slogan text-xl leading-tight text-paper">V{v.n}</span>
                <span className="absolute bottom-1 right-1 bg-ink/80 px-1.5 text-xs text-paper">▶</span>
              </button>
              <div className="flex flex-col gap-1 p-2 text-xs">
                <span className="truncate font-bold" title={v.base}>{v.base}</span>
                <span className="tabular-nums text-ink/55">{mb(f.size)} MB</span>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => tagFile(f)} className="pg-btn pg-btn-sm flex-1">@ Tag</button>
                  <button type="button" onClick={() => removeFile(f)} className="px-2 font-bold text-brand" aria-label={`Delete ${versionLabel(v)}`}>×</button>
                </div>
              </div>
            </div>
          ))}
          {ups.map((u) => (
            <div key={u.id} className="flex aspect-[9/16] w-40 shrink-0 flex-col justify-end border-2 border-dashed border-ink/40 p-2 text-xs">
              <span className="font-slogan text-xl">V{versionOf(u.name)?.n}</span>
              <span className="truncate">{versionOf(u.name)?.base}</span>
              <div className="mt-1 h-1.5 bg-desk"><div className="h-full bg-brand" style={{ width: `${u.pct}%` }} /></div>
              <span className="mt-1 flex items-center justify-between">
                <span className="font-slogan">{u.pct}%</span>
                <button type="button" data-id={u.id} onClick={onCancelClick} className="text-[10px] font-bold uppercase tracking-[.14em] text-brand underline">Cancel</button>
              </span>
            </div>
          ))}
          {!list.length && !ups.length && (
            <label className="flex aspect-[9/16] w-40 shrink-0 cursor-pointer flex-col items-center justify-center gap-1 border-2 border-dashed border-ink/30 text-center text-xs text-ink/55 hover:border-ink">
              <span className="font-slogan text-2xl text-ink/40">V1</span>Upload or drop cuts<br />(several at once is fine)
              <input type="file" multiple accept="video/*,image/*" className="sr-only"
                onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length) addVersions(k, l); }} />
            </label>
          )}
        </div>
      </section>
    );
  };

  /** Arrow/Enter/Tab/Esc inside the @ dropdown. Returns true when the key was used. */
  function mentionKey(e: { key: string; preventDefault(): void }): boolean {
    if (!mention || !matches.length) { if (e.key === "Escape" && mention) { setMention(null); return true; } return false; }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const d = e.key === "ArrowDown" ? 1 : -1;
      setMention({ ...mention, i: (mention.i + d + matches.length) % matches.length });
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      pickMention(matches[Math.min(mention.i, matches.length - 1)]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setMention(null);
    } else return false;
    return true;
  }

  async function postNote(text: string): Promise<boolean> {
    const res = await addFeedbackAction(idea.id, text);
    if (res.error || !res.item) { setError(res.error ?? "Couldn't send."); return false; }
    setThread((t) => [...t, res.item!]);
    return true;
  }

  async function sendFeedback() {
    if (!draft.trim() || sending) return;
    setSending(true);
    const ok = await postNote(draft);
    setSending(false);
    if (ok) setDraft("");
  }

  /** From the pop-up: the version's tag on top, the note as a plain block underneath. */
  async function sendPop(f: StoredFile) {
    if (!popText.trim() || popState === "sending") return;
    setPopState("sending");
    const ok = await postNote(`[@${f.name}](assets/${enc(f.name)})\n\n${popText.trim()}`);
    setPopState(ok ? "sent" : "idle");
    if (ok) setPopText("");
  }

  /** Pause the video and drop its current moment into the note, as a link that reopens the video there. */
  function insertTimestamp(f: StoredFile) {
    const v = videoRef.current;
    if (!v) return;
    v.pause();
    const t = Math.floor(v.currentTime);
    const el = popRef.current;
    const at = el?.selectionStart ?? popText.length;
    const tag = `[⏱${clock(t)}](assets/${enc(f.name)}#t=${t}) `;
    setPopText((x) => `${x.slice(0, at)}${tag}${x.slice(at)}`);
    setPopState("idle");
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + tag.length, at + tag.length); });
  }

  /** Which version a note is about: the first draft/final file it tags. "" = general. */
  const versionKey = (text: string) => {
    for (const m of text.matchAll(/\]\(assets\/([^)#\s]+)/g)) { const n = decodeURI(m[1]); if (versionOf(n)) return n; }
    return "";
  };
  const groups = (() => {
    const map = new Map<string, Feedback[]>();
    for (const f of thread) { const k = versionKey(f.body); map.set(k, [...(map.get(k) ?? []), f]); }
    const rank = (k: string) => { const v = versionOf(k); return v ? (v.kind === "final" ? 0 : 1000) - v.n : 1e6; };
    return [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  })();

  /** Plain markdown for Claude Code: grouped by version, tags as file paths, timestamps as [m:ss]. */
  function feedbackMarkdown() {
    const stamp = (iso: string) => iso.slice(0, 16).replace("T", " ");
    const clean = (text: string, file: string) => text
      .replace(leadTag(file), "")
      .replace(/\[⏱([^\]]+)\]\(assets\/([^)#]+)#t=\d+\)/g, (_, t: string, n: string) => (decodeURI(n) === file ? `[${t}]` : `[${decodeURI(n)} ${t}]`))
      .replace(/!?\[@?[^\]]*\]\(assets\/([^)]+)\)/g, (_, n: string) => `\`assets/${decodeURI(n)}\``)
      .trim();
    const out = [
      `# Feedback: ${name}`, "",
      `Exported ${stamp(new Date().toISOString())} UTC · status: ${IDEA_LABEL[status]}.`,
      "Videos are in this idea's ZIP export under assets/ with the same names. [m:ss] = moment in that section's video.", "",
    ];
    for (const [file, notes] of groups) {
      const v = versionOf(file);
      out.push(v ? `## ${versionLabel(v)} · assets/${file}` : "## General", "");
      for (const n of notes) {
        out.push(`- **${n.author ?? "Someone"}** · ${stamp(n.created_at)}`);
        out.push(...clean(n.body, file).split("\n").map((l) => `  ${l}`), "");
      }
    }
    return out.join("\n");
  }

  function exportFeedback() {
    const blob = new Blob([feedbackMarkdown()], { type: "text/markdown" });
    const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${slug(name)}-feedback.md` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  async function removeFeedback(id: string) {
    if (!confirm("Delete this note?")) return;
    const res = await deleteFeedbackAction(id);
    if (res.error) return setError(res.error);
    setThread((t) => t.filter((x) => x.id !== id));
  }

  // Markdown with tagged files as chips that open the pop-up preview.
  const md: Components = {
                  img: ({ src, alt }) => {
                    const s = typeof src === "string" ? src : "";
                    const resolved = s.startsWith("assets/") ? urls[s.slice(7)] : s;
                    // eslint-disable-next-line @next/next/no-img-element
                    return resolved ? <img src={resolved} alt={alt ?? ""} className="cursor-zoom-in" onClick={() => openFile(decodeURI(s.slice(7)))} /> : <span className="text-brand">[missing {s}]</span>;
                  },
                  a: ({ href, children }) => {
                    if (href?.startsWith("assets/")) {
                      const [path, frag] = href.slice(7).split("#");
                      const file = decodeURI(path);
                      const f = files.find((x) => x.name === file);
                      const t = /^t=(\d+)/.exec(frag ?? "")?.[1];
                      if (t) return (
                        <button type="button" onClick={() => f && openFile(file, Number(t))} title={f ? `Play ${file} from ${clock(Number(t))}` : `${file} was deleted`}
                          className="mx-0.5 inline-flex items-center border-2 border-cobalt bg-cobalt px-1.5 py-px align-middle text-xs font-bold tabular-nums text-paper hover:opacity-85">
                          {children}
                        </button>
                      );
                      // Tagged asset: ink chip; videos/images open the signed file in a new tab.
                      return (
                        <button type="button" onClick={() => f && openFile(file)} title={f ? `Preview ${file}` : `${file} was deleted`}
                          className={`mx-0.5 inline-flex items-center gap-1 border-2 px-1.5 py-px align-middle text-xs font-bold ${f ? "border-ink bg-ink text-paper hover:opacity-85" : "cursor-default border-dashed border-brand text-brand"}`}>
                          {f && (kind(f) === "IMG" || kind(f) === "VID") && <Thumb f={f} url={urls[file]} size="h-5 w-5" />}
                          <span className="text-[8px] uppercase tracking-[.14em] opacity-70">{!f ? "MISSING" : versionOf(file) ? versionLabel(versionOf(file)!) : kind(f)}</span>{children}
                        </button>
                      );
                    }
                    return <a href={href} target="_blank" rel="noreferrer">{children}</a>;
                  },
                };

  const mentionBox = mention && (
              <div role="listbox" className="absolute z-20 w-80 max-w-[calc(100%-1rem)] border-2 border-ink bg-paper-2"
                style={{ left: mention.x, top: mention.y + 4 }}>
                <p className="border-b-2 border-ink bg-ink px-2 py-1 text-[9px] font-bold uppercase tracking-[.2em] text-paper">
                  Tag a file{mention.q && ` · “${mention.q}”`}
                </p>
                {matches.length ? matches.map((f, n) => (
                  <button key={f.name} type="button" role="option" aria-selected={n === mention.i}
                    onMouseDown={(e) => { e.preventDefault(); pickMention(f); }}
                    onMouseEnter={() => setMention({ ...mention, i: n })}
                    className={`flex w-full items-center gap-2 px-2 py-1.5 text-left text-xs ${n === mention.i ? "bg-brand text-paper" : ""}`}>
                    <Thumb f={f} url={urls[f.name]} size="h-8 w-8" />
                    <span className="min-w-0 flex-1 truncate font-bold">{f.name}</span>
                    <span className="tabular-nums opacity-60">{mb(f.size)} MB</span>
                  </button>
                )) : (
                  <p className="px-2 py-2 text-xs text-ink/60">{files.length ? "No file matches." : "No files yet. Add some in the Files panel →"}</p>
                )}
                <p className="border-t border-ink/20 px-2 py-1 text-[9px] font-bold uppercase tracking-[.14em] text-ink/45">↑↓ choose · Enter tag · Esc close</p>
              </div>
  );

  const feedbackView = (
    <div className="flex flex-col border-2 border-ink bg-paper-2">
      <div className="flex min-h-[12rem] flex-col gap-3 p-3 md:min-h-[24rem] md:p-4">
        {thread.length === 0 ? <p className="py-10 text-center text-sm text-ink/50">No feedback yet. Leave a note here, or open a draft/final version and write under the video.</p>
          : <div className="flex items-center gap-2"><span className="pg-meta flex-1">By version</span><button type="button" onClick={exportFeedback} className="pg-btn pg-btn-ink pg-btn-sm" title="One .md file for Claude Code, grouped by version, with timestamps">Export ↓</button></div>}
        {groups.map(([file, notes]) => (
          <section key={file || "general"} className="flex flex-col gap-2">
            <h3 className="flex items-center gap-2 border-b-2 border-ink pb-1">
              <span className="font-slogan text-lg uppercase">{versionOf(file) ? versionLabel(versionOf(file)!) : "General"}</span>
              {file && <span className="min-w-0 flex-1 truncate text-xs text-ink/55">{versionOf(file)!.base}</span>}
              {file && files.some((x) => x.name === file) && <button type="button" onClick={() => openFile(file)} className="pg-btn pg-btn-sm ml-auto">▶ Open</button>}
            </h3>
        {notes.map((f) => (
          <article key={f.id} className={`max-w-[92%] border-2 border-ink p-2.5 ${f.mine ? "self-end bg-paper" : "self-start bg-desk"}`}>
            <header className="mb-1 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[.14em]">
              <span className={f.mine ? "text-brand" : "text-cobalt"}>{f.author ?? "Someone"}</span>
              <time className="font-normal text-ink/50" dateTime={f.created_at}>{new Date(f.created_at).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</time>
              {f.mine && <button type="button" onClick={() => removeFeedback(f.id)} aria-label="Delete note" className="ml-auto text-ink/40 hover:text-brand">✕</button>}
            </header>
            <div className="break-words text-sm leading-relaxed [&_a]:text-brand [&_a]:underline [&_img]:my-2 [&_img]:max-h-60 [&_img]:border-2 [&_img]:border-ink [&_li]:ml-5 [&_li]:list-disc [&_p]:my-1">
              <ReactMarkdown components={md}>{(file ? f.body.replace(leadTag(file), "") : f.body).replace(/\n/g, "  \n")}</ReactMarkdown>
            </div>
            {f.done && (f.done.file && f.done.file !== file && versionOf(f.done.file)
              ? <button type="button" onClick={() => openFile(f.done!.file!)} className="mt-1.5 text-[10px] font-bold uppercase tracking-[.14em] text-[#2f8f5b] hover:underline">✓ Done → {versionLabel(versionOf(f.done.file)!)}</button>
              : f.done.file !== file && <p className="mt-1.5 text-[10px] font-bold uppercase tracking-[.14em] text-[#2f8f5b]">✓ Done</p>)}
          </article>
        ))}
          </section>
        ))}
      </div>
      <div className="relative border-t-2 border-ink p-2">
        <textarea
          ref={fbRef}
          value={draft}
          rows={3}
          placeholder="Your feedback… (@ to tag a file)"
          onChange={(e) => { setDraft(e.target.value); detectMention(e.target, "fb"); }}
          onClick={(e) => detectMention(e.currentTarget, "fb")}
          onBlur={closeMentionSoon}
          onKeyDown={(e) => {
            if (mentionKey(e)) return;
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void sendFeedback(); }
          }}
          className="pg-input w-full p-2 text-sm"
        />
        {mention?.target === "fb" && mentionBox}
        <div className="mt-2 flex items-center gap-2">
          <span className="pg-meta hidden sm:inline">Ctrl/⌘ + Enter to send</span>
          <button type="button" onClick={() => void sendFeedback()} disabled={!draft.trim() || sending} className="pg-btn pg-btn-primary pg-btn-sm ml-auto">{sending ? "Sending…" : "Send"}</button>
        </div>
      </div>
    </div>
  );

  const viewed = viewing !== null ? files[viewing] : undefined;
  const popFooter = viewed && versionOf(viewed.name) && (
    <div className="flex flex-col gap-2 border-t-2 border-ink p-3">
      <label className="pg-meta" htmlFor="pop-fb">Feedback on this version</label>
      <div className="relative">
        <textarea id="pop-fb" ref={popRef} value={popText} rows={3} placeholder="What to change… (@ tags a file or visual, ⏱ adds the moment)"
          onChange={(e) => { setPopText(e.target.value); setPopState("idle"); detectMention(e.target, "pop"); }}
          onClick={(e) => detectMention(e.currentTarget, "pop")}
          onBlur={closeMentionSoon}
          onKeyDown={(e) => {
            if (mentionKey(e)) return;
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void sendPop(viewed); }
          }}
          className="pg-input w-full p-2 text-sm" />
        {mention?.target === "pop" && mentionBox}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {kind(viewed) === "VID" && <button type="button" onClick={() => insertTimestamp(viewed)} className="pg-btn pg-btn-sm" title="Pause and insert the current moment">⏱ Timestamp</button>}
        {popState === "sent" && <span className="text-xs font-bold text-brand">Sent ✓ it&apos;s in the Feedback tab</span>}
        <button type="button" onClick={() => void sendPop(viewed)} disabled={!popText.trim() || popState === "sending"} className="pg-btn pg-btn-primary pg-btn-sm ml-auto">{popState === "sending" ? "Sending…" : "Send feedback"}</button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-3">
        <Link href="/ideas" className="pg-meta hover:text-brand">← Content</Link>
        <input data-big value={name} onChange={(e) => setName(e.target.value)} aria-label="Idea name"
          className="w-full border-0 border-b-[3px] border-ink bg-transparent pb-1 font-slogan text-2xl uppercase leading-none outline-none focus:border-brand sm:text-4xl" />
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

      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className="flex flex-col gap-2">
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setTab("write")} aria-pressed={tab === "write"} className="pg-btn pg-btn-sm">Write</button>
            <button type="button" onClick={() => setTab("feedback")} aria-pressed={tab === "feedback"} className="pg-btn pg-btn-sm">Feedback{thread.length > 0 && ` · ${thread.length}`}</button>
            <span className="pg-meta ml-auto hidden sm:inline">Type @ to tag a file · Paste or drop files</span>
            <span className="pg-meta ml-auto sm:hidden">Type @ to tag a file</span>
          </div>
          {tab === "feedback" ? feedbackView : (
            <div className="relative">
            <ScriptEditor initial={idea.body} me={me} handleRef={scriptRef}
              onChange={setBody}
              onOpen={(n) => openFile(n)}
              onFiles={(l, at) => void insertFiles(l, at)}
              onMention={(m) => setMention((cur) => (m ? { target: "body", ...m, i: cur?.target === "body" && cur.start === m.start ? cur.i : 0 } : cur?.target === "body" ? null : cur))}
              onKey={mentionKey} />
            {mention?.target === "body" && mentionBox}
            </div>
          )}
        </section>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-20">
          {people.length > 0 && (
            <div className="flex items-center gap-2">
              <span className="pg-meta mr-1">Waiting on</span>
              {people.map((p) => (
                <button key={p.id} type="button" onClick={() => void changeOwner(p.id)} aria-pressed={owner === p.id}
                  className={`flex flex-1 items-center justify-center gap-2 border-2 py-2 text-xs font-bold uppercase tracking-[.14em] ${owner === p.id ? "border-ink bg-ink text-paper" : "border-ink/25 hover:border-ink"}`}>
                  <span className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-extrabold ${ownerPill(p.name)}`}>{initialOf(p.name)}</span>
                  {p.name}
                </button>
              ))}
            </div>
          )}
          <div className="pg-panel">
            <div className="mb-2 flex items-baseline justify-between">
              <span className="pg-meta">Files</span>
              <span className="font-slogan text-lg">{plainFiles.length}</span>
            </div>
            <p className="mb-3 text-xs text-ink/60">Screen recordings, screenshots, visual scripts. Up to 5 GB each.</p>
            <label className="pg-btn mb-3 w-full">
              + Add files
              <input type="file" multiple className="sr-only" onChange={(e) => { const l = Array.from(e.target.files ?? []); e.target.value = ""; if (l.length) void upload(l); }} />
            </label>
            {uploading.filter((u) => !versionOf(u.name)).map((u) => (
              <div key={u.id} className="mb-2 text-xs">
                <div className="flex justify-between gap-2 font-bold"><span className="truncate">{u.name}</span><span className="flex items-center gap-2"><span className="font-slogan">{u.pct}%</span><button type="button" data-id={u.id} onClick={onCancelClick} className="text-brand" aria-label={`Cancel ${u.name}`}>×</button></span></div>
                <div className="mt-1 h-1.5 bg-desk"><div className="h-full bg-brand" style={{ width: `${u.pct}%` }} /></div>
              </div>
            ))}
            <ul className="flex flex-col text-xs">
              {plainFiles.map((f) => (
                <li key={f.name} className="flex items-center gap-2 border-t border-ink/15 py-1.5">
                  <button type="button" onClick={() => openFile(f.name)} className="flex min-w-0 flex-1 items-center gap-2 text-left hover:opacity-85" title={`Preview ${f.name}`}>
                    <Thumb f={f} url={urls[f.name]} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-bold">{f.name}</span>
                      <span className="tabular-nums text-ink/55">{kind(f)} · {mb(f.size)} MB</span>
                    </span>
                  </button>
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
            <div className="flex flex-col gap-1">
              {finals.length ? (
                <button type="button" onClick={() => void scheduleFromIdea()} disabled={scheduling} className="pg-btn pg-btn-primary py-3 text-xs">
                  {scheduling ? "Creating posts…" : finals.length > 1 ? `Schedule ${finals.length} versions →` : "Schedule this →"}
                </button>
              ) : (
                <Link href={`/posts/new?idea=${idea.id}`} className="pg-btn pg-btn-primary py-3 text-xs">Schedule this →</Link>
              )}
              <p className="text-xs text-ink/60">
                {finals.length > 1
                  ? `Creates one post per final version (V1–V${finals.at(-1)!.v.n}), each with its own title + caption drafted from the script.`
                  : "Opens a post with the title + caption drafted from this script."}
              </p>
            </div>
          )}
          {error && <p className="border-l-[6px] border-brand bg-red-50 p-2 text-xs text-red-800">{error}</p>}
          <button type="button" disabled={pending} onClick={() => confirm("Delete this idea and all its files?") && startTransition(() => deleteIdeaAction(idea.id))} className="self-start text-[10px] font-bold uppercase tracking-[.16em] text-brand underline">
            Delete idea
          </button>
        </aside>
      </div>
      {showDrafts && versionRow("draft", "Draft edits", "Pick or drop several files at once: they upload together as V1, V2, V3… Click to watch, @ Tag to reference.", drafts)}
      {showFinals && versionRow("final", "Final edits", "Pick or drop several at once. One post per final version when you schedule.", finals)}

      {viewing !== null && files[viewing] && (
        <Lightbox files={files} urls={urls} index={viewing} onIndex={(i) => { setSeek(undefined); setViewing(i); }} onClose={() => setViewing(null)} onTag={tagFile}
          videoRef={videoRef} start={seek} footer={popFooter} />
      )}
    </div>
  );
}
