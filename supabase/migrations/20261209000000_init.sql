-- hrmorganic-planner: initial schema
-- Two allowlisted users, equal permissions. Owner-only actions (allowlist, revoking
-- others' API keys) go through server routes using the service role after checking
-- the caller's email == OWNER_EMAIL, so no owner logic lives in RLS.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- types
create type platform     as enum ('yt', 'ig', 'tt');
create type post_status  as enum ('idea', 'ready', 'scheduled', 'posted', 'failed');
create type ig_graduation as enum ('SS_PERFORMANCE', 'MANUAL');
create type actor_source as enum ('web', 'mcp', 'cron', 'webhook');

-- ---------------------------------------------------------------- profiles (= allowlist)
create table profiles (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid unique references auth.users(id) on delete set null, -- linked on first login
  email       text not null,
  name        text not null,
  created_at  timestamptz not null default now()
);
create unique index profiles_email_lower_idx on profiles (lower(email));

-- Is the current JWT holder on the allowlist? SECURITY DEFINER so it can read
-- profiles without recursing through profiles' own RLS.
create or replace function public.is_allowed()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where lower(p.email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke all on function public.is_allowed() from public;
grant execute on function public.is_allowed() to authenticated;

-- Link profiles.user_id when an allowlisted email first creates an auth user.
create or replace function public.link_profile_on_signup()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles set user_id = new.id
  where lower(email) = lower(new.email) and user_id is null;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.link_profile_on_signup();

-- And the reverse: profile added for an email that already has an auth user.
create or replace function public.link_profile_on_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.user_id is null then
    select u.id into new.user_id from auth.users u where lower(u.email) = lower(new.email) limit 1;
  end if;
  return new;
end $$;
create trigger profiles_link_user before insert on profiles
  for each row execute function public.link_profile_on_insert();

-- ---------------------------------------------------------------- keywords (ManyChat mirror)
create table keywords (
  id           uuid primary key default gen_random_uuid(),
  keyword      text not null,
  dm_link      text,
  description  text,
  created_by   uuid references profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create unique index keywords_keyword_upper_idx on keywords (upper(keyword));

-- ---------------------------------------------------------------- posts
create table posts (
  id                   uuid primary key default gen_random_uuid(),
  title                text not null default '',
  video_url            text,               -- public URL in our bucket `videos` (persistent; Upload-Post staging expires)
  video_path           text,               -- storage object path (for delete/cleanup)
  video_size_bytes     bigint,
  video_width          int,
  video_height         int,
  video_duration_s     numeric(7,2),
  caption              text not null default '',  -- IG caption, TikTok caption, YouTube description
  platforms            platform[] not null default '{}',
  scheduled_at         timestamptz,        -- UTC
  ig_trial             boolean not null default false,
  ig_trial_graduation  ig_graduation not null default 'SS_PERFORMANCE',
  manychat_keyword     text,               -- soft reference to keywords.keyword
  status               post_status not null default 'idea',
  -- Upload-Post: one job per post covering all platforms.
  upload_post_job_id   text unique,        -- from POST /upload with scheduled_date
  upload_post_request_id text,             -- from status/webhook once processing starts
  -- per platform: {"yt": {"platform_post_id","post_url","status","error","post_id_resolved_late"}, ...}
  upload_post          jsonb not null default '{}'::jsonb,
  -- latest views per platform, null = not reported: {"yt": 1234, "ig": null, "tt": 88}
  views                jsonb not null default '{}'::jsonb,  -- values: bigint or null, never faked
  views_synced_at      timestamptz,
  notes                text,
  created_by           uuid references profiles(id) on delete set null,
  scheduled_by         uuid references profiles(id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint scheduled_needs_time check (status not in ('scheduled','posted') or scheduled_at is not null),
  constraint scheduled_needs_video check (status not in ('scheduled','posted') or video_url is not null),
  constraint scheduled_needs_platforms check (status not in ('scheduled','posted') or cardinality(platforms) > 0),
  constraint trial_needs_ig check (not ig_trial or 'ig' = any(platforms))
);
create index posts_scheduled_at_idx on posts (scheduled_at);
create index posts_status_idx on posts (status);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;
create trigger posts_touch before update on posts
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- metrics (snapshots)
create table metrics (
  id           bigint generated always as identity primary key,
  post_id      uuid not null references posts(id) on delete cascade,
  platform     platform not null,
  views        bigint,                     -- null = platform did not report views; never 0-filled
  captured_at  timestamptz not null,       -- when we read the live value from Upload-Post
  synced_at    timestamptz not null default now(),
  unique (post_id, platform, captured_at)
);
create index metrics_post_idx on metrics (post_id, platform, captured_at);
create index metrics_captured_idx on metrics (captured_at);

-- ---------------------------------------------------------------- activity log
create table activity_log (
  id          bigint generated always as identity primary key,
  user_id     uuid references profiles(id) on delete set null,  -- null for cron
  source      actor_source not null default 'web',
  action      text not null,              -- e.g. post.create, post.schedule, key.revoke
  post_id     uuid references posts(id) on delete set null,
  details     jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index activity_log_created_idx on activity_log (created_at desc);
create index activity_log_post_idx on activity_log (post_id);

-- ---------------------------------------------------------------- api keys (MCP)
create table api_keys (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles(id) on delete cascade,
  key_hash    text not null unique,       -- sha256(key) hex; key itself shown once, never stored
  key_prefix  text not null,              -- first 8 chars, for display ("hrm_ab12…")
  label       text not null default '',
  created_at  timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at  timestamptz
);
create index api_keys_user_idx on api_keys (user_id);

-- ---------------------------------------------------------------- RLS
alter table profiles     enable row level security;
alter table keywords     enable row level security;
alter table posts        enable row level security;
alter table metrics      enable row level security;
alter table activity_log enable row level security;
alter table api_keys     enable row level security;

-- profiles: allowlisted users may read; writes only via service role (owner routes).
create policy profiles_read on profiles for select to authenticated using (public.is_allowed());

-- posts / keywords: full CRUD for allowlisted users, equal permissions.
create policy posts_all on posts for all to authenticated
  using (public.is_allowed()) with check (public.is_allowed());
create policy keywords_all on keywords for all to authenticated
  using (public.is_allowed()) with check (public.is_allowed());

-- metrics: read-only for users; written by the sync cron (service role).
create policy metrics_read on metrics for select to authenticated using (public.is_allowed());

-- activity_log: read all; insert only as yourself; no update/delete (append-only).
create policy activity_read on activity_log for select to authenticated using (public.is_allowed());
create policy activity_insert on activity_log for insert to authenticated
  with check (public.is_allowed()
              and user_id = (select id from public.profiles where user_id = auth.uid()));

-- api_keys: each user sees/creates/revokes only their own. Owner revoking others = service role.
create policy api_keys_own_read on api_keys for select to authenticated
  using (public.is_allowed() and user_id = (select id from public.profiles where user_id = auth.uid()));
create policy api_keys_own_insert on api_keys for insert to authenticated
  with check (public.is_allowed() and user_id = (select id from public.profiles where user_id = auth.uid()));
create policy api_keys_own_revoke on api_keys for update to authenticated
  using (public.is_allowed() and user_id = (select id from public.profiles where user_id = auth.uid()))
  with check (user_id = (select id from public.profiles where user_id = auth.uid()));
-- no column for key_hash is ever selected by the client; routes select explicit columns.

-- ---------------------------------------------------------------- storage: bucket `videos`
-- 1 GB per-file cap on the bucket; the project-wide limit (Supabase Pro setting) must be >= this.
-- Instagram's own 300 MB cap is enforced in the app when IG is selected.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('videos', 'videos', true, 1073741824, array['video/mp4', 'video/quicktime'])
on conflict (id) do nothing;

-- public=true gives anonymous read via the public URL (Upload-Post fetches it from there).
-- Writes only for allowlisted users (TUS with their JWT; MCP gets a signed-upload token minted server-side).
create policy videos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'videos' and public.is_allowed());
create policy videos_update on storage.objects for update to authenticated
  using (bucket_id = 'videos' and public.is_allowed());
create policy videos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'videos' and public.is_allowed());
-- TUS resume needs select on own in-progress objects:
create policy videos_select on storage.objects for select to authenticated
  using (bucket_id = 'videos' and public.is_allowed());
