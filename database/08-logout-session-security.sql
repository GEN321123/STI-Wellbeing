-- Run EIGHTH, after 07-portal-integration.sql.
-- No application records are changed. Enforces that each API request's JWT
-- belongs to a session that still exists in Supabase Auth after logout.

create or replace function public.is_active_auth_session()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null
     and exists (
       select 1
       from auth.sessions s
       where s.id = nullif(auth.jwt() ->> 'session_id', '')::uuid
         and s.user_id = auth.uid()
     );
$$;

revoke all on function public.is_active_auth_session() from public, anon;
grant execute on function public.is_active_auth_session() to authenticated;

-- All existing application tables require a live Auth session for every
-- SELECT/INSERT/UPDATE/DELETE, in addition to their existing ownership policies.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'profiles','mood_history','appointments','tasks','activity_log',
    'journal_entries','student_concerns','counselor_responses',
    'counselor_private_notes','announcements','wellbeing_activities',
    'activity_registrations','notifications'
  ] loop
    -- Some deployments do not include optional modules (for example, this
    -- project has no journal_entries table). Secure only tables that exist.
    if to_regclass(format('public.%I', table_name)) is null then
      continue;
    end if;
    execute format('alter table public.%I enable row level security', table_name);
    execute format('drop policy if exists active_auth_session_required on public.%I', table_name);
    execute format(
      'create policy active_auth_session_required on public.%I as restrictive for all to authenticated using (public.is_active_auth_session()) with check (public.is_active_auth_session())',
      table_name
    );
  end loop;
end $$;

-- Student-only private records stay inaccessible to counselor accounts.
drop policy if exists student_role_only on public.mood_history;
create policy student_role_only on public.mood_history as restrictive for all to authenticated
  using (not public.is_counselor()) with check (not public.is_counselor());
drop policy if exists student_role_only on public.tasks;
create policy student_role_only on public.tasks as restrictive for all to authenticated
  using (not public.is_counselor()) with check (not public.is_counselor());

-- Tighten student write/read policies so counselor accounts cannot use student actions.
drop policy if exists "students read own appointments" on public.appointments;
create policy "students read own appointments" on public.appointments for select to authenticated
  using (auth.uid() = user_id and not public.is_counselor());
drop policy if exists "students insert own appointments" on public.appointments;
create policy "students insert own appointments" on public.appointments for insert to authenticated
  with check (auth.uid() = user_id and status = 'Pending Review' and not public.is_counselor());
drop policy if exists "students delete own appointments" on public.appointments;
create policy "students delete own appointments" on public.appointments for delete to authenticated
  using (auth.uid() = user_id and not public.is_counselor());
drop policy if exists students_cancel_appointment on public.appointments;
create policy students_cancel_appointment on public.appointments for update to authenticated
  using (auth.uid() = user_id and not public.is_counselor())
  with check (auth.uid() = user_id and status = 'Cancelled' and not public.is_counselor());

drop policy if exists concerns_student_all on public.student_concerns;
create policy concerns_student_all on public.student_concerns for select to authenticated
  using (student_id = auth.uid() and not public.is_counselor());
drop policy if exists concerns_student_insert on public.student_concerns;
create policy concerns_student_insert on public.student_concerns for insert to authenticated
  with check (student_id = auth.uid() and not public.is_counselor());

drop policy if exists responses_student_read on public.counselor_responses;
create policy responses_student_read on public.counselor_responses for select to authenticated
  using (student_id = auth.uid() and not public.is_counselor());

drop policy if exists registrations_student_read on public.activity_registrations;
create policy registrations_student_read on public.activity_registrations for select to authenticated
  using (student_id = auth.uid() and not public.is_counselor());
drop policy if exists registrations_student_write on public.activity_registrations;
create policy registrations_student_write on public.activity_registrations for insert to authenticated
  with check (
    student_id = auth.uid() and status = 'Registered' and not public.is_counselor()
    and exists(select 1 from public.wellbeing_activities a where a.id = public.activity_registrations.activity_id and a.status = 'Published')
  );
drop policy if exists registrations_student_cancel on public.activity_registrations;
create policy registrations_student_cancel on public.activity_registrations for update to authenticated
  using (student_id = auth.uid() and not public.is_counselor())
  with check (student_id = auth.uid() and status = 'Cancelled' and not public.is_counselor());
