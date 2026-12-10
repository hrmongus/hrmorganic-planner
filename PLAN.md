# hrmorganic-planner — plan v3 (Upload-Post, MVP)

## MVP scope (2026-12-09)
Cut for the MVP: activity_log table, API-key table + settings page, owner role, magic links,
calendar drag-and-drop, Upload-Post webhooks, dashboard extras (comparison bars, trials panel).
Kept: password login (2 fixed accounts), posts/keywords/metrics, TUS upload with progress,
schedule/reschedule/cancel via Upload-Post with the safety rules below, hourly status sync +
6-hourly views, simple dashboard (KPIs, views line, top/bottom table), 8 MCP tools.
"By <user>" comes from posts.created_by / scheduled_by. MCP keys = env var MCP_KEYS.

Provider switched from Blotato to **Upload-Post Basic** ($24/mo). Everything below was checked against
Upload-Post's OpenAPI spec (`docs.upload-post.com/openapi.json`) and docs on 2026-12-09.

## 1. Upload-Post facts the build depends on

Base `https://api.upload-post.com/api`, header `Authorization: Apikey <key>` (not `Bearer`).
Everything posts to one **profile** (`user` = profile username) that has YT + IG + TT connected.

| Need | Endpoint | Notes |
|---|---|---|
| Schedule | `POST /upload` (multipart) | `user`, `platform[]` = `youtube`/`instagram`/`tiktok`, `video` = file **or public URL**, `scheduled_date` (ISO-8601, future, ≤365 d). Returns `202 {job_id, scheduled_date}`. One job covers all platforms. |
| Publish now | same, without `scheduled_date` | **Omitting `scheduled_date` publishes immediately.** Guarded (see §3). |
| Status | `GET /uploadposts/status?job_id=` | `pending/in_progress/completed` + per-platform `results[]` with `success`, `message`, `platform_post_id`, `post_url`, `post_id_resolved_late` |
| Edit / reschedule | `PATCH /uploadposts/schedule/{job_id}` | date, text, options. **Media, profile and platforms can't change.** Refused (`409`) within 60 s of publish or once picked up. |
| Cancel | `DELETE /uploadposts/schedule/{job_id}` | |
| Retry failed | `POST /uploadposts/posts/retry` | retries a failed upload |
| Views (live) | `GET /uploadposts/post-analytics?platform_post_id=&platform=&user=` | fetched live from the platform on request. Limit 100 req / 5 min. Keys differ per platform → use `primary_impressions_field` / `available_metrics`. |
| Webhooks | `POST /uploadposts/users/notifications` | events incl. `upload_completed`, `social_account_reauth_required`, `post_analytics_updated`; HMAC `webhook_secret` |

### Field mapping — the trap that would have bitten us
Upload-Post's **`title` is the caption** for IG/TikTok, not a title. Correct mapping:

| Our field | Upload-Post field |
|---|---|
| `caption` | `title` (default caption for IG + TT) and `youtube_description` |
| `title` | `youtube_title` (YouTube's video title; max 100 chars) |
| `ig_trial=false` | `share_mode=CUSTOM` |
| `ig_trial=true, SS_PERFORMANCE` | `share_mode=TRIAL_REELS_SHARE_TO_FOLLOWERS_IF_LIKED` |
| `ig_trial=true, MANUAL` | `share_mode=TRIAL_REELS_DONT_SHARE_TO_FOLLOWERS` |
| — | IG `media_type=REELS`; `share_to_feed` only for non-trial reels |
| — | TikTok `privacy_level=PUBLIC_TO_EVERYONE`, `post_mode=DIRECT_POST` (not `MEDIA_UPLOAD` = drafts), duet/stitch/comments on, `is_aigc=false`, brand toggles false |
| — | YouTube `privacyStatus=public`, `selfDeclaredMadeForKids=false` |

Time: send `scheduled_date` in **UTC with `Z`** and **never** send `timezone`. Upload-Post reads `scheduled_date` in `timezone` when it's set, so sending both risks a shifted time.

### Limits enforced in the editor
- Caption ≤ 2,200 chars (IG); TikTok counts UTF-16 units (emoji = 2). YouTube title ≤ 100, description ≤ 5,000.
- **Instagram: 300 MB max**, 3 s minimum. TikTok 3 GB. Bucket cap 1 GB.
- Upload-Post rejects posts containing hashtags on its banned-Instagram list → surface its error verbatim.
- Daily caps per account: TikTok 15, IG 50, YouTube 30 (irrelevant at your volume; `429` handled).

## 2. Mistakes found and designed out (the "Blotato lesson" list)

1. **Upload-Post's own upload storage is temporary** (`staging_ttl_hours`; there's no persistent media library). Backlog videos can sit for weeks, so **videos stay in our Supabase bucket** and we pass the public URL. Needs **Supabase Pro ($25/mo)**: Free caps files at 50 MB and pauses idle projects.
2. **No idempotency key on `POST /upload`** (checked: none in the spec). Retrying after a timeout could double-post. Design:
   - write `provider_state='submitting'` *before* calling;
   - on an uncertain failure, **never auto-retry**: look in `GET /uploadposts/schedule` for a job matching our date + caption first;
   - "Retry" only uses Upload-Post's `posts/retry` on a failed job.
