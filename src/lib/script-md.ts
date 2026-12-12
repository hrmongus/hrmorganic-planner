import { versionLabel, versionOf } from "@/lib/ideas";

/**
 * The idea script is stored as plain text with a few marks, so Claude, the ZIP export and the AI drafts read it as-is:
 *   **bold**   <mark>yellow</mark>   <mark class="red">red</mark>   <mark class="blue">blue</mark>
 *   <comment by="H">a note from Hrmo</comment>
 *   [@file](assets/file)  tagged file      ![file](assets/file)  tagged image
 * One line = one paragraph in the editor.
 */
export const HIGHLIGHTS = ["yellow", "red", "blue"] as const;
export type Highlight = (typeof HIGHLIGHTS)[number];

type Mark = { type: "bold" } | { type: "highlight"; attrs: { color: Highlight } } | { type: "comment"; attrs: { by: string } };
type Inline = { type: "text"; text: string; marks?: Mark[] } | { type: "tag"; attrs: { name: string; img: boolean } } | { type: "hardBreak" } | { type: "cbadge"; attrs: { by: string } };
type Block = { type: "paragraph"; content?: Inline[] };
export type DocJSON = { type: "doc"; content: Block[] };

const TOKEN = /<comment by="([A-Z])">([\s\S]*?)<\/comment>|\*\*([\s\S]+?)\*\*|<mark(?: class="(yellow|red|blue)")?>([\s\S]*?)<\/mark>|(!?)\[@?([^\]]*)\]\(assets\/([^)\s]+)\)/g;

const decode = (s: string) => { try { return decodeURI(s); } catch { return s; } };

function inline(s: string, marks: Mark[]): Inline[] {
  const out: Inline[] = [];
  const text = (t: string) => { if (t) out.push(marks.length ? { type: "text", text: t, marks } : { type: "text", text: t }); };
  let last = 0;
  for (const m of s.matchAll(new RegExp(TOKEN.source, "g"))) {
    text(s.slice(last, m.index));
    if (m[1] !== undefined) out.push({ type: "cbadge", attrs: { by: m[1] } }, ...inline(m[2], [...marks, { type: "comment", attrs: { by: m[1] } }]));
    else if (m[3] !== undefined) out.push(...inline(m[3], [...marks, { type: "bold" }]));
    else if (m[5] !== undefined) out.push(...inline(m[5], [...marks, { type: "highlight", attrs: { color: (m[4] as Highlight) ?? "yellow" } }]));
    else out.push({ type: "tag", attrs: { name: decode(m[8]), img: m[6] === "!" } });
    last = m.index + m[0].length;
  }
  text(s.slice(last));
  return out;
}

export function mdToDoc(md: string): DocJSON {
  return {
    type: "doc",
    content: md.split("\n").map((line) => {
      const content = inline(line, []);
      return content.length ? { type: "paragraph", content } : { type: "paragraph" };
    }),
  };
}

type AnyNode = { type?: string; text?: string; attrs?: Record<string, unknown>; marks?: { type: string; attrs?: Record<string, unknown> }[]; content?: AnyNode[] };

function inlineMd(n: AnyNode): string {
  if (n.type === "tag") {
    const name = String(n.attrs?.name ?? "");
    return n.attrs?.img ? `![${name}](assets/${encodeURI(name)})` : `[@${name}](assets/${encodeURI(name)})`;
  }
  if (n.type === "hardBreak") return "\n";
  if (n.type === "cbadge") return ""; // the <comment> wrapper carries the initial; the badge is redrawn on load
  const t = n.text ?? "";
  return t && n.marks?.some((m) => m.type === "bold") ? `**${t}**` : t;
}

const colorOf = (n: AnyNode) => {
  const hl = n.marks?.find((m) => m.type === "highlight");
  return hl ? String(hl.attrs?.color ?? "yellow") : null;
};

/** Inline nodes to text; neighbours with the same highlight share one <mark>. */
function runMd(nodes: AnyNode[]): string {
  let out = "";
  for (let i = 0; i < nodes.length; ) {
    const c = colorOf(nodes[i]);
    let j = i + 1;
    while (j < nodes.length && colorOf(nodes[j]) === c) j++;
    const inner = nodes.slice(i, j).map(inlineMd).join("");
    out += c ? `<mark${c === "yellow" ? "" : ` class="${c}"`}>${inner}</mark>` : inner;
    i = j;
  }
  return out;
}

const commentOf = (n: AnyNode) =>
  n.type === "cbadge" ? String(n.attrs?.by ?? "") : String(n.marks?.find((m) => m.type === "comment")?.attrs?.by ?? "") || null;

/** Comments wrap everything else: <comment by="H">…highlights, bold, tags…</comment>. */
function lineMd(nodes: AnyNode[]): string {
  let out = "";
  for (let i = 0; i < nodes.length; ) {
    const by = commentOf(nodes[i]);
    let j = i + 1;
    // A new badge starts a new comment, even right after another one.
    while (j < nodes.length && commentOf(nodes[j]) === by && nodes[j].type !== "cbadge") j++;
    const inner = runMd(nodes.slice(i, j));
    out += by ? `<comment by="${by}">${inner}</comment>` : inner;
    i = j;
  }
  return out;
}

/** Editor JSON (a doc, or a clipboard slice of blocks or bare inline nodes) back to the stored text. */
export function docToMd(doc: AnyNode): string {
  const nodes = doc.content ?? [];
  if (nodes.length && nodes.every((n) => n.type !== "paragraph")) return lineMd(nodes);
  return nodes.map((p) => lineMd(p.content ?? [])).join("\n");
}

/** Script without comments and formatting: what the AI copywriter reads. */
export function plainScript(md: string) {
  return md.replace(/<comment by="[A-Z]">[\s\S]*?<\/comment>/g, "").replace(/<\/?mark[^>]*>/g, "").replace(/\*\*([\s\S]+?)\*\*/g, "$1");
}

/** Short pill text: "Final v2" for edit versions, the file name without extension (trimmed) otherwise. */
export function tagLabel(name: string) {
  const v = versionOf(name);
  if (v) return versionLabel(v);
  const dot = name.lastIndexOf(".");
  const base = dot > 0 ? name.slice(0, dot) : name;
  return base.length > 18 ? `${base.slice(0, 17)}…` : base;
}
