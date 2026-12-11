-- Approved idea → post: remember which idea a post came from (its script feeds the AI title/caption drafts).
alter table posts add column if not exists idea_id uuid references ideas(id) on delete set null;
create index if not exists posts_idea_idx on posts (idea_id);

-- Small key/value store for app settings. Used for the writing style ("voice") the AI follows.
create table if not exists settings (
  key         text primary key,
  value       text not null default '',
  updated_by  uuid references profiles(id) on delete set null,
  updated_at  timestamptz not null default now()
);
alter table settings enable row level security;
create policy settings_all on settings for all to authenticated
  using (public.is_allowed()) with check (public.is_allowed());
grant select, insert, update, delete on public.settings to authenticated;
grant all on public.settings to service_role;
