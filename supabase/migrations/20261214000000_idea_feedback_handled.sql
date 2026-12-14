-- Editing loop: feedback is "handled" once an editor (or their Claude Code) dealt with it.
alter table idea_feedback add column if not exists handled_at  timestamptz;
alter table idea_feedback add column if not exists handled_by  uuid references profiles(id) on delete set null;
alter table idea_feedback add column if not exists result_file text; -- the version uploaded in response
create index if not exists idea_feedback_open_idx on idea_feedback (created_at) where handled_at is null;
