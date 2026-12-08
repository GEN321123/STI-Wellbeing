-- Run FIRST in Supabase > SQL Editor > New query
-- Main tables. Row Level Security makes sure each student only sees their own rows.

create table if not exists mood_history (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id),
  score int not null,
  created_at timestamptz default now()
);

create table if not exists appointments (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id),
  counselor text, topic text, date date, time text,
  confirmed boolean default false,
  created_at timestamptz default now()
);

create table if not exists tasks (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id),
  text text, done boolean default false,
  created_at timestamptz default now()
);

alter table mood_history enable row level security;
alter table appointments enable row level security;
alter table tasks enable row level security;

drop policy if exists "own rows" on mood_history;
drop policy if exists "own rows" on appointments;
drop policy if exists "own rows" on tasks;

create policy "own rows" on mood_history for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own rows" on appointments for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own rows" on tasks for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant usage on schema public to authenticated;
grant select, insert, update, delete on mood_history, appointments, tasks to authenticated;
grant usage, select on all sequences in schema public to authenticated;
