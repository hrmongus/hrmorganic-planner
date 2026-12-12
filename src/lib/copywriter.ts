import "server-only";
import { plainScript } from "@/lib/script-md";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import { createAdminClient } from "@/lib/supabase/admin";
import { IDEA_BUCKET } from "@/lib/ideas";

/**
 * Default house style. Editable in the app (/voice); this is only the starting point and the
 * "reset" target. Title rules come from Shorts title guidance (vidIQ, OverseerOS, TunePocket
 * analyses, Dec 2026): name the concrete subject, payoff or open question, key words in the first
 * ~40 chars because the Shorts feed truncates, 20–60 chars typical, no keyword stuffing.
 */
export const DEFAULT_STYLE = `TITLE
- Under 60 characters, ideally 30 to 50. The point has to land in the first 40, the Shorts feed cuts the rest.
- Name the concrete thing the video is about, plus the payoff or the question it answers. Use words someone would actually type into search.
- The video has to pay it off. No bait.
- No emoji, no hashtags, no ALL CAPS words (acronyms are fine), no "you won't believe", "this changed everything", "the truth about", "nobody talks about".
- Same language as the script.

CAPTION
- The caption is a recap. Someone who watched it and wants the idea back should get it from the caption instead of scrubbing through the video.
- First line: one plain sentence saying what the video is about.
- Then go through the video section by section, in order. One short line or two per section with the key idea. Keep the actual numbers, names, tools and examples from the script.
- Write it like I typed it on my phone. Plain sentences, short lines, blank line between sections. No bold, no headers, no emoji, no bullet symbols, no em dashes. Use "1." numbering only if the video itself is a numbered list.
- No filler: no "in this video", "let's dive in", "here's the thing", "game-changer", "unlock", "level up", "powerful", no question at the end asking people to comment their thoughts.
- If a ManyChat keyword is given, the last line is: comment KEYWORD and I'll send you <what the keyword gets them>.
- No hashtags.
- Same language as the script.`;

export const STYLE_KEY = "writing_style";

const Output = z.object({
  titles: z.array(z.string()).describe("3 different title options, best first"),
  caption: z.string(),
});
export type CopyDraft = z.infer<typeof Output>;

export async function getStyle(): Promise<{ style: string; custom: boolean }> {
  const { data, error } = await createAdminClient().from("settings").select("value").eq("key", STYLE_KEY).maybeSingle();
  // Table missing (migration not run yet) or nothing saved: fall back to the default.
  if (error || !data?.value?.trim()) return { style: DEFAULT_STYLE, custom: false };
  return { style: data.value, custom: true };
}

/** What we actually shipped recently: the AI copies this voice, so edits made before scheduling "train" it. */
async function recentExamples(excludePostId?: string) {
  const { data } = await createAdminClient()
    .from("posts").select("id, title, caption")
    .in("status", ["scheduled", "posted"]).neq("caption", "")
    .order("scheduled_at", { ascending: false }).limit(9);
  return (data ?? []).filter((p) => p.id !== excludePostId).slice(0, 8);
}

export async function loadIdeaScript(ideaId: string) {
  const { data } = await createAdminClient().from("ideas").select("id, name, body").eq("id", ideaId).maybeSingle();
  const idea = data as { id: string; name: string; body: string } | null;
  // Team comments and highlight marks are notes for us, not script: keep them out of the AI's input.
  return idea && { ...idea, body: plainScript(idea.body ?? "") };
}

export async function listIdeaVideos(ideaId: string) {
  const admin = createAdminClient();
  const { data } = await admin.storage.from(IDEA_BUCKET).list(ideaId, { limit: 1000, sortBy: { column: "updated_at", order: "desc" } });
  const vids = (data ?? []).filter((f) => f.id && (/^video\//.test(f.metadata?.mimetype ?? "") || /\.(mp4|mov)$/i.test(f.name)));
  if (!vids.length) return [];
  const { data: signed } = await admin.storage.from(IDEA_BUCKET).createSignedUrls(vids.map((f) => `${ideaId}/${f.name}`), 3600);
  return vids.map((f, i) => ({ name: f.name, size: Number(f.metadata?.size ?? 0), type: String(f.metadata?.mimetype ?? ""), url: signed?.[i]?.signedUrl ?? null }));
}

export async function generateCopy(p: {
  name: string;
  script: string;
  keyword: string | null;
  extra: string | null;
  currentTitle?: string;
  currentCaption?: string;
  postId?: string;
  version?: string | null;
  versionCount?: number;
}): Promise<CopyDraft> {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY isn't set in Vercel yet.");
  if (!p.script.trim()) throw new Error("There's no script to write from. Fill in the idea's text (or Notes) first.");

  const [{ style }, examples] = await Promise.all([getStyle(), recentExamples(p.postId)]);
  const system = [
    "You write the title and caption for a short vertical video (YouTube Shorts, Instagram Reels, TikTok) for the creator's channel. You get the video's script and notes and return 3 title options and one caption.",
    "Follow the creator's house style exactly. It overrides any habit of yours.",
    `<house_style>\n${style}\n</house_style>`,
    examples.length
      ? `These went out recently, after the creator edited them. Match their voice, length and formatting more than anything else:\n${examples.map((e, i) => `<example n="${i + 1}">\n<title>${e.title}</title>\n<caption>\n${e.caption}\n</caption>\n</example>`).join("\n")}`
      : "",
    "Only use facts that are in the script. Don't invent numbers, results or claims. Titles max 100 characters, caption max 2200.",
  ].filter(Boolean).join("\n\n");

  const user = [
    `<video_name>${p.name}</video_name>`,
    `<script>\n${p.script}\n</script>`,
    p.keyword ? `<manychat_keyword>${p.keyword}</manychat_keyword>` : "<manychat_keyword>none</manychat_keyword>",
    p.currentTitle || p.currentCaption ? `<current_draft>\n<title>${p.currentTitle ?? ""}</title>\n<caption>\n${p.currentCaption ?? ""}\n</caption>\n</current_draft>` : "",
    p.version
      ? `<version>This post is the ${p.version} cut, one of ${p.versionCount || "several"} versions of the same video that go out as separate posts. The versions are ~90% the same and differ in hook, edit style or small script changes. If the script marks parts that belong to ${p.version} (e.g. a "${p.version}" or "${p.version.toUpperCase()}" hook), write from those. Give this version its own title wording so the posts don't look duplicated.</version>`
      : "",
    p.extra ? `<instruction_for_this_one>${p.extra}</instruction_for_this_one>` : "",
  ].filter(Boolean).join("\n\n");

  const client = new Anthropic();
  try {
    const res = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(Output) },
      system,
      messages: [{ role: "user", content: user }],
    });
    if (res.stop_reason === "refusal") throw new Error("The model declined this one. Try rewording the script or the instruction.");
    if (!res.parsed_output) throw new Error("Couldn't read the AI's answer. Try again.");
    const out = res.parsed_output;
    return {
      titles: out.titles.map((t) => t.trim()).filter(Boolean).slice(0, 3).map((t) => t.slice(0, 100)),
      caption: out.caption.trim().slice(0, 2200),
    };
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error("ANTHROPIC_API_KEY is invalid.");
    if (e instanceof Anthropic.RateLimitError) throw new Error("Rate limited by the AI API. Try again in a minute.");
    if (e instanceof Anthropic.APIError) throw new Error(`AI API error ${e.status ?? ""}: ${e.message}`);
    throw e;
  }
}
