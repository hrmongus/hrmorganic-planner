import Link from "next/link";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { IDEA_LABEL, IDEA_STATUSES, type IdeaStatus } from "@/lib/ideas";
import { createIdeaAction } from "./actions";

type Row = { id: string; name: string; status: IdeaStatus; updated_at: string; profiles: { name: string } | { name: string }[] | null };

const date = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export default async function IdeasPage({ searchParams }: { searchParams: Promise<{ view?: string; error?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const view = sp.view === "list" ? "list" : "board";
  const { data, error } = await createAdminClient()
    .from("ideas").select("id, name, status, updated_at, profiles!ideas_created_by_fkey(name)").order("updated_at", { ascending: false });
  const ideas = (data ?? []) as Row[];
  const by = (r: Row) => (Array.isArray(r.profiles) ? r.profiles[0]?.name : r.profiles?.name) ?? "";
  const nav = "rounded border bg-white px-2.5 py-1 text-sm";

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Video ideas</h1>
        <form action={createIdeaAction} className="flex gap-2">
          <input name="name" required placeholder="New idea name…" className="w-64 rounded border px-3 py-1.5 text-sm" />
          <button className="rounded bg-black px-3 py-1.5 text-sm text-white">Add</button>
        </form>
        <div className="ml-auto flex gap-1">
          <Link href="/ideas" className={`${nav} ${view === "board" ? "bg-black text-white" : ""}`}>Board</Link>
          <Link href="/ideas?view=list" className={`${nav} ${view === "list" ? "bg-black text-white" : ""}`}>List</Link>
        </div>
      </div>

      {(sp.error || error) && (
        <p className="rounded bg-red-50 p-3 text-sm text-red-800">
          {sp.error ?? error?.message}
          {/ideas/.test(sp.error ?? error?.message ?? "") && " — the ideas migration hasn't been run in Supabase yet."}
        </p>
      )}

      {view === "board" ? (
        <div className="flex gap-3 overflow-x-auto pb-4">
          {IDEA_STATUSES.map((s) => {
            const col = ideas.filter((i) => i.status === s);
            return (
              <div key={s} className="flex w-56 shrink-0 flex-col gap-2 rounded bg-neutral-100 p-2">
                <h2 className="px-1 text-xs font-semibold text-neutral-600">{IDEA_LABEL[s]} <span className="font-normal">({col.length})</span></h2>
                {col.map((i) => (
                  <Link key={i.id} href={`/ideas/${i.id}`} className="rounded border bg-white p-2 text-sm hover:shadow">
                    <p className="font-medium leading-snug">{i.name}</p>
                    <p className="mt-1 text-xs text-neutral-500">{by(i)} · {date(i.updated_at)}</p>
                  </Link>
                ))}
              </div>
            );
          })}
        </div>
      ) : (
        <table className="w-full max-w-4xl text-left text-sm">
          <thead className="text-xs text-neutral-500"><tr><th>Name</th><th>Status</th><th>By</th><th>Updated</th></tr></thead>
          <tbody>
            {ideas.map((i) => (
              <tr key={i.id} className="border-t">
                <td className="py-2"><Link href={`/ideas/${i.id}`} className="underline">{i.name}</Link></td>
                <td>{IDEA_LABEL[i.status]}</td>
                <td>{by(i)}</td>
                <td>{date(i.updated_at)}</td>
              </tr>
            ))}
            {!ideas.length && <tr><td colSpan={4} className="py-6 text-neutral-500">No ideas yet.</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  );
}
