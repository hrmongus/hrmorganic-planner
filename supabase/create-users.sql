-- One-time setup, run in the Supabase SQL editor AFTER creating both users in
-- Authentication → Users → "Add user" (email + password, "Auto confirm" on).
-- A profile row is what grants access; an auth user without one is refused.
insert into public.profiles (email, name) values
  ('YOUR_EMAIL', 'YOUR_NAME'),
  ('VICTORIA_EMAIL', 'Victoria')
on conflict do nothing;
