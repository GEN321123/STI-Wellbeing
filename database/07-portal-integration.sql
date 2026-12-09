-- Run SEVENTH after 01-06. Safe, additive integration for the existing STI-Wellbeing schema.
-- Private counseling notes are separated from student-visible replies.
-- Defensive role bootstrap for the case where migration 06 did not persist its role DDL.
alter table public.profiles add column if not exists role text not null default 'student';
alter table public.profiles
  add column if not exists student_id text,
  add column if not exists program text,
  add column if not exists settings jsonb not null default '{}'::jsonb;
do $$ begin
  if not exists(select 1 from pg_constraint where conname='profiles_role_check' and conrelid='public.profiles'::regclass) then
    alter table public.profiles add constraint profiles_role_check check (role in ('student','counselor'));
  end if;
end $$;
create or replace function public.is_counselor()
returns boolean language sql stable security definer set search_path=public as $$
  select exists (select 1 from public.profiles where id=auth.uid() and role='counselor');
$$;
grant execute on function public.is_counselor() to authenticated;

-- Ensure the shared appointment/profile schema expected by both portals exists.
alter table public.appointments
  add column if not exists mode text default 'In-person',
  add column if not exists reason text,
  add column if not exists status text not null default 'Pending Review',
  add column if not exists counselor_note text,
  add column if not exists rescheduled boolean not null default false;
update public.appointments set status='Confirmed' where confirmed and status='Pending Review';

alter table public.profiles enable row level security;
drop policy if exists counselors_read_profiles on public.profiles;
drop policy if exists "counselors read profiles" on public.profiles;
create policy "counselors read profiles" on public.profiles for select to authenticated using(public.is_counselor());
revoke insert,update on public.profiles from authenticated;
grant insert(id,full_name) on public.profiles to authenticated;
grant update(full_name,student_id,program,settings,updated_at) on public.profiles to authenticated;

alter table public.appointments enable row level security;
drop policy if exists "own rows" on public.appointments;
drop policy if exists "students read own appointments" on public.appointments;
drop policy if exists "students insert own appointments" on public.appointments;
drop policy if exists "students delete own appointments" on public.appointments;
drop policy if exists "counselors read appointments" on public.appointments;
drop policy if exists "counselors update appointments" on public.appointments;
create policy "students read own appointments" on public.appointments for select to authenticated using(auth.uid()=user_id);
create policy "students insert own appointments" on public.appointments for insert to authenticated with check(auth.uid()=user_id and status='Pending Review');
create policy "counselors read appointments" on public.appointments for select to authenticated using(public.is_counselor());
create policy "counselors update appointments" on public.appointments for update to authenticated using(public.is_counselor()) with check(public.is_counselor());
grant insert,update,delete on public.appointments to authenticated;

