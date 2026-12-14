import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { IdeaEditor } from "@/components/idea-editor";
import { normStatus, type IdeaStatus } from "@/lib/ideas";
import type { Feedback } from "@/app/(app)/ideas/actions";

export default async function IdeaPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const admin = createAdminClient();
  const [{ data }, fb, own, { data: people }, handled] = await Promise.all([
    admin.from("ideas").select("id, name, status, body, updated_at").eq("id", id).maybeSingle(),
    // Tolerant: if the feedback migration hasn't run yet, the page still loads with an empty thread.
    admin.from("idea_feedback").select("id, body, created_at, author, profiles(name)").eq("idea_id", id).order("created_at"),
    // Separate query: before the assignee migration it fails on its own and the page still loads.
    admin.from("ideas").select("assignee").eq("id", id).maybeSingle(),
    admin.from("profiles").select("id, name").order("name"),
    // Separate too: handled_at/result_file come with the idea_feedback_handled migration.
    admin.from("idea_feedback").select("id, handled_at, result_file").eq("idea_id", id).not("handled_at", "is", null),
  ]);
  const doneById = new Map(((handled.data ?? []) as { id: string; result_file: string | null }[]).map((r) => [r.id, { file: r.result_file }]));
  if (!data) notFound();
  const idea = data as { id: string; name: string; status: IdeaStatus; body: string; updated_at: string };
  type Row = { id: string; body: string; created_at: string; author: string | null; profiles: { name: string } | { name: string }[] | null };
  const feedback: Feedback[] = ((fb.data ?? []) as Row[]).map((r) => {
    const p = Array.isArray(r.profiles) ? r.profiles[0] : r.profiles;
    return { id: r.id, body: r.body, created_at: r.created_at, author: p?.name ?? null, mine: r.author === user.profileId, done: doneById.get(r.id) ?? null };
  });
  return <IdeaEditor idea={{ ...idea, status: normStatus(idea.status) }} feedback={feedback} people={people ?? []} assignee={(own.data as { assignee?: string | null } | null)?.assignee ?? null} me={(user.name.trim()[0] ?? "H").toUpperCase()} />;
}
