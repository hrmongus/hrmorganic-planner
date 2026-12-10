import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { isDay } from "@/lib/calendar";
import { localInputToUtc } from "@/lib/time";
import { PostEditor } from "@/components/post-editor";
import { postingMode } from "@/lib/uploadpost";

export const maxDuration = 300;

export default async function NewPostPage({ searchParams }: { searchParams: Promise<{ date?: string; title?: string }> }) {
  await requireUser();
  const { date, title } = await searchParams;
  // "+ add" on a calendar day pre-fills 12:00 that day in the app timezone.
  const prefill = isDay(date) ? localInputToUtc(`${date}T12:00`, env.timezone()) : null;
  const { data: kw } = await createAdminClient().from("keywords").select("keyword").order("keyword");
  return (
    <>
      <h1 className="mb-4 text-xl font-semibold">New post</h1>
      <PostEditor
        keywords={(kw ?? []).map((k) => k.keyword)}
        tz={env.timezone()}
        homeTz={env.homeTimezone()}
        mode={postingMode()}
        post={{ title: (title ?? "").slice(0, 100), caption: "", platforms: [], scheduled_at: prefill, status: "idea", ig_trial: false, ig_trial_graduation: "SS_PERFORMANCE", manychat_keyword: null, notes: null, video_url: null, video_path: null, video_size_bytes: null, video_width: null, video_height: null, video_duration_s: null }}
      />
    </>
  );
}
