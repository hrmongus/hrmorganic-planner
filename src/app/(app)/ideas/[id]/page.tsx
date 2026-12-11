import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { IdeaEditor } from "@/components/idea-editor";
import { normStatus, type IdeaStatus } from "@/lib/ideas";

export default async function IdeaPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const { data } = await createAdminClient().from("ideas").select("id, name, status, body, updated_at").eq("id", id).maybeSingle();
  if (!data) notFound();
  const idea = data as { id: string; name: string; status: IdeaStatus; body: string; updated_at: string };
  return <IdeaEditor idea={{ ...idea, status: normStatus(idea.status) }} />;
}
