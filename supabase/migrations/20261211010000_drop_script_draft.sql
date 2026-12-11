-- "Script draft" was the same as "Draft": move those ideas to draft and drop the enum value.
-- Postgres can't remove an enum value in place, so swap the type.
alter type idea_status rename to idea_status_old;
create type idea_status as enum ('idea', 'draft', 'script_approved', 'recorded', 'for_editing', 'draft_edit', 'approved');
alter table ideas alter column status drop default;
alter table ideas alter column status type idea_status
  using (case when status::text = 'script_draft' then 'draft' else status::text end)::idea_status;
alter table ideas alter column status set default 'idea';
drop type idea_status_old;
