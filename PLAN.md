# hrmorganic-planner — plan (awaiting OK)

## 1. Blotato API findings (docs read 2026-12-09, help.blotato.com)

Base `https://backend.blotato.com/v2`, header `blotato-api-key: <key>` (not Bearer; `api.blotato.com` is not valid).

| Need | Endpoint | Notes |
|---|---|---|
| Accounts | `GET /users/me/accounts` | gives `accountId` per platform — stored as env `BLOTATO_ACCOUNT_ID_{YT,IG,TT}` |
| Schedule | `POST /posts` (30/min) | body `{ post: {accountId, content:{text, mediaUrls, platform}, target:{targetType,…}}, scheduledTime }`. `scheduledTime` is **top level**, ISO 8601 with offset. Returns `201 {postSubmissionId, scheduledTime}` |
| IG trial | `post.target.trial = { graduationStrategy: "MANUAL" \| "SS_PERFORMANCE" }` | reels only; IG `mediaType` defaults to `reel` for video. Spec's field name is correct. |
| Submission status | `GET /posts/:postSubmissionId` | `in-progress \| scheduled \| published \| failed`; `publicUrl`, `errorMessage` |
| Reschedule / edit / cancel | `PATCH /schedules/:id` `{patch:{scheduledTime, draft?}}`, `DELETE /schedules/:id` | needs **schedule id**, not submission id; time must be future; `draft` must be full object |
| Status + views | `GET /posts?since&until&status&platform` (60/min) | published items carry `state.postUrl` + `state.analytics.{latest,history}` |
| Single post analytics | `GET /posts/:publishedId/analytics` | needs **published post id** |

Required per-platform target fields (not in the spec, I will default them — confirm):
- **YouTube**: `title` (← post.title), `privacyStatus: "public"`, `shouldNotifySubscribers: true`.
- **TikTok**: `privacyLevel: "PUBLIC_TO_EVERYONE"`, `disabledComments/Duet/Stitch: false`, `isBrandedContent: false`, `isYourBrand: false`, `isAiGenerated: false`.
- **Instagram**: none required; `shareToFeed` left default.

### Contradictions / risks vs. spec

1. **"Missing scheduledTime = publish now."** Blotato publishes immediately if `scheduledTime` is absent. The client will refuse to build a request without `scheduledTime` unless `publishNow === true` is passed explicitly, and the server rejects `scheduled_at < now + 2 min`.
2. **Three different IDs, no documented link between them.** `postSubmissionId` (create) ≠ schedule id (PATCH/DELETE) ≠ published post id (analytics). Blotato's own docs say to find the others by matching listings. Plan: correlate on `platform + accountId + mediaUrls[0] == our video_url` (video URL is unique per post), fallback `platform + time ±5 min + text`. Resolved IDs are cached in `posts.blotato_ids`. **Unverified:** whether Blotato echoes our media URL or re-hosts it — must test with your real key in step 4.
3. **IG trial graduation is not exposed** anywhere in the API (confirmed via docs query). The trials panel will always show "unknown" + the strategy used. No inference.
4. **Metrics cadence depends on your Blotato plan, not our cron.** Blotato snapshots at fixed checkpoints after publish: Solo = 1d/7d/14d/30d only; Team = 2h, daily to d8, then every 2–3d to d30; Agency adds 6h and 90d. Reading never triggers a fetch. So a 6h cron on Solo mostly re-reads the same snapshot — growth charts will have ≤4 points per post. Metrics also require a paid plan. `metrics.captured_at` = Blotato's `fetchedAt` with a unique key, so re-syncs are idempotent and we can backfill `history`.
5. **YouTube views lag** (Analytics API, finalized views) — Blotato numbers will be below the public counter. Not a bug.
6. **Vercel cron every 6h needs Vercel Pro.** Hobby limits cron to once/day. If you're on Hobby: Supabase `pg_cron` + `pg_net` calling `/api/cron/sync` with `CRON_SECRET`. Tell me which.
7. **Supabase file size limit**: Free plan global limit is 50 MB per file. 1080p Shorts usually fit; 4K won't. Pro allows raising it.
8. Analytics only exist for posts published *through Blotato*. Anything posted manually never gets views here.

Bonus finding: Blotato has a native IG/FB **DM-automation API** (`/dm-automations`). Out of scope; `keywords` stays a manual ManyChat mirror.

## 2. Architecture

