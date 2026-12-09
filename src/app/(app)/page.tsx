import Link from "next/link";
import { requireUser } from "@/lib/auth/user";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { formatInZone } from "@/lib/time";
import { PLATFORM_LABEL, type Platform } from "@/lib/rules";

// Temporary list view; the calendar replaces it in step 5.
export default async function Home() {
  await requireUser();
  const { data: posts } = await createAdminClient()
    .from("posts")
    .select("id, title, status, platforms, scheduled_at, ig_trial, video_url, profiles!posts_created_by_fkey(name)")
    .order("scheduled_at", { ascending: true, nullsFirst: false });
  const tz = env.timezone();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-4">
        <h1 className="text-xl font-semibold">Posts</h1>
        <Link href="/posts/new" className="rounded bg-black px-3 py-1.5 text-sm text-white">New post</Link>
      </div>
      {!posts?.length ? (
        <p className="text-sm text-neutral-500">No posts yet.</p>
      ) : (
        <table className="w-full max-w-4xl text-left text-sm">
          <thead className="text-neutral-500"><tr><th>Title</th><th>Status</th><th>Platforms</th><th>Planned</th><th>By</th></tr></thead>
          <tbody>
            {posts.map((p) => {
              const by = Array.isArray(p.profiles) ? p.profiles[0] : p.profiles;
              return (
                <tr key={p.id} className="border-t">
                  <td className="py-2"><Link href={`/posts/${p.id}`} className="underline">{p.title || "(untitled)"}</Link>{!p.video_url && <span className="ml-2 text-neutral-400">no video</span>}</td>
                  <td>{p.status}</td>
                  <td>{(p.platforms as Platform[]).map((x) => PLATFORM_LABEL[x]).join(", ")}{p.ig_trial && " · IG trial"}</td>
                  <td>{p.scheduled_at ? formatInZone(p.scheduled_at, tz) : "—"}</td>
                  <td>{by?.name ?? "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
