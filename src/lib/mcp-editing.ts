import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { env } from "@/lib/env";
import { IDEA_BUCKET, IDEA_LABEL, normStatus, versionFileName, versionLabel, versionOf } from "@/lib/ideas";

/**
 * The editing loop: feedback written in the app → an editor's local Claude Code picks it up, edits the video,
 * uploads the new version and hands it back for review. Feedback rows get handled_at once dealt with.
 */
type Actor = { profileId: string; email: string; name: string };

const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }], isError: true });
const wrap = <A,>(fn: (a: A) => Promise<unknown>) => async (a: A) => { try { return ok(await fn(a)); } catch (e) { return fail(e); } };

const decode = (s: string) => { try { return decodeURI(s); } catch { return s; } };
const STAMP = /\[⏱([^\]]+)\]\(assets\/([^)#]+)#t=(\d+)\)/g;
const LINK = /!?\[@?[^\]]*\]\(assets\/([^)#\s]+)[^)]*\)/g;
const needMigration = (msg: string) =>
  /handled_at|result_file|handled_by/.test(msg) ? "Run the idea_feedback_handled migration in Supabase first." : msg;

/** Note text for Claude: timestamps as [file @ m:ss], tags as [file]; plus the structured bits. */
export function readNote(body: string) {
  const timestamps = [...body.matchAll(STAMP)].map((m) => ({ file: decode(m[2]), at: m[1], seconds: Number(m[3]) }));
  const files = [...new Set([...body.matchAll(LINK)].map((m) => decode(m[1])))];
  const text = body
    .replace(STAMP, (_, t: string, n: string) => `[${decode(n)} @ ${t}]`)
    .replace(LINK, (_, n: string) => `[${decode(n)}]`)
    .trim();
  const about = files.find((f) => versionOf(f)) ?? null;
  return { text, timestamps, files, about };
}

const one = <T,>(x: T | T[] | null | undefined) => (Array.isArray(x) ? x[0] : x) ?? null;

export function registerEditingTools(server: McpServer, actor: Actor) {
  const db = () => createAdminClient();
  const ideaUrl = (id: string) => `${env.siteUrl()}/ideas/${id}`;

  async function sign(ideaId: string, names: string[]) {
    if (!names.length) return {} as Record<string, string | null>;
    const { data } = await db().storage.from(IDEA_BUCKET).createSignedUrls(names.map((n) => `${ideaId}/${n}`), 7200);
    return Object.fromEntries(names.map((n, i) => [n, data?.[i]?.signedUrl ?? null]));
  }

  async function listFiles(ideaId: string) {
    const { data, error } = await db().storage.from(IDEA_BUCKET).list(ideaId, { limit: 1000, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(error.message);
    return (data ?? []).filter((f) => f.id).map((f) => ({ name: f.name, size: Number(f.metadata?.size ?? 0) }));
  }

  server.registerTool("get_editing_inbox", {
    description:
      "Feedback waiting to be dealt with, oldest first. Each item: which idea, who wrote it, which version it's about " +
      "(e.g. final-v2--cut.mp4 = Final v2), the note text with timestamps as [file @ m:ss], and download URLs (2 h) for the files it mentions.\n" +
      "Workflow for an editor's Claude Code: for each item about a video, find that idea's edit project locally, apply the notes " +
      "(timestamps are minutes:seconds into that version), export a new cut, upload it with get_version_upload_url + curl PUT, then call " +
      "submit_for_review with the feedback ids and a 1-2 line summary of what changed. If a note is unclear, or isn't a video edit, " +
      "call mark_feedback_done with a short reply instead of guessing. Empty inbox = nothing to do.",
    inputSchema: { limit: z.number().int().min(1).max(50).default(20) },
    annotations: { readOnlyHint: true },
  }, wrap(async ({ limit }) => {
    const { data, error } = await db().from("idea_feedback")
      .select("id, idea_id, body, created_at, profiles(name), ideas(name, status)")
      .is("handled_at", null).order("created_at").limit(limit);
    if (error) throw new Error(needMigration(error.message));
    const items = await Promise.all((data ?? []).map(async (r) => {
      const note = readNote(String(r.body));
      const urls = await sign(r.idea_id, note.files);
      const idea = one(r.ideas as { name: string; status: string } | { name: string; status: string }[] | null);
      const v = note.about ? versionOf(note.about) : null;
      return {
        feedback_id: r.id,
        idea: { id: r.idea_id, name: idea?.name ?? "?", status: idea ? IDEA_LABEL[normStatus(idea.status)] : "?", url: ideaUrl(r.idea_id) },
        author: one(r.profiles as { name: string } | { name: string }[] | null)?.name ?? "someone",
        written_at: r.created_at,
        about_version: note.about ? { file: note.about, label: v ? versionLabel(v) : null } : null,
        text: note.text,
        timestamps: note.timestamps,
        files: note.files.map((n) => ({ name: n, download_url: urls[n] ?? null })),
      };
    }));
    return { count: items.length, items };
  }));

  server.registerTool("get_idea", {
    description: "One idea in full: script (plain text with **bold**, <mark> highlights, <comment by=\"H\"> notes), status, who it's waiting on, every draft/final version and file with download URLs (2 h), and all feedback.",
    inputSchema: { idea_id: z.string().uuid() },
    annotations: { readOnlyHint: true },
  }, wrap(async ({ idea_id }) => {
    const { data: idea, error } = await db().from("ideas").select("id, name, status, body, updated_at").eq("id", idea_id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!idea) throw new Error("No idea with that id.");
    const [files, own, fb, people] = await Promise.all([
      listFiles(idea_id),
      db().from("ideas").select("assignee").eq("id", idea_id).maybeSingle(),
      db().from("idea_feedback").select("id, body, created_at, profiles(name)").eq("idea_id", idea_id).order("created_at"),
      db().from("profiles").select("id, name"),
    ]);
    const urls = await sign(idea_id, files.map((f) => f.name));
    const assignee = (own.data as { assignee?: string | null } | null)?.assignee;
    return {
      id: idea.id, name: idea.name, status: IDEA_LABEL[normStatus(idea.status)], url: ideaUrl(idea.id),
      waiting_on: people.data?.find((p) => p.id === assignee)?.name ?? null,
      script: idea.body,
      versions: files.flatMap((f) => { const v = versionOf(f.name); return v ? [{ label: versionLabel(v), file: f.name, size_mb: +(f.size / 1048576).toFixed(1), download_url: urls[f.name] }] : []; }),
      other_files: files.filter((f) => !versionOf(f.name)).map((f) => ({ file: f.name, download_url: urls[f.name] })),
      feedback: (fb.data ?? []).map((r) => ({ id: r.id, author: one(r.profiles as { name: string } | { name: string }[] | null)?.name ?? null, at: r.created_at, ...readNote(String(r.body)) })),
    };
  }));

  server.registerTool("get_version_upload_url", {
    description:
      "Get a one-time URL to upload a new edit of an idea. It's stored as the next version (e.g. Final v3) and shows up on the idea page. " +
      'Upload with: curl -X PUT -H "Content-Type: video/mp4" --data-binary @cut.mp4 "<upload_url>". Valid 2 hours. Then call submit_for_review.',
    inputSchema: {
      idea_id: z.string().uuid(),
      filename: z.string().min(1).max(200).describe("Local file name, e.g. cut-v3.mp4"),
      kind: z.enum(["final", "draft"]).default("final").describe("final = Final edits row, draft = Draft edits row"),
    },
  }, wrap(async ({ idea_id, filename, kind }) => {
    if (!/\.(mp4|mov|m4v|webm)$/i.test(filename)) throw new Error("Upload a video file (.mp4, .mov, .m4v, .webm).");
    const files = await listFiles(idea_id);
    const n = Math.max(0, ...files.map((f) => versionOf(f.name)).filter((v) => v?.kind === kind).map((v) => v!.n)) + 1;
    const file = versionFileName(kind, n, filename);
    const { data, error } = await db().storage.from(IDEA_BUCKET).createSignedUploadUrl(`${idea_id}/${file}`);
    if (error) throw new Error(error.message);
    return {
      upload_url: data.signedUrl, method: "PUT", file, version: versionLabel({ kind, n, base: filename }),
      content_type: /\.mov$/i.test(filename) ? "video/quicktime" : "video/mp4", expires_in: "2 hours",
    };
  }));

  /** Mark rows handled; post one note from the actor (already handled, so it never comes back into the inbox). */
  async function close(ideaId: string, ids: string[], note: string | null, resultFile: string | null) {
    const now = new Date().toISOString();
    if (ids.length) {
      const { error } = await db().from("idea_feedback")
        .update({ handled_at: now, handled_by: actor.profileId, result_file: resultFile }).in("id", ids).eq("idea_id", ideaId);
      if (error) throw new Error(needMigration(error.message));
    }
    if (note) {
      const { error } = await db().from("idea_feedback")
        .insert({ idea_id: ideaId, author: actor.profileId, body: note, handled_at: now, handled_by: actor.profileId, result_file: resultFile });
      if (error) throw new Error(needMigration(error.message));
    }
  }

  /** Waiting on: whoever wrote the feedback (not the editor), else the other person. */
  async function handBack(ideaId: string, ids: string[]) {
    const { data: rows } = ids.length ? await db().from("idea_feedback").select("author").in("id", ids) : { data: [] };
    const { data: people } = await db().from("profiles").select("id, name");
    const reviewer = rows?.map((r) => r.author).find((a) => a && a !== actor.profileId)
      ?? people?.find((p) => p.id !== actor.profileId)?.id ?? null;
    if (reviewer) await db().from("ideas").update({ assignee: reviewer }).eq("id", ideaId); // ignored if the assignee migration is missing
    return people?.find((p) => p.id === reviewer)?.name ?? null;
  }

  server.registerTool("submit_for_review", {
    description:
      "After uploading a new version: marks the feedback it addresses as done, posts your summary under that version in the Feedback tab, " +
      "and switches the idea to waiting on the reviewer (whoever wrote the feedback).",
    inputSchema: {
      idea_id: z.string().uuid(),
      file: z.string().describe("The `file` returned by get_version_upload_url"),
      feedback_ids: z.array(z.string().uuid()).default([]),
      summary: z.string().min(1).max(2000).describe("What changed, plain and short, e.g. 'Cut the first 2 s, tighter hook, zoom at 0:14.'"),
    },
  }, wrap(async ({ idea_id, file, feedback_ids, summary }) => {
    const files = await listFiles(idea_id);
    if (!files.some((f) => f.name === file)) throw new Error(`${file} isn't uploaded yet. Finish the PUT upload first.`);
    const v = versionOf(file);
    await close(idea_id, feedback_ids, `[@${file}](assets/${encodeURI(file)})\n\n${summary.trim()}`, file);
    const reviewer = await handBack(idea_id, feedback_ids);
    return { done: feedback_ids.length, version: v ? versionLabel(v) : file, waiting_on: reviewer, review_at: ideaUrl(idea_id) };
  }));

  server.registerTool("mark_feedback_done", {
    description: "Close feedback without a new upload (already done, not a video edit, or a question back). The optional reply is posted in the Feedback tab under the same version.",
    inputSchema: {
      feedback_ids: z.array(z.string().uuid()).min(1),
      reply: z.string().max(2000).optional(),
      hand_back: z.boolean().default(false).describe("Also switch the idea to waiting on whoever wrote the feedback (use when you asked them a question)."),
    },
  }, wrap(async ({ feedback_ids, reply, hand_back }) => {
    const { data, error } = await db().from("idea_feedback").select("id, idea_id, body").in("id", feedback_ids);
    if (error) throw new Error(error.message);
    const byIdea = new Map<string, { ids: string[]; about: string | null }>();
    for (const r of data ?? []) {
      const g = byIdea.get(r.idea_id) ?? { ids: [], about: readNote(String(r.body)).about };
      g.ids.push(r.id);
      byIdea.set(r.idea_id, g);
    }
    for (const [ideaId, g] of byIdea) {
      const note = reply?.trim() ? (g.about ? `[@${g.about}](assets/${encodeURI(g.about)})\n\n${reply.trim()}` : reply.trim()) : null;
      await close(ideaId, g.ids, note, null);
      if (hand_back) await handBack(ideaId, g.ids);
    }
    return { done: data?.length ?? 0 };
  }));
}
