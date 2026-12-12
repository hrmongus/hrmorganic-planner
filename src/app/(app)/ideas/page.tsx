import Link from "next/link";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { BOARD_STATUSES, IDEA_LABEL, initialOf, normStatus, ownerPill, type IdeaStatus } from "@/lib/ideas";
import { createIdeaAction } from "./actions";

type Row = { id: string; name: string; status: IdeaStatus; updated_at: string; assignee?: string | null; profiles: { name: string } | { name: string }[] | null };

const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export default async function IdeasPage({ searchParams }: { searchParams: Promise<{ view?: string; error?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const view = sp.view === "list" ? "list" : "board";
  const admin = createAdminClient();
  const cols = "id, name, status, updated_at, profiles!ideas_created_by_fkey(name)";
  const first = await admin.from("ideas").select(`${cols}, assignee`).order("updated_at", { ascending: false });
  // Before the assignee migration runs, load the board without owners.
  const { data, error } = first.error && /assignee/.test(first.error.message)
    ? await admin.from("ideas").select(cols).order("updated_at", { ascending: false })
    : first;
  const { data: people } = await admin.from("profiles").select("id, name");
  const owner = (r: Row) => people?.find((p) => p.id === r.assignee)?.name ?? null;
  const pill = (r: Row) => { const o = owner(r); return o ? <span title={`Waiting on ${o}`} className={`inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full px-1.5 text-[10px] font-extrabold ${ownerPill(o)}`}>{initialOf(o)}</span> : null; };
  const ideas = ((data ?? []) as Row[]).map((i) => ({ ...i, status: normStatus(i.status) }));
  const by = (r: Row) => (Array.isArray(r.profiles) ? r.profiles[0]?.name : r.profiles?.name) ?? "";
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <p className="pg-meta mb-1">{ideas.filter((i) => i.status !== "posted").length} in the pipeline · <Link href="/ideas?view=list" className="underline">{ideas.filter((i) => i.status === "posted").length} posted</Link></p>
          <h1 className="pg-h1">Content<span className="text-brand">.</span></h1>
        </div>
        <form action={createIdeaAction} className="flex w-full gap-0 sm:w-auto">
          <input name="name" required placeholder="New idea, name it…" className="pg-input min-w-0 flex-1 border-r-0 sm:w-72 sm:flex-none" />
          <button className="pg-btn pg-btn-primary">+ Add</button>
        </form>
        <div className="ml-auto flex gap-1">
          <Link href="/ideas" aria-pressed={view === "board"} className="pg-btn pg-btn-sm">Board</Link>
          <Link href="/ideas?view=list" aria-pressed={view === "list"} className="pg-btn pg-btn-sm">List</Link>
        </div>
      </div>

      {(sp.error || error) && (
        <p className="border-l-[6px] border-brand bg-red-50 p-3 text-sm text-red-800">
          {sp.error ?? error?.message}
          {/ideas/.test(sp.error ?? error?.message ?? "") && " — the ideas migration hasn't been run in Supabase yet."}
        </p>
      )}

      {view === "board" ? (
        <div className="flex gap-3 overflow-x-auto pb-4">
          {BOARD_STATUSES.map((s, n) => {
            const col = ideas.filter((i) => i.status === s);
            const last = n === BOARD_STATUSES.length - 1;
            return (
              <div key={s} className="flex w-60 shrink-0 flex-col gap-2">
                <div className={`flex items-baseline gap-2 border-b-[3px] pb-1.5 ${last ? "border-brand" : "border-ink"}`}>
                  <span className={`font-slogan text-sm ${last ? "text-brand" : "text-ink/40"}`}>№{String(n + 1).padStart(2, "0")}</span>
                  <h2 className="pg-h2 text-base">{IDEA_LABEL[s]}</h2>
                  <span className="ml-auto font-slogan text-base text-ink/50">{col.length}</span>
                </div>
                {col.map((i) => (
                  <Link key={i.id} href={`/ideas/${i.id}`} className={`border-2 p-2.5 hover:opacity-85 ${last ? "border-brand bg-brand text-paper" : "border-ink bg-paper-2"}`}>
                    <p className="flex items-start gap-2 font-bold leading-snug"><span className="flex-1">{i.name}</span>{pill(i)}</p>
                    <p className={`mt-1.5 text-[9px] font-bold uppercase tracking-[.16em] ${last ? "text-paper/75" : "text-ink/55"}`}>{by(i)} · {date(i.updated_at)}</p>
                  </Link>
                ))}
                {!col.length && <div className="border-2 border-dashed border-ink/20 p-3 text-center text-[9px] font-bold uppercase tracking-[.16em] text-ink/35">Empty</div>}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="pg-panel max-w-4xl">
          <table className="pg-table">
            <thead><tr><th>Name</th><th>Status</th><th>Waiting on</th><th>By</th><th>Updated</th></tr></thead>
            <tbody>
              {ideas.map((i) => (
                <tr key={i.id}>
                  <td><Link href={`/ideas/${i.id}`} className="font-bold underline">{i.name}</Link></td>
                  <td><span className={`pg-tag ${i.status === "posted" ? "pg-tag-cobalt" : i.status === "approved" ? "pg-tag-red" : "pg-tag-outline"}`}>{IDEA_LABEL[i.status]}</span></td>
                  <td>{pill(i) ?? <span className="text-ink/35">–</span>}</td>
                  <td>{by(i)}</td>
                  <td className="tabular-nums">{date(i.updated_at)}</td>
                </tr>
              ))}
              {!ideas.length && <tr><td colSpan={5} className="py-8"><span className="pg-statement text-ink/60">No ideas yet. Write one down<span className="text-brand">.</span></span></td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
