import { isCron } from "@/lib/auth/cron";
import { syncStatuses } from "@/lib/sync";

export const maxDuration = 300;

export async function GET(req: Request) {
  if (!isCron(req)) return new Response("Unauthorized", { status: 401 });
  try {
    return Response.json({ ok: true, posts: await syncStatuses() });
  } catch (e) {
    return Response.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
