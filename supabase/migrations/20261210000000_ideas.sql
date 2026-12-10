-- Video ideas board: one table + a private bucket for scripts' images, screen recordings, screenshots.
create type idea_status as enum (
  'idea', 'draft', 'script_draft', 'script_approved', 'recorded', 'for_editing', 'draft_edit', 'approved'
);

create table ideas (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  status      idea_status not null default 'idea',
  -- Markdown. Images/files are referenced as assets/<filename>, the same relative path used in the ZIP export.
  body        text not null default '',
  created_by  uuid references profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index ideas_status_idx on ideas (status, updated_at desc);
create trigger ideas_touch before update on ideas
  for each row execute function public.touch_updated_at();

alter table ideas enable row level security;
create policy ideas_all on ideas for all to authenticated
  using (public.is_allowed()) with check (public.is_allowed());

grant select, insert, update, delete on public.ideas to authenticated;
grant all on public.ideas to service_role;

-- Private bucket: files are read through short-lived signed URLs only. Path: <idea_id>/<filename>.
-- 5 GB per file (screen recordings); the project-wide upload limit (Storage settings) must be >= this.
insert into storage.buckets (id, name, public, file_size_limit)
values ('idea-files', 'idea-files', false, 5368709120)
on conflict (id) do nothing;

create policy idea_files_select on storage.objects for select to authenticated
  using (bucket_id = 'idea-files' and public.is_allowed());
create policy idea_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'idea-files' and public.is_allowed());
create policy idea_files_update on storage.objects for update to authenticated
  using (bucket_id = 'idea-files' and public.is_allowed());
create policy idea_files_delete on storage.objects for delete to authenticated
  using (bucket_id = 'idea-files' and public.is_allowed());