- Next.js App Router on Vercel; Supabase (Postgres, Auth, Storage); Tailwind; Recharts.
- `lib/supabase/{server,browser,admin}.ts` — admin = service role, server-only.
- `lib/blotato.ts` — typed client, no direct platform APIs. `schedulePost(post, {publishNow?})`, `reschedule`, `cancel`, `listPosts`.
- `lib/actions/*` — one module per mutation; each writes `activity_log` with `{user_id, source: web|mcp|cron}`. Both the UI (server actions) and MCP tools call the same functions, so the logic and logging are identical.
- Auth (dashboard): magic link. Public signups **disabled** in Supabase; the owner's "add user" creates the auth user via service role. Login form checks the allowlist first; RLS `is_allowed()` is the real gate.
- Auth (MCP): `Authorization: Bearer hrm_<32 random bytes b64url>`; stored as sha256 hex; lookup by hash, reject revoked, touch `last_used_at`. Requests then run with the service role + explicit actor (API keys aren't Supabase JWTs).
- Owner-only (`OWNER_EMAIL`): `/settings/users` (allowlist CRUD) and revoking any key — server routes check session email, then use service role.

### Uploads
- Dashboard: `tus-js-client` → `https://<ref>.storage.supabase.co/storage/v1/upload/resumable`, 6 MB chunks, user's JWT, progress bar. mp4/mov only (also enforced by bucket `allowed_mime_types`). 9:16 check client-side via `<video>` metadata (warn, don't block).
- MCP `get_upload_url(filename)`: server calls `createSignedUploadUrl(path)` → returns the signed URL (plain PUT) **and** token for TUS (`x-signature` header), plus the final public URL. Valid 2h.
- Path: `videos/<yyyy>/<uuid>/<sanitized-filename>` → unique public URL per post (also the Blotato correlation key).

### Post status
`idea → ready → scheduled → posted | failed`. Per-platform state in `blotato_ids[p].status`. Aggregate: any platform failed → `failed`; all published → `posted`; otherwise `scheduled`. Retry only schedules platforms without a `submission_id` (never re-POST a successful one → no duplicates).

### Calendar
Week + month grid in Europe/Prague (`APP_TIMEZONE`), stored UTC. Drag (dnd-kit) → `reschedulePost`: if scheduled, `PATCH /schedules/:id` per platform first, DB only after all succeed; posted posts can't be dragged. Backlog column = idea + ready.

### Editor
Upload, title, caption, platforms, datetime (Prague), IG trial toggle + strategy, keyword picker. Caption lint: regex `comment\s+["“]?([A-Z0-9_]+)` (case-insensitive) → warn if not in `keywords`.

### Sync cron `/api/cron/sync` (protected by `CRON_SECRET`)
1. Pending submissions → `GET /posts/:submissionId`, update per-platform status.
2. `GET /posts?since=<oldest active post − 1d>&status=published&status=failed&status=scheduled`, paginate, correlate, store schedule/published IDs + `publicUrl`.
3. For published items: `views[p] = latest.metrics.viewsCount ?? null` (string → bigint); insert every `history` snapshot into `metrics` (`on conflict do nothing`).
4. Log one `cron` activity row with counts. Missing metric → null, never 0.

### Dashboard `/dashboard`
KPI row (posts, total views, avg/post, best post; 7d/30d/90d toggle), views-over-time line per platform (summed latest-per-post snapshots by day), per-post platform comparison bars, IG trials panel, top/bottom 10 table with keyword column, empty states.

### MCP `/api/mcp`
`@modelcontextprotocol/sdk`, stateless streamable HTTP (no sessions — fits serverless). Tools: `list_posts(range,status)`, `create_post(title,caption,platforms,scheduled_at?,video_url,ig_trial?,manychat_keyword?)`, `get_upload_url(filename)`, `schedule_post(id, publish_now?=false)`, `reschedule_post(id,time)`, `get_performance(range)`, `list_keywords`, `add_keyword`.

## 3. Env vars (`.env.example`)
```
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
OWNER_EMAIL=
BLOTATO_API_KEY=
BLOTATO_ACCOUNT_ID_YT=
BLOTATO_ACCOUNT_ID_IG=
BLOTATO_ACCOUNT_ID_TT=
CRON_SECRET=
APP_TIMEZONE=Europe/Prague
NEXT_PUBLIC_SITE_URL=
```

## 4. Build order
DB/RLS → auth → uploads → Blotato client + schedule → calendar → sync cron → dashboard → MCP → README. Demo after each. Nothing hits a live Blotato account (= public post) without your explicit go; test scheduling uses TikTok `SELF_ONLY` / YouTube `private` on a far-future date, then cancel, only after you approve.
