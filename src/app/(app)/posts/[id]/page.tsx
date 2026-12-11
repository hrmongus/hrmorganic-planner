import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { POST_COLUMNS } from "@/lib/posts";
import { PostEditor, type EditorPost } from "@/components/post-editor";
import { postingMode } from "@/lib/uploadpost";
import { listIdeaVideos, loadIdeaScript } from "@/lib/copywriter";

// Scheduling sends the video URL to Upload-Post, which can take a while for big files.
export const maxDuration = 300;

export default async function EditPostPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const { id } = await params;
  const admin = createAdminClient();
  const [{ data: post }, { data: kw }] = await Promise.all([
    admin.from("posts").select(POST_COLUMNS).eq("id", id).maybeSingle(),
    admin.from("keywords").select("keyword").order("keyword"),
  ]);
  if (!post) notFound();
  // Separate query so posts still load if the copywriter migration (posts.idea_id) hasn't been run.
  const { data: link } = await admin.from("posts").select("idea_id").eq("id", id).maybeSingle();
  const ideaId = (link as { idea_id?: string | null } | null)?.idea_id ?? null;
  const [idea, videos] = ideaId ? await Promise.all([loadIdeaScript(ideaId), listIdeaVideos(ideaId)]) : [null, []];
  return (
    <>
      <PostEditor post={post as unknown as EditorPost} keywords={(kw ?? []).map((k) => k.keyword)} tz={env.timezone()} homeTz={env.homeTimezone()} mode={postingMode()}
        idea={idea ? { id: idea.id, name: idea.name, videos, autoGenerate: false } : null} />
    </>
  );
}
