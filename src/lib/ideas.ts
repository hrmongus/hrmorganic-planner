// Shared (client + server) definitions for the video ideas board.
export const IDEA_STATUSES = [
  "idea", "draft", "script_approved", "recorded", "for_editing", "draft_edit", "approved", "posted",
] as const;
/** Board columns: "posted" is stored and shown in List, but has no column. */
export const BOARD_STATUSES = IDEA_STATUSES.filter((s) => s !== "posted");
export type IdeaStatus = (typeof IDEA_STATUSES)[number];

export const IDEA_LABEL: Record<IdeaStatus, string> = {
  idea: "Idea",
  draft: "Draft",
  script_approved: "Script approved",
  recorded: "Recorded",
  for_editing: "For editing",
  draft_edit: "Draft edit",
  approved: "Approved",
  posted: "Posted",
};

/** Old rows saved as "script_draft" (removed status) read as "draft" until the migration rewrites them. */
export const normStatus = (s: string): IdeaStatus => ((IDEA_STATUSES as readonly string[]).includes(s) ? (s as IdeaStatus) : "draft");

export const IDEA_BUCKET = "idea-files";
export const IDEA_TEMPLATE = "## Idea\n\n\n## Script\n\n\n## Notes\n";

export const nextStatus = (s: IdeaStatus): IdeaStatus | null => IDEA_STATUSES[IDEA_STATUSES.indexOf(s) + 1] ?? null;

/** Filesystem/markdown-safe file name (no spaces, so `assets/<name>` links work unescaped). */
export function safeFileName(name: string) {
  const clean = name.normalize("NFKD").replace(/[^\w.\-]+/g, "_").replace(/^_+/, "");
  return (clean || "file").slice(-80);
}

/** Edit versions are plain files named draft-v<n>--<name> / final-v<n>--<name> in the idea's folder. */
export type IdeaVersion = { kind: "draft" | "final"; n: number; base: string };
export function versionOf(name: string): IdeaVersion | null {
  const m = /^(draft|final)-v(\d+)--(.+)$/.exec(name);
  return m ? { kind: m[1] as IdeaVersion["kind"], n: Number(m[2]), base: m[3] } : null;
}
export const versionLabel = (v: IdeaVersion) => `${v.kind === "draft" ? "Draft" : "Final"} v${v.n}`;
export const versionFileName = (kind: IdeaVersion["kind"], n: number, original: string) => `${kind}-v${n}--${safeFileName(original).slice(-60)}`;

export function slug(name: string) {
  return name.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/\s+/g, "-").toLowerCase().slice(0, 60) || "idea";
}

/** Owner pill: first letter of the name; Hrmo red, Viktoria yellow. */
export const initialOf = (name: string) => (name.trim()[0] ?? "?").toUpperCase();
export const ownerPill = (name: string) =>
  initialOf(name) === "H" ? "bg-brand text-paper" : initialOf(name) === "V" ? "bg-[#ffd23f] text-ink" : "bg-ink text-paper";
