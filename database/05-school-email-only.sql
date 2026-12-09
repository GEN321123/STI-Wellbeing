-- Run FIFTH in Supabase > SQL Editor > New query
-- Only school emails (@ortigas-cainta.sti.edu.ph) can create an account.
-- The website checks this too, but this rule is what really enforces it.

create or replace function public.enforce_school_email()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  allowed_domain constant text := 'ortigas-cainta.sti.edu.ph';
  -- Extra emails allowed for testing (remove them before real use). Example: array['teacher@gmail.com']
  extra_allowed constant text[] := array['sticares0o0@gmail.com'];
begin
  if lower(split_part(coalesce(new.email, ''), '@', 2)) = allowed_domain
     or lower(coalesce(new.email, '')) = any (extra_allowed) then
    return new;
  end if;
  raise exception 'Only school emails (@%) can sign up.', allowed_domain;
end;
$$;

drop trigger if exists enforce_school_email on auth.users;
create trigger enforce_school_email
  before insert on auth.users
  for each row execute function public.enforce_school_email();
