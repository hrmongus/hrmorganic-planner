-- One post per final cut of an idea (v1, v2, ...). Version files live in the idea's folder as
-- draft-v<n>--<name> / final-v<n>--<name>; the post remembers which one it was made from.
alter table posts add column if not exists idea_version text;
create unique index if not exists posts_idea_version_uniq on posts (idea_id, idea_version)
  where idea_id is not null and idea_version is not null;
