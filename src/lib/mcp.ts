import "server-only";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { formatInZone, localInputToUtc } from "@/lib/time";
import { captionKeywords, PLATFORMS, type Platform } from "@/lib/rules";
import { savePost } from "@/lib/posts";
import { schedulePost, updateScheduled } from "@/lib/scheduling";
import { postingMode } from "@/lib/uploadpost";
import { registerEditingTools } from "@/lib/mcp-editing";

type Actor = { profileId: string; email: string; name: string };

const platformEnum = z.enum(PLATFORMS);
const timeDesc =
  'Either "YYYY-MM-DDTHH:mm" in the posting timezone (America/New_York unless configured otherwise), or a full ISO timestamp with Z/offset.';

function toUtc(input: string): string {
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) return localInputToUtc(input, env.timezone());
  const t = new Date(input);
  if (Number.isNaN(t.getTime()) || !/(Z|[+-]\d{2}:?\d{2})$/.test(input)) throw new Error(`Bad time "${input}". ${timeDesc}`);
  return t.toISOString();
}

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }], isError: true });
const wrap = <A,>(fn: (a: A) => Promise<unknown>) => async (a: A) => { try { return ok(await fn(a)); } catch (e) { return fail(e); } };

function show(p: Record<string, unknown>) {
  const tz = env.timezone();
  const at = p.scheduled_at as string | null;
  const up = (p.upload_post ?? {}) as { state?: string; error?: string; results?: Record<string, { success: boolean | null; url: string | null; message: string | null }> };
  return {
    id: p.id, title: p.title, status: p.status, platforms: p.platforms,
    time: at ? formatInZone(at, tz) : null, time_utc: at,
    caption: p.caption, ig_trial: p.ig_trial, ig_trial_graduation: p.ig_trial ? p.ig_trial_graduation : undefined,
    manychat_keyword: p.manychat_keyword, has_video: !!p.video_url, notes: p.notes,
    upload_post: up.state || up.error || up.results ? { state: up.state, error: up.error, results: up.results } : undefined,
    views: p.views && Object.keys(p.views as object).length ? p.views : undefined,
  };
}

