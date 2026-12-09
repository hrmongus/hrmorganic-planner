import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { POST_COLUMNS } from "@/lib/posts";
import { PostEditor, type EditorPost } from "@/components/post-editor";
import { postingMode } from "@/lib/uploadpost";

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
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold">Edit post</h1>
      <PostEditor post={post as unknown as EditorPost} keywords={(kw ?? []).map((k) => k.keyword)} tz={env.timezone()} homeTz={env.homeTimezone()} mode={postingMode()} />
    </>
  );
}
