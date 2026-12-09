import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { PostEditor } from "@/components/post-editor";
import { postingMode } from "@/lib/uploadpost";

export const maxDuration = 300;

export default async function NewPostPage() {
  await requireUser();
  const { data: kw } = await createAdminClient().from("keywords").select("keyword").order("keyword");
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold">New post</h1>
      <PostEditor
        keywords={(kw ?? []).map((k) => k.keyword)}
        tz={env.timezone()}
        homeTz={env.homeTimezone()}
        mode={postingMode()}
        post={{ title: "", caption: "", platforms: [], scheduled_at: null, status: "idea", ig_trial: false, ig_trial_graduation: "SS_PERFORMANCE", manychat_keyword: null, notes: null, video_url: null, video_path: null, video_size_bytes: null, video_width: null, video_height: null, video_duration_s: null }}
      />
    </>
  );
}
