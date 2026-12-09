-- Run SIXTH in Supabase > SQL Editor > New query (after 01 -> 05)
-- Adds what the full Website 1 pages need:
--   * counselor accounts (profiles.role) and counselor access to appointments
--   * student ID / program on profiles, and the Settings page data (guardian contact, privacy)
--   * richer appointments (mode, reason, status, counselor note)
--   * journal entries (private to each student)
-- Safe to run more than once.

-- ---------------------------------------------------------------------------
-- 1. Profiles: role, student info, settings
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column if not exists role text not null default 'student',
  add column if not exists student_id text,
  add column if not exists program text,
  add column if not exists settings jsonb not null default '{}'::jsonb;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('student', 'counselor'));

-- Students can never choose their own role: they may only insert id + full_name
-- (role then takes its default, 'student') and update the columns listed below.
revoke insert, update on public.profiles from authenticated;
grant insert (id, full_name) on public.profiles to authenticated;
grant update (full_name, student_id, program, settings, updated_at) on public.profiles to authenticated;

-- True when the signed-in user is a counselor. SECURITY DEFINER so the check can
-- read profiles without tripping over profiles' own row-level security.
create or replace function public.is_counselor()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'counselor');
$$;
grant execute on function public.is_counselor() to authenticated;

drop policy if exists "counselors read profiles" on public.profiles;
create policy "counselors read profiles" on public.profiles
  for select to authenticated using (public.is_counselor());

-- ---------------------------------------------------------------------------
-- 2. Appointments: more fields + counselor access
-- ---------------------------------------------------------------------------
alter table public.appointments
  add column if not exists mode text default 'In-person',
  add column if not exists reason text,
  add column if not exists status text not null default 'Pending Review',
  add column if not exists counselor_note text,
  add column if not exists rescheduled boolean not null default false;

update public.appointments set status = 'Confirmed' where confirmed and status = 'Pending Review';

drop policy if exists "own rows" on public.appointments;
drop policy if exists "students read own appointments" on public.appointments;
drop policy if exists "students insert own appointments" on public.appointments;
drop policy if exists "students delete own appointments" on public.appointments;
drop policy if exists "counselors read appointments" on public.appointments;
drop policy if exists "counselors update appointments" on public.appointments;

create policy "students read own appointments" on public.appointments
  for select to authenticated using (auth.uid() = user_id);
-- A student can only create a pending request; only a counselor can confirm it.
create policy "students insert own appointments" on public.appointments
  for insert to authenticated with check (auth.uid() = user_id and status = 'Pending Review');
create policy "students delete own appointments" on public.appointments
  for delete to authenticated using (auth.uid() = user_id);

create policy "counselors read appointments" on public.appointments
  for select to authenticated using (public.is_counselor());
create policy "counselors update appointments" on public.appointments
  for update to authenticated using (public.is_counselor()) with check (public.is_counselor());

grant select, insert, update, delete on public.appointments to authenticated;

-- ---------------------------------------------------------------------------
-- 3. Journal entries (private: counselors cannot read them)
-- ---------------------------------------------------------------------------
create table if not exists public.journal_entries (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 1 and 120),
  mood text,
  body text,
  created_at timestamptz not null default now()
);

alter table public.journal_entries enable row level security;
drop policy if exists "own rows" on public.journal_entries;
create policy "own rows" on public.journal_entries
  for all to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);

grant select, insert, update, delete on public.journal_entries to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Making someone a counselor (run by you, in the SQL Editor, never from the website)
-- ---------------------------------------------------------------------------
-- 1) Authentication > Users > Add user (tick "Auto Confirm User") with the counselor's school email.
--    The email must pass 05-school-email-only.sql (school domain, or add it to extra_allowed there).
-- 2) Then run:
--      update public.profiles set role = 'counselor', full_name = 'Ms. Elena Reyes, RGC'
--      where id = (select id from auth.users where email = 'counselor@ortigas-cainta.sti.edu.ph');
