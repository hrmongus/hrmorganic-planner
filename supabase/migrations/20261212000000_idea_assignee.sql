-- Who an idea is waiting on (Hrmo or Viktoria). Anyone can switch it.
alter table ideas add column if not exists assignee uuid references profiles(id) on delete set null;