3. **Accidental publish-now.** The client throws unless `scheduled_at ≥ now + 2 min`, or `publishNow: true` is passed explicitly *and* the UI confirmed. MCP `schedule_post` defaults `publish_now=false`.
4. **Changing video or platforms of a scheduled post** isn't possible through PATCH → the app does cancel + re-create, after a confirm dialog. Never re-create without cancelling first (duplicate).
5. **Edits within 60 s of publish** return `409` → shown as "too late to edit"; drag is disabled for posts < 2 min out.
6. **TikTok post ID can arrive up to 24 h late** (moderation) → views for TT stay `null` until `platform_post_id` exists; never 0.
7. **Disconnected / expired social account** → shows up as a failed post with Upload-Post's error message (no webhook in MVP).
8. **Fire-time state drift** (from a field report): a post edited in our DB but not synced would publish stale. Every edit of a scheduled post PATCHes Upload-Post first; the DB updates only on success.
9. **Analytics rate limit** 100 / 5 min → sync paces requests and only refreshes posts younger than 90 days (older posts weekly).
10. **IG trial graduation status**: not exposed in the API → panel shows "unknown" + the strategy used.

## 3. Architecture (changes from v1 in bold)

- Next.js App Router on Vercel **Pro**; Supabase **Pro** (DB, Auth, Storage); Tailwind; Recharts.
- **`lib/uploadpost.ts`** — the only file that talks to the provider: `schedule`, `publishNow`, `reschedule`, `updateText`, `cancel`, `status`, `retry`, `postViews`.
- `lib/actions/*` — shared by UI server actions and MCP tools; set `created_by` / `scheduled_by`.
- Auth: **email + password** (Supabase Auth). Two accounts created once in the dashboard; public signups **off**. A `profiles` row grants access (RLS via `is_allowed()`). No magic link, no allowlist UI.
- MCP auth: `Authorization: Bearer <key>`; keys in env `MCP_KEYS` as `key:email` pairs.

### Uploads
Browser → Supabase Storage via TUS (`tus-js-client`, 6 MB chunks, user JWT), progress bar. MCP `get_upload_url` → `createSignedUploadUrl` (PUT, or TUS with `x-signature`), 2 h. Client reads `<video>` metadata → size, width, height, duration → warn if not 9:16, block if > 300 MB with IG selected.

### Status
`idea → ready → scheduled → posted | failed`. Any platform failed → `failed` with per-platform badges; all succeeded → `posted`.

### Sync — Vercel cron, `CRON_SECRET`
- `/api/cron/status` hourly: jobs not completed → `status?job_id` → per-platform results, IDs, URLs.
- `/api/cron/views` every 6 h: published platforms with `platform_post_id` → live views → `views[p]` + `metrics` row. Missing → null.
- No webhooks in the MVP.

### UI
Calendar week/month (America/New_York display + Prague hint, UTC stored), backlog column, editor (reschedule = change time) with keyword lint (`comment X` → warn if X not in `keywords`), simple dashboard.

### MCP `/api/mcp`
`@modelcontextprotocol/sdk`, stateless streamable HTTP. Tools per spec. Upload-Post's own MCP server is **not** used for posting: it would skip our calendar and activity log.

## 4. Env vars
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
SUPABASE_SECRET_KEY=
MCP_KEYS=
UPLOADPOST_API_KEY=
UPLOADPOST_PROFILE=            # profile username with YT/IG/TT connected
UPLOADPOST_MODE=private        # private = TT only-me + YT private, IG refused; public = live
CRON_SECRET=
APP_TIMEZONE=America/New_York
HOME_TIMEZONE=Europe/Prague
NEXT_PUBLIC_SITE_URL=
```

## 5. Build order
DB/RLS → auth → uploads → Upload-Post client + schedule → calendar → sync → dashboard → MCP → README.
First live test, only after your go: one TikTok `SELF_ONLY` + YouTube `private` post scheduled a week out, then edit, reschedule, cancel. Nothing public.

## 6. Video ideas board (added 2026-12-10)
- Table `ideas` (name, status, markdown body) + private bucket `idea-files` (`<idea_id>/<file>`), migration `20261210000000_ideas.sql`.
- Statuses: Idea → Draft → Script draft → Script approved → Recorded → For editing → Draft edit → Approved.
- `/ideas`: board (column per status) or list. Detail: name, status dropdown + "next" button, autosaved markdown body
  (new ideas start with Idea / Script / Notes headings), paste/drop images or files into the text (uploaded, linked as
  `assets/<file>`), file panel (TUS, ≤5 GB), preview.
- Export: browser-built ZIP `<slug>/idea.md` + `<slug>/assets/*` (relative links), streamed to disk in Chrome. For Claude Code.
- Approved → "Create post" opens the post editor with the title filled in. No drag-and-drop.
