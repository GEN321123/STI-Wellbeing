# STI Cares â€“ Guidance and Counseling Companion (Website 1 + Supabase)

Website 1's pages and design, now with real login and a database (Supabase).
Plain HTML/CSS/JavaScript, no build step.

## How it fits together

| File | What it does |
|---|---|
| `supabase-config.js` | Supabase project URL + publishable key, allowed school-email domain |
| `login-modal.js` | The login / sign-up popup (injected into the public pages) |
| `auth.js` | **Sign-in, sign-up, emailed code, role check, page protection, profile popup, logout.** Loaded on every page |
| `script.js` | Student pages: mood, appointments, to-do list, journal, settings (saved to Supabase) |
| `counselor.js` | Counselor pages: shows student requests from Supabase; approve / reschedule saves back |
| `auth-extras.css`, `login.css` | Styles for the profile popup / loading screen, and for the login popup |
| `integration.js` | Shared Supabase services and Realtime subscriptions |
| `database/` | SQL to run in Supabase, in order: 01 through 07 |

Pages mark who may open them with `<html data-role="student">` or `data-role="counselor"`.
Anyone else is sent back to `index.html` (or to their own dashboard).

## Set up (first time)

1. Create a project at supabase.com (or reuse the one in `supabase-config.js`).
2. **SQL Editor** â†’ run the files in `database/` **in order**: `01-tables.sql`, `02-mood-date.sql`,
   `03-activity-log.sql`, `04-profiles.sql`, `05-school-email-only.sql`, `06-website1-features.sql`, and `07-portal-integration.sql`.
3. Put your **Project URL** and **publishable key** in `supabase-config.js`.
4. Open the folder in VS Code â†’ right-click `index.html` â†’ **Open with Live Server**.

## Accounts

- **Students** sign up on the website with their school email (`@ortigas-cainta.sti.edu.ph`). Every login needs
  the password **and** a 6-digit code emailed to them.
- **Counselors** are created by you, not on the website:
  1. Supabase â†’ **Authentication â†’ Users â†’ Add user** (tick *Auto Confirm User*) with the counselor's email.
     The email must pass `05-school-email-only.sql` (school domain, or add it to `extra_allowed`).
  2. SQL Editor:
     ```sql
     update public.profiles set role = 'counselor', full_name = 'Ms. Elena Reyes, RGC'
     where id = (select id from auth.users where email = 'counselor@ortigas-cainta.sti.edu.ph');
     ```
  Students cannot give themselves this role (the database blocks it).

## What is saved in Supabase

| Feature | Table | Who can see it |
|---|---|---|
| Daily mood | `mood_history` | the student only |
| Appointment requests | `appointments` | the student; **all counselors** (they confirm / reschedule) |
| To-do list | `tasks` | the student only |
| Journal | `journal_entries` | the student only (counselors cannot read it) |
| Name, student ID, program, guardian contact & privacy settings | `profiles` | the student; counselors can read profiles |
| Logins, page views, bookingsâ€¦ | `activity_log` | the user's own rows; counselors can review system activity |

## Shared integration added in migration 07

The migration adds student concerns and counselor responses, announcements, well-being activities and registrations,
persistent notifications, private counselor notes, role policies, notification triggers, and Realtime publication entries.
Existing appointment approval, rescheduling, student cancellation, and counselor notes use the shared database. Student
check-in requests and counselor responses are also routed to Supabase. `window.STIShared` exposes the shared services
for listing and publishing announcements, listing and registering for activities, listing registrations and concerns,
submitting concerns, sending responses, and reading notifications. No CSS or page layout is changed.

## Still stored in the browser only

General free-form message threads, counselor-side student alerts, referral logbook, follow-up tasks, and hand-entered
walk-in/check-in sessions remain local to the browser. Announcement and activity services are ready, but the supplied
pages do not currently include counselor publishing forms or student activity registration controls; those controls
were left as-is to preserve the existing design.
## Security notes

- The **publishable key** is meant to be public; the Row Level Security rules in `database/` protect the data.
  Keep RLS **on** for every table.
- **Never** put the `sb_secret_...` / service_role key or the database password in this repo.
- The "password + emailed code" rule is enforced by the website, not by Supabase itself.
- `05-school-email-only.sql` lists a test address in `extra_allowed` â€” remove it before real use.
- This site stores mood and counseling data: keep the repository **private** and use test accounts while it is a demo.




