"use client";

import { useEffect, useRef } from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { Node } from "@tiptap/core";
import { Fragment, Slice } from "@tiptap/pm/model";
import Document from "@tiptap/extension-document";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import Bold from "@tiptap/extension-bold";
import Highlight from "@tiptap/extension-highlight";
import HardBreak from "@tiptap/extension-hard-break";
import { UndoRedo } from "@tiptap/extensions";
import { HIGHLIGHTS, docToMd, mdToDoc, tagLabel, type Highlight as Hl } from "@/lib/script-md";

/** A tagged file inside the text: a red pill with a short label. Stored as [@file](assets/file). */
const Tag = Node.create({
  name: "tag",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return { name: { default: "" }, img: { default: false } };
  },
  parseHTML() {
    return [{ tag: "span[data-tag]", getAttrs: (el) => ({ name: el.getAttribute("data-tag") ?? "", img: el.getAttribute("data-img") === "1" }) }];
  },
  renderHTML({ node }) {
    return ["span", { "data-tag": node.attrs.name, "data-img": node.attrs.img ? "1" : "0", class: "tag-pill", title: `${node.attrs.name} · click to preview` }, `@${tagLabel(node.attrs.name)}`];
  },
  renderText({ node }) {
    return `@${node.attrs.name}`;
  },
});

export type MentionAt = { start: number; q: string; x: number; y: number };
export type ScriptEditorHandle = {
  /** Insert tag pills at a position (default: the cursor). */
  insertTags: (tags: { name: string; img: boolean }[], at?: number) => void;
  /** Replace the typed "@query" (from start, length 1 + q) with a pill. */
  pickMention: (m: { start: number; q: string }, name: string) => void;
  pos: () => number;
};

type Callbacks = {
  onChange: (md: string) => void;
  onOpen: (name: string) => void;
  onFiles: (files: File[], at: number) => void;
  onMention: (m: MentionAt | null) => void;
  onKey: (e: KeyboardEvent) => boolean;
};

const SWATCH: Record<Hl, string> = { yellow: "#ffe45c", red: "#f7b8ae", blue: "#bfd0f5" };

export function ScriptEditor({ initial, handleRef, ...cb }: Callbacks & { initial: string; handleRef: React.RefObject<ScriptEditorHandle | null> }) {
  const wrap = useRef<HTMLDivElement>(null);
  // The editor is created once; it reaches the latest callbacks through this ref.
  const cbs = useRef(cb);
  useEffect(() => { cbs.current = cb; });

  const editor = useEditor({
    immediatelyRender: false,
    extensions: [Document, Paragraph, Text, Bold, HardBreak, UndoRedo, Highlight.configure({ multicolor: true }), Tag],
    content: mdToDoc(initial),
    editorProps: {
      attributes: { class: "script-ed pg-input min-h-[18rem] p-4 font-mono text-base leading-relaxed whitespace-pre-wrap outline-none md:min-h-[32rem] md:p-5 md:text-sm" },
      handleKeyDown: (_view, e) => cbs.current.onKey(e),
      handleClickOn: (_view, _pos, node) => {
        if (node.type.name !== "tag") return false;
        cbs.current.onOpen(node.attrs.name);
        return true;
      },
      handlePaste: (view, e) => {
        const files = Array.from(e.clipboardData?.files ?? []);
        if (!files.length) return false;
        cbs.current.onFiles(files, view.state.selection.from);
        return true;
      },
      handleDrop: (view, e, _slice, moved) => {
        const files = Array.from(e.dataTransfer?.files ?? []);
        if (moved || !files.length) return false;
        e.preventDefault();
        const at = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? view.state.selection.from;
        cbs.current.onFiles(files, at);
        return true;
      },
      // Copy out as the stored text (tags as links); paste plain text back in with its marks and tags.
      clipboardTextSerializer: (slice) => docToMd({ content: slice.content.toJSON() ?? [] }),
      clipboardTextParser: (text, _ctx, _plain, view) => {
        const doc = view.state.schema.nodeFromJSON(mdToDoc(text.replace(/\r\n?/g, "\n")));
        return new Slice(Fragment.from(doc.content), 1, 1);
      },
    },
    onUpdate: ({ editor: ed }) => cbs.current.onChange(docToMd(ed.getJSON())),
    onSelectionUpdate: ({ editor: ed }) => detect(ed),
    onBlur: ({ editor: ed }) => { setTimeout(() => { if (!ed.isFocused) cbs.current.onMention(null); }, 120); },
  });

  /** Typed "@query" right before the cursor → tell the parent where to show the file list. */
  function detect(ed: Editor) {
    const { selection } = ed.state;
    const { $from, empty, from } = selection;
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
    const m = /(^|[\s(])@([^\s@()[\]￼]*)$/.exec(before);
    if (!empty || !m || !wrap.current) return cbs.current.onMention(null);
    const start = from - m[2].length - 1;
    const c = ed.view.coordsAtPos(start);
    const r = wrap.current.getBoundingClientRect();
    cbs.current.onMention({ start, q: m[2], x: Math.max(0, Math.min(c.left - r.left, r.width - 330)), y: c.bottom - r.top });
  }

  useEffect(() => {
    if (!editor) return;
    handleRef.current = {
      insertTags: (tags, at) => {
        const nodes = tags.flatMap((t) => [{ type: "tag", attrs: t }, { type: "text", text: " " }]);
        if (at === undefined) editor.chain().focus().insertContent(nodes).run();
        else editor.chain().focus().insertContentAt(Math.min(at, editor.state.doc.content.size), nodes).run();
      },
      pickMention: (m, name) => {
        editor.chain().focus().insertContentAt({ from: m.start, to: m.start + 1 + m.q.length }, [{ type: "tag", attrs: { name, img: false } }, { type: "text", text: " " }]).run();
        cbs.current.onMention(null);
      },
      pos: () => editor.state.selection.from,
    };
    return () => { handleRef.current = null; };
  }, [editor, handleRef]);

  const state = useEditorState({
    editor,
    selector: ({ editor: ed }) => ({
      bold: !!ed?.isActive("bold"),
      color: (HIGHLIGHTS.find((c) => ed?.isActive("highlight", { color: c })) ?? null) as Hl | null,
    }),
  });

  // onMouseDown + preventDefault keeps the text selection while clicking the toolbar.
  const btn = (label: React.ReactNode, title: string, on: boolean, run: () => void, extra = "") => (
    <button type="button" title={title} aria-label={title} aria-pressed={on} onMouseDown={(e) => { e.preventDefault(); run(); }}
      className={`flex h-8 min-w-8 items-center justify-center border-2 px-2 text-sm font-bold ${on ? "border-ink bg-ink text-paper" : "border-ink/25 hover:border-ink"} ${extra}`}>
      {label}
    </button>
  );

  return (
    <div ref={wrap} className="relative">
      <div className="mb-1.5 flex items-center gap-1.5">
        {btn("B", "Bold (⌘/Ctrl+B)", !!state?.bold, () => editor?.chain().focus().toggleBold().run())}
        <span className="mx-1 h-5 w-px bg-ink/20" />
        {HIGHLIGHTS.map((c) => <span key={c}>{btn(
          <span className="block h-4 w-4 border border-ink/40" style={{ background: SWATCH[c] }} />,
          `Highlight ${c}`, state?.color === c, () => editor?.chain().focus().toggleHighlight({ color: c }).run(),
        )}</span>)}
        {btn("✕", "Clear formatting", false, () => editor?.chain().focus().unsetAllMarks().run(), "text-ink/60")}
      </div>
      <EditorContent editor={editor} />
    </div>
  );
}
