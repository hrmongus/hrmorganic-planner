-- Feedback thread per idea: short notes between Hrmo and Vika on the script and edit versions.
create table if not exists idea_feedback (
  id          uuid primary key default gen_random_uuid(),
  idea_id     uuid not null references ideas(id) on delete cascade,
  author      uuid references profiles(id) on delete set null,
  body        text not null check (length(btrim(body)) > 0),
  created_at  timestamptz not null default now()
);
create index if not exists idea_feedback_idea_idx on idea_feedback (idea_id, created_at);
alter table idea_feedback enable row level security;
create policy idea_feedback_all on idea_feedback for all to authenticated
  using (public.is_allowed()) with check (public.is_allowed());
grant select, insert, update, delete on public.idea_feedback to authenticated;
grant all on public.idea_feedback to service_role;
