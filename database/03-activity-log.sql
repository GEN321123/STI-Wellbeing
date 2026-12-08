-- Run THIRD in Supabase > SQL Editor > New query (records what students do on the site)
create table if not exists activity_log (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  email text default (auth.jwt() ->> 'email'),
  action text not null,
  details jsonb,
  page text,
  created_at timestamptz not null default now()
);

alter table activity_log enable row level security;

drop policy if exists "insert own activity" on activity_log;
drop policy if exists "read own activity" on activity_log;

-- Students can add and read their own entries, but cannot edit or delete them.
create policy "insert own activity" on activity_log
  for insert to authenticated with check (auth.uid() = user_id);
create policy "read own activity" on activity_log
  for select to authenticated using (auth.uid() = user_id);

grant select, insert on activity_log to authenticated;
grant usage, select on all sequences in schema public to authenticated;