create table if not exists public.student_concerns (
  id bigint generated always as identity primary key,
  student_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  subject text not null,
  message text not null,
  status text not null default 'Open' check (status in ('Open','In Review','Resolved','Closed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.counselor_responses (
  id bigint generated always as identity primary key,
  concern_id bigint not null references public.student_concerns(id) on delete cascade,
  student_id uuid not null references auth.users(id) on delete cascade,
  counselor_id uuid not null default auth.uid() references auth.users(id),
  message text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.counselor_private_notes (
  appointment_id bigint primary key references public.appointments(id) on delete cascade,
  counselor_id uuid default auth.uid() references auth.users(id),
  note text not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.announcements (
  id bigint generated always as identity primary key,
  counselor_id uuid not null default auth.uid() references auth.users(id),
  title text not null,
  body text not null,
  published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.wellbeing_activities (
  id bigint generated always as identity primary key,
  counselor_id uuid not null default auth.uid() references auth.users(id),
  title text not null,
  description text not null default '',
  starts_at timestamptz,
  location text,
  status text not null default 'Published' check (status in ('Draft','Published','Cancelled','Completed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.activity_registrations (
  id bigint generated always as identity primary key,
  activity_id bigint not null references public.wellbeing_activities(id) on delete cascade,
  student_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  status text not null default 'Registered' check (status in ('Registered','Attended','Cancelled')),
  created_at timestamptz not null default now(),
  unique(activity_id, student_id)
);
create table if not exists public.notifications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  related_table text,
  related_id bigint,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create or replace function public.touch_updated_at() returns trigger language plpgsql as $$
begin new.updated_at=now(); return new; end; $$;
drop trigger if exists touch_concern_updated_at on public.student_concerns;
create trigger touch_concern_updated_at before update on public.student_concerns for each row execute function public.touch_updated_at();
drop trigger if exists touch_announcement_updated_at on public.announcements;
create trigger touch_announcement_updated_at before update on public.announcements for each row execute function public.touch_updated_at();
drop trigger if exists touch_activity_updated_at on public.wellbeing_activities;
create trigger touch_activity_updated_at before update on public.wellbeing_activities for each row execute function public.touch_updated_at();

-- Move legacy appointment notes into the counselor-only store, then remove the
-- legacy values and prevent authenticated clients from selecting that column.
insert into public.counselor_private_notes(appointment_id,counselor_id,note)
select a.id, (select p.id from public.profiles p where p.role='counselor' order by p.created_at limit 1), a.counselor_note
from public.appointments a
where a.counselor_note is not null and btrim(a.counselor_note)<>''
on conflict (appointment_id) do nothing;
update public.appointments set counselor_note = null where counselor_note is not null;
revoke select on public.appointments from authenticated;
grant select (id,user_id,counselor,topic,date,time,confirmed,created_at,mode,reason,status,rescheduled) on public.appointments to authenticated;

alter table public.student_concerns enable row level security;
alter table public.counselor_responses enable row level security;
alter table public.counselor_private_notes enable row level security;
alter table public.announcements enable row level security;
alter table public.wellbeing_activities enable row level security;
alter table public.activity_registrations enable row level security;
alter table public.notifications enable row level security;

drop policy if exists concerns_student_all on public.student_concerns;
create policy concerns_student_all on public.student_concerns for select to authenticated using(student_id=auth.uid());
drop policy if exists concerns_student_insert on public.student_concerns;
create policy concerns_student_insert on public.student_concerns for insert to authenticated with check(student_id=auth.uid());
drop policy if exists concerns_counselor_read on public.student_concerns;
create policy concerns_counselor_read on public.student_concerns for select to authenticated using(public.is_counselor());
drop policy if exists concerns_counselor_update on public.student_concerns;
create policy concerns_counselor_update on public.student_concerns for update to authenticated using(public.is_counselor()) with check(public.is_counselor());
drop policy if exists responses_student_read on public.counselor_responses;
create policy responses_student_read on public.counselor_responses for select to authenticated using(student_id=auth.uid());
drop policy if exists responses_counselor_all on public.counselor_responses;
create policy responses_counselor_all on public.counselor_responses for all to authenticated
  using(public.is_counselor()) with check(public.is_counselor() and counselor_id=auth.uid() and exists(select 1 from public.student_concerns c where c.id=public.counselor_responses.concern_id and c.student_id=public.counselor_responses.student_id));
drop policy if exists private_notes_counselor_all on public.counselor_private_notes;
create policy private_notes_counselor_all on public.counselor_private_notes for all to authenticated using(public.is_counselor()) with check(public.is_counselor() and (counselor_id is null or counselor_id=auth.uid()));
drop policy if exists announcements_published_read on public.announcements;
create policy announcements_published_read on public.announcements for select to authenticated using(published or public.is_counselor());
drop policy if exists announcements_counselor_write on public.announcements;
create policy announcements_counselor_write on public.announcements for all to authenticated using(public.is_counselor()) with check(public.is_counselor() and counselor_id=auth.uid());
drop policy if exists activities_read on public.wellbeing_activities;
create policy activities_read on public.wellbeing_activities for select to authenticated using(status='Published' or public.is_counselor());
drop policy if exists activities_counselor_write on public.wellbeing_activities;
create policy activities_counselor_write on public.wellbeing_activities for all to authenticated using(public.is_counselor()) with check(public.is_counselor() and counselor_id=auth.uid());
drop policy if exists registrations_student_read on public.activity_registrations;
create policy registrations_student_read on public.activity_registrations for select to authenticated using(student_id=auth.uid());
drop policy if exists registrations_student_write on public.activity_registrations;
create policy registrations_student_write on public.activity_registrations for insert to authenticated
  with check(student_id=auth.uid() and status='Registered' and exists(select 1 from public.wellbeing_activities a where a.id=public.activity_registrations.activity_id and a.status='Published'));
drop policy if exists registrations_student_cancel on public.activity_registrations;
create policy registrations_student_cancel on public.activity_registrations for update to authenticated using(student_id=auth.uid()) with check(student_id=auth.uid() and status='Cancelled');
drop policy if exists registrations_counselor_read on public.activity_registrations;
drop policy if exists registrations_counselor_update on public.activity_registrations;
create policy registrations_counselor_update on public.activity_registrations for update to authenticated using(public.is_counselor()) with check(public.is_counselor());
create policy registrations_counselor_read on public.activity_registrations for select to authenticated using(public.is_counselor());
drop policy if exists students_cancel_appointment on public.appointments;
create policy students_cancel_appointment on public.appointments for update to authenticated
  using(auth.uid()=user_id) with check(auth.uid()=user_id and status='Cancelled');
drop policy if exists notifications_own on public.notifications;
create policy notifications_own on public.notifications for select to authenticated using(user_id=auth.uid());
drop policy if exists notifications_mark_read on public.notifications;
create policy notifications_mark_read on public.notifications for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());

revoke insert,update on public.student_concerns from authenticated;
grant select,insert(subject,message) on public.student_concerns to authenticated;
grant update on public.student_concerns to authenticated;
grant select,insert on public.counselor_responses to authenticated;
grant select,insert,update,delete on public.counselor_private_notes, public.announcements, public.wellbeing_activities to authenticated;
grant select,insert,update on public.activity_registrations to authenticated;
revoke update on public.notifications from authenticated;
grant select,update(read_at) on public.notifications to authenticated;

create or replace function public.guard_concern_owner() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.student_id is distinct from old.student_id or new.id is distinct from old.id or new.subject is distinct from old.subject or new.message is distinct from old.message or new.created_at is distinct from old.created_at then
  raise exception 'Concern ownership and submitted content are immutable';
 end if; return new;
end; $$;
drop trigger if exists guard_concern_owner on public.student_concerns;
create trigger guard_concern_owner before update on public.student_concerns for each row execute function public.guard_concern_owner();

create or replace function public.guard_student_appointment_update() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not public.is_counselor() and (new.status <> 'Cancelled' or new.confirmed is distinct from false or new.user_id <> old.user_id or new.id <> old.id or new.created_at is distinct from old.created_at or new.date is distinct from old.date or new.time is distinct from old.time or new.counselor is distinct from old.counselor or new.topic is distinct from old.topic or new.reason is distinct from old.reason or new.mode is distinct from old.mode or new.rescheduled is distinct from old.rescheduled or new.counselor_note is distinct from old.counselor_note) then
   raise exception 'Students may only cancel their appointment';
 end if;
 return new;
end; $$;
drop trigger if exists guard_student_appointment_update on public.appointments;
create trigger guard_student_appointment_update before update on public.appointments for each row execute function public.guard_student_appointment_update();

-- Shared notifications are generated in the database so both browser clients see them.
create or replace function public.notify_counselors() returns trigger language plpgsql security definer set search_path=public as $$
begin
  insert into public.notifications(user_id,kind,title,body,related_table,related_id)
  select id, 'student_request', case when tg_table_name='appointments' then 'New counseling request' else 'New student concern' end,
    case when tg_table_name='appointments' then 'A student submitted an appointment request.' else 'A student submitted a concern.' end,
    tg_table_name, new.id from public.profiles where role='counselor';
  return new;
end; $$;
drop trigger if exists appointments_notify_counselors on public.appointments;
create trigger appointments_notify_counselors after insert on public.appointments for each row execute function public.notify_counselors();
drop trigger if exists concerns_notify_counselors on public.student_concerns;
create trigger concerns_notify_counselors after insert on public.student_concerns for each row execute function public.notify_counselors();

create or replace function public.notify_appointment_student() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if (new.status, new.date, new.time) is distinct from (old.status, old.date, old.time) then
  insert into public.notifications(user_id,kind,title,body,related_table,related_id)
  values(new.user_id, case when new.date is distinct from old.date or new.time is distinct from old.time then 'appointment_rescheduled' else 'appointment_status' end,
   case when new.date is distinct from old.date or new.time is distinct from old.time then 'Appointment rescheduled' else 'Appointment updated' end,
   'Your counseling appointment has been updated.', 'appointments', new.id);
 end if; return new;
end; $$;
drop trigger if exists appointment_notify_student on public.appointments;
create trigger appointment_notify_student after update on public.appointments for each row execute function public.notify_appointment_student();
create or replace function public.notify_counselor_appointment_change() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status='Cancelled' and old.status is distinct from new.status then
  insert into public.notifications(user_id,kind,title,body,related_table,related_id)
  select id,'appointment_cancelled','Student cancelled an appointment','A student cancelled a counseling appointment.','appointments',new.id
  from public.profiles where role='counselor';
 end if; return new;
end; $$;
drop trigger if exists appointment_notify_counselors on public.appointments;
create trigger appointment_notify_counselors after update of status on public.appointments for each row execute function public.notify_counselor_appointment_change();

create or replace function public.notify_new_announcement() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.published and (tg_op='INSERT' or new.published is distinct from old.published or new.title is distinct from old.title or new.body is distinct from old.body) then insert into public.notifications(user_id,kind,title,body,related_table,related_id)
 select id,'announcement',new.title,'A new guidance announcement is available.','announcements',new.id from public.profiles where role='student'; end if; return new;
end; $$;
drop trigger if exists announcement_notify_students on public.announcements;
create trigger announcement_notify_students after insert or update of published,title,body on public.announcements for each row execute function public.notify_new_announcement();

create or replace function public.notify_new_activity() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if new.status in ('Published','Cancelled') and (tg_op='INSERT' or new.status is distinct from old.status or new.title is distinct from old.title or new.starts_at is distinct from old.starts_at) then insert into public.notifications(user_id,kind,title,body,related_table,related_id)
 select id,case when new.status='Cancelled' then 'activity_cancelled' else 'wellbeing_activity' end,new.title,case when new.status='Cancelled' then 'A well-being activity was cancelled.' else 'A new or updated well-being activity is available.' end,'wellbeing_activities',new.id from public.profiles where role='student'; end if; return new;
end; $$;
drop trigger if exists activity_notify_students on public.wellbeing_activities;
create trigger activity_notify_students after insert or update of status,title,starts_at on public.wellbeing_activities for each row execute function public.notify_new_activity();
create or replace function public.notify_new_response() returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into public.notifications(user_id,kind,title,body,related_table,related_id)
 values(new.student_id,'counselor_response','New counselor response','Your counselor sent a response to your concern.','counselor_responses',new.id);
 return new;
end; $$;
drop trigger if exists response_notify_student on public.counselor_responses;
create trigger response_notify_student after insert on public.counselor_responses for each row execute function public.notify_new_response();
create or replace function public.notify_activity_registration() returns trigger language plpgsql security definer set search_path=public as $$
begin
 insert into public.notifications(user_id,kind,title,body,related_table,related_id)
 select id,'activity_registration','New activity registration','A student registered for a well-being activity.','activity_registrations',new.id
 from public.profiles where role='counselor';
 return new;
end; $$;
drop trigger if exists registration_notify_counselors on public.activity_registrations;
create trigger registration_notify_counselors after insert on public.activity_registrations for each row execute function public.notify_activity_registration();
create or replace function public.guard_student_registration_update() returns trigger language plpgsql security definer set search_path=public as $$
begin
 if not public.is_counselor() and (new.status<>'Cancelled' or new.id<>old.id or new.activity_id<>old.activity_id or new.student_id<>old.student_id or new.created_at is distinct from old.created_at) then
  raise exception 'Students may only cancel their activity registration';
 end if; return new;
end; $$;
drop trigger if exists guard_student_registration_update on public.activity_registrations;
create trigger guard_student_registration_update before update on public.activity_registrations for each row execute function public.guard_student_registration_update();

-- Audit records capture the actor and affected row without copying private message or note contents.
drop policy if exists counselors_read_activity_log on public.activity_log;
create policy counselors_read_activity_log on public.activity_log for select to authenticated using(public.is_counselor());
create or replace function public.log_shared_portal_action() returns trigger language plpgsql security definer set search_path=public as $$
declare action_name text; details_json jsonb;
begin
 action_name := tg_table_name || '_' || lower(tg_op);
 details_json := jsonb_build_object('table',tg_table_name,'record_id',new.id);
 if tg_op='UPDATE' and tg_table_name in ('appointments','student_concerns','wellbeing_activities','activity_registrations') then
  details_json := details_json || jsonb_build_object('old_status',old.status,'new_status',new.status);
 end if;
 insert into public.activity_log(user_id,action,details,page)
 values(auth.uid(),action_name,details_json,'shared_portal');
 return new;
end; $$;
drop trigger if exists audit_appointment_shared on public.appointments;
create trigger audit_appointment_shared after insert or update on public.appointments for each row execute function public.log_shared_portal_action();
drop trigger if exists audit_concern_shared on public.student_concerns;
create trigger audit_concern_shared after insert or update on public.student_concerns for each row execute function public.log_shared_portal_action();
drop trigger if exists audit_response_shared on public.counselor_responses;
create trigger audit_response_shared after insert on public.counselor_responses for each row execute function public.log_shared_portal_action();
drop trigger if exists audit_announcement_shared on public.announcements;
create trigger audit_announcement_shared after insert or update on public.announcements for each row execute function public.log_shared_portal_action();
drop trigger if exists audit_activity_shared on public.wellbeing_activities;
create trigger audit_activity_shared after insert or update on public.wellbeing_activities for each row execute function public.log_shared_portal_action();
drop trigger if exists audit_registration_shared on public.activity_registrations;
create trigger audit_registration_shared after insert or update on public.activity_registrations for each row execute function public.log_shared_portal_action();

-- Enable Supabase Realtime idempotently for shared tables.
do $$ declare t text; begin
 foreach t in array array['appointments','student_concerns','counselor_responses','announcements','wellbeing_activities','activity_registrations','notifications'] loop
  if not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename=t) then
   execute format('alter publication supabase_realtime add table public.%I',t);
  end if;
 end loop;
exception when undefined_object then null; end $$;