export function buildMcpServer(actor: Actor) {
  const server = new McpServer({ name: "hrmorganic-planner", version: "1.0.0" });
  const db = () => createAdminClient();
  const COLS = "id, title, caption, status, platforms, scheduled_at, ig_trial, ig_trial_graduation, manychat_keyword, video_url, notes, upload_post, views";

  server.registerTool("list_posts", {
    description: "List posts (newest planned time first). Filter by status and/or a time window. Times shown in the posting timezone.",
    inputSchema: {
      status: z.enum(["idea", "ready", "scheduled", "posted", "failed"]).optional(),
      from: z.string().optional().describe(`Window start. ${timeDesc}`),
      to: z.string().optional().describe(`Window end. ${timeDesc}`),
      limit: z.number().int().min(1).max(100).default(30),
    },
    annotations: { readOnlyHint: true },
  }, wrap(async ({ status, from, to, limit }) => {
    let q = db().from("posts").select(COLS).order("scheduled_at", { ascending: false, nullsFirst: true }).limit(limit);
    if (status) q = q.eq("status", status);
    if (from) q = q.gte("scheduled_at", toUtc(from));
    if (to) q = q.lte("scheduled_at", toUtc(to));
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return { timezone: env.timezone(), posting_mode: postingMode(), posts: (data ?? []).map(show) };
  }));

  server.registerTool("get_upload_url", {
    description:
      "Get a one-time URL to upload a video (MP4/MOV, ≤1 GB) into storage. Upload with: " +
      'curl -X PUT -H "Content-Type: video/mp4" --data-binary @file.mp4 "<upload_url>". Then pass `video_path` to create_post. Valid 2 hours.',
    inputSchema: { filename: z.string().min(1).max(200) },
  }, wrap(async ({ filename }) => {
    if (!/\.(mp4|mov)$/i.test(filename)) throw new Error("Only .mp4 or .mov files.");
    const safe = filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80);
    const path = `${new Date().getUTCFullYear()}/${randomUUID()}/${safe}`;
    const { data, error } = await db().storage.from("videos").createSignedUploadUrl(path);
    if (error) throw new Error(error.message);
    return { upload_url: data.signedUrl, video_path: path, method: "PUT", content_type: /\.mov$/i.test(filename) ? "video/quicktime" : "video/mp4", expires_in: "2 hours" };
  }));

  server.registerTool("create_post", {
    description:
      "Create a post as an idea or ready (not scheduled — use schedule_post after). `title` = YouTube title (≤100). `caption` = IG/TikTok caption and YouTube description. " +
      "Instagram has no private mode: while posting_mode is 'private', don't include 'ig' if you intend to schedule.",
    inputSchema: {
      title: z.string().max(100),
      caption: z.string().max(2200).default(""),
      platforms: z.array(platformEnum).min(1).default(["yt", "ig", "tt"]),
      status: z.enum(["idea", "ready"]).default("idea"),
      scheduled_at: z.string().optional().describe(`Planned time. ${timeDesc}`),
      video_path: z.string().optional().describe("From get_upload_url, after the upload finished."),
      ig_trial: z.boolean().default(false),
      ig_trial_graduation: z.enum(["SS_PERFORMANCE", "MANUAL"]).default("SS_PERFORMANCE").describe("SS_PERFORMANCE = auto-share to followers if it performs; MANUAL = don't share to followers."),
      manychat_keyword: z.string().optional(),
      notes: z.string().optional(),
    },
  }, wrap(async (a) => {
    let video = null;
    if (a.video_path) {
      const url = db().storage.from("videos").getPublicUrl(a.video_path).data.publicUrl;
      const head = await fetch(url, { method: "HEAD", cache: "no-store" });
      if (!head.ok) throw new Error("No uploaded file at video_path. Finish the PUT upload first.");
      video = { url, path: a.video_path, sizeBytes: Number(head.headers.get("content-length") ?? 0), width: null, height: null, durationS: null };
    }
    const id = await savePost(actor.profileId, {
      title: a.title, caption: a.caption, platforms: a.platforms as Platform[], status: a.status,
      scheduledAt: a.scheduled_at ? toUtc(a.scheduled_at) : null, igTrial: a.ig_trial, igTrialGraduation: a.ig_trial_graduation,
      manychatKeyword: a.manychat_keyword ?? null, notes: a.notes ?? null, video,
    });
    const { data: kw } = await db().from("keywords").select("keyword");
    const known = new Set((kw ?? []).map((k) => String(k.keyword).toUpperCase()));
    const warnings = captionKeywords(a.caption).filter((k) => !known.has(k)).map((k) => `Caption says "comment ${k}" but ${k} isn't a ManyChat keyword.`);
    if (video) warnings.push("Video dimensions/duration weren't checked (MCP upload). Make sure it's 9:16 and ≥3 s.");
    const { data } = await db().from("posts").select(COLS).eq("id", id).single();
    return { post: show(data!), warnings };
  }));

  server.registerTool("schedule_post", {
    description:
      "Schedule a 'ready' post at its planned time via Upload-Post (time must be ≥2 min ahead). " +
      "publish_now=true publishes IMMEDIATELY and requires confirm=\"PUBLISH\" — only do that when the user explicitly asked to publish now.",
    inputSchema: {
      post_id: z.string().uuid(),
      publish_now: z.boolean().default(false),
      confirm: z.string().optional().describe('Must be exactly "PUBLISH" when publish_now is true.'),
    },
  }, wrap(async ({ post_id, publish_now, confirm }) => {
    if (publish_now && confirm !== "PUBLISH") throw new Error('publish_now needs confirm="PUBLISH" (and the user\'s explicit go-ahead).');
    await schedulePost(actor.profileId, post_id, { publishNow: publish_now });
    const { data } = await db().from("posts").select(COLS).eq("id", post_id).single();
    return { post: show(data!), posting_mode: postingMode() };
  }));

  server.registerTool("reschedule_post", {
    description: "Change the time of a post. Scheduled posts are updated at Upload-Post first (refused within 2 min of publishing); idea/ready posts just get a new planned time.",
    inputSchema: { post_id: z.string().uuid(), scheduled_at: z.string().describe(timeDesc) },
  }, wrap(async ({ post_id, scheduled_at }) => {
    const utc = toUtc(scheduled_at);
    const { data: p } = await db().from("posts").select("status").eq("id", post_id).maybeSingle();
    if (!p) throw new Error("Post not found.");
    if (p.status === "scheduled") await updateScheduled(post_id, { scheduledAt: utc });
    else if (p.status === "idea" || p.status === "ready") {
      const { error } = await db().from("posts").update({ scheduled_at: utc }).eq("id", post_id);
      if (error) throw new Error(error.message);
    } else throw new Error(`Post is ${p.status}; it can't be rescheduled.`);
    const { data } = await db().from("posts").select(COLS).eq("id", post_id).single();
    return { post: show(data!) };
  }));

  server.registerTool("get_performance", {
    description: "Views of published posts in the last N days, per platform (null = not reported yet, never a guessed 0), sorted by total views.",
    inputSchema: { days: z.number().int().min(1).max(365).default(30), post_id: z.string().uuid().optional() },
    annotations: { readOnlyHint: true },
  }, wrap(async ({ days, post_id }) => {
    let q = db().from("posts").select("id, title, platforms, scheduled_at, status, ig_trial, manychat_keyword, views, views_synced_at, upload_post").in("status", ["posted", "failed"]);
    q = post_id ? q.eq("id", post_id) : q.gte("scheduled_at", new Date(Date.now() - days * 86_400_000).toISOString());
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    const rows = (data ?? []).map((p) => {
      const views = (p.views ?? {}) as Record<string, number | null>;
      const known = Object.values(views).filter((v): v is number => typeof v === "number");
      const up = (p.upload_post ?? {}) as { results?: Record<string, { url: string | null }> };
      return {
        id: p.id, title: p.title, published: formatInZone(p.scheduled_at as string, env.timezone()), status: p.status,
        views, total: known.length ? known.reduce((a, b) => a + b, 0) : null,
        urls: Object.fromEntries(Object.entries(up.results ?? {}).map(([k, v]) => [k, v.url])),
        ig_trial: p.ig_trial, manychat_keyword: p.manychat_keyword, views_synced_at: p.views_synced_at,
      };
    }).sort((a, b) => (b.total ?? -1) - (a.total ?? -1));
    const withViews = rows.filter((r) => r.total != null);
    return {
      days, posts: rows.length, posts_with_views: withViews.length,
      total_views: withViews.reduce((a, r) => a + r.total!, 0),
      by_platform: Object.fromEntries(PLATFORMS.map((pl) => {
        const v = rows.map((r) => r.views[pl]).filter((x): x is number => typeof x === "number");
        return [pl, v.length ? v.reduce((a, b) => a + b, 0) : null];
      })),
      rows,
    };
  }));

  server.registerTool("list_keywords", {
    description: "List ManyChat keywords (use one in a caption as “comment KEYWORD”).",
    annotations: { readOnlyHint: true },
  }, wrap(async () => {
    const { data, error } = await db().from("keywords").select("keyword, dm_link, description").order("keyword");
    if (error) throw new Error(error.message);
    return data;
  }));

  server.registerTool("add_keyword", {
    description: "Add a ManyChat keyword (mirror of what's configured in ManyChat). Stored uppercase.",
    inputSchema: {
      keyword: z.string().regex(/^[A-Za-z0-9_]{2,30}$/, "2–30 letters, digits or _"),
      dm_link: z.string().url().optional(),
      description: z.string().max(500).optional(),
    },
  }, wrap(async ({ keyword, dm_link, description }) => {
    const { data, error } = await db().from("keywords")
      .insert({ keyword: keyword.toUpperCase(), dm_link: dm_link ?? null, description: description ?? null, created_by: actor.profileId })
      .select("keyword, dm_link, description").single();
    if (error) throw new Error(error.code === "23505" ? `${keyword.toUpperCase()} already exists.` : error.message);
    return data;
  }));

  registerEditingTools(server, actor);
  return server;
}
