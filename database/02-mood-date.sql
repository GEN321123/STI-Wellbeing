-- Run SECOND (once) in Supabase > SQL Editor > New query
alter table mood_history
  add column if not exists mood_date date not null default current_date;

alter table mood_history
  add constraint mood_history_user_day unique (user_id, mood_date);
