# hrmorganic-planner

Content planner and posting hub for the hrmorganic channel: one video → YouTube Shorts, Instagram Reels, TikTok.
Two users (Hrmo, Viktoria). Posting goes through [Upload-Post](https://upload-post.com).

- **Calendar** (week/month) in US Eastern time, with your home time shown on hover, plus a backlog of ideas and ready posts.
- **Post editor**: resumable video upload (≤1 GB), caption/title limits, 9:16 and duration checks, IG trial reels,
  ManyChat keyword picker, and a warning when a caption says "comment X" but X isn't a keyword.
- **Scheduling** via Upload-Post: schedule, edit time/text, unschedule, retry failed platforms, publish now (typed confirmation).
- **Sync**: post status hourly, views every 6 h (missing views stay empty, never 0).
- **Dashboard**: KPIs, views over time per platform, top/bottom 10.
- **MCP server** so Claude can plan and schedule posts.

Design notes and the Upload-Post pitfalls designed around: [PLAN.md](PLAN.md).

## Stack

Next.js 16 (App Router) · Tailwind 4 · Recharts · Supabase (Postgres, Auth, Storage) · Vercel (Pro) · Upload-Post API.

## Setup

### 1. Supabase
1. Project `content` (org Propagandistan, Pro plan: needed for >50 MB uploads and no auto-pause).
2. SQL editor → run, in order:
   - `supabase/migrations/20261209000000_init.sql` (tables, RLS, storage bucket `videos`)
   - `supabase/migrations/20261209000100_grants.sql`
3. Authentication → Users → **Add user** for each person (email + password). Then run
   `supabase/create-users.sql` with your emails/names to create their `profiles` rows (a profile is what grants access).
4. Authentication → Sign In / Providers → turn **off** "Allow new users to sign up".

### 2. Upload-Post
1. Users → profile (e.g. `default`) → connect YouTube, Instagram, TikTok.
2. API Keys → create a key.

### 3. Vercel
Import the GitHub repo. Env vars (Production + Preview), see [.env.example](.env.example):

| Var | Value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | `sb_publishable_…` |
| `SUPABASE_SECRET_KEY` | `sb_secret_…` (**Sensitive**) |
| `NEXT_PUBLIC_SITE_URL` | your domain |
| `APP_TIMEZONE` | `America/New_York` |
| `HOME_TIMEZONE` | where you are, e.g. `Europe/Prague` (hint only) |
| `UPLOADPOST_API_KEY` | (**Sensitive**) |
| `UPLOADPOST_PROFILE` | `default` |
| `UPLOADPOST_MODE` | `private` until you've tested, then `public` |
| `MCP_KEYS` | `hrm_…:you@…,hrm_…:viktoria@…` (**Sensitive**) |
| `CRON_SECRET` | `openssl rand -hex 32` (**Sensitive**) |

`NEXT_PUBLIC_*` values are baked in at build time: redeploy after changing them.
Crons (`vercel.json`) run **only on the production deployment**: status at :07 every hour, views at :23 every 6 h.

Branches get preview deployments; `main` is production.

### `UPLOADPOST_MODE`
- `private` (default): TikTok posts as "only me", YouTube as private, Instagram is refused (it has no private mode).
- `public`: real posting. TikTok public, YouTube public, IG Reel (or trial reel).

## MCP (Claude)

One key per person, generated with:

```bash
openssl rand -base64 32 | tr -d '=+/' | sed 's/^/hrm_/'
```

Add `key:email` to `MCP_KEYS` in Vercel, redeploy, then:

```bash
claude mcp add --transport http hrmorganic https://<domain>/api/mcp --header "Authorization: Bearer <key>"
```

Tools: `list_posts`, `create_post`, `get_upload_url`, `schedule_post`, `reschedule_post`, `get_performance`,
`list_keywords`, `add_keyword`. Times are `YYYY-MM-DDTHH:mm` in `APP_TIMEZONE` (or ISO with Z/offset).
`schedule_post` never publishes immediately unless `publish_now=true` **and** `confirm="PUBLISH"`.

Upload a video from the command line: call `get_upload_url`, then

```bash
curl -X PUT -H "Content-Type: video/mp4" --data-binary @clip.mp4 "<upload_url>"
```

and pass the returned `video_path` to `create_post`.

## Safety rules (how posting can't go wrong silently)

- Scheduled times must be ≥ 2 min ahead. Publish-now needs an explicit confirmation (typed `PUBLISH`).
- A post is claimed `ready → scheduled` atomically before calling Upload-Post, so a double click can't double-post.
- Upload-Post has no idempotency key: if a create times out, the app looks for the job in Upload-Post's queue instead of
  resending. If it can't tell, the post is marked **uncertain**: check the Upload-Post dashboard, then use
  "Mark as not scheduled" only if it isn't there.
- Edits go to Upload-Post first; the database changes only on success. Video/platform changes = Unschedule → edit → Schedule.
- Edits within 60 s of publishing are refused by Upload-Post (shown as "too late").
- TikTok's post ID can arrive up to 24 h after publishing (moderation); views stay empty until then.

## Local development

```bash
cp .env.example .env.local   # fill in values
npm install
npm run dev
```

`npm run lint`, `npx tsc --noEmit`, `npm run build` must pass before pushing.

## Not in the MVP

Drag-and-drop on the calendar, Upload-Post webhooks, activity log, X/Twitter (planned next), comparison/trials panels.
