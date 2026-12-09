-- Explicit table privileges. This project grants nothing to API roles by default,
-- so without these even logged-in users get "permission denied" before RLS is consulted.
-- anon (not logged in) gets nothing. RLS still decides which rows authenticated users see.
grant usage on schema public to authenticated, service_role;

grant select, insert, update, delete on public.posts    to authenticated;
grant select, insert, update, delete on public.keywords to authenticated;
grant select                         on public.profiles to authenticated;
grant select                         on public.metrics  to authenticated;

grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated;

revoke all on all tables in schema public from anon;

-- authenticated inherited TRUNCATE/TRIGGER/REFERENCES; TRUNCATE bypasses RLS, so drop them.
revoke truncate, trigger, references on all tables in schema public from authenticated;
