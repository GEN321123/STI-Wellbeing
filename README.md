# STI Cares – Guidance and Counseling Companion

A student wellness website: daily mood check-in, counseling session booking, a to-do list,
and a well-being dashboard. Built with plain HTML/CSS/JavaScript and [Supabase](https://supabase.com)
(login + database).

## What's inside

| File / folder | What it does |
|---|---|
| `index.html`, `faqs.html`, `getsupport.html`, `learnmore.html` | Public pages |
| `user_dashboard.html`, `MyWellBeing.html` | Student pages (login required) |
| `script.js` | All the site's behavior (login, mood, booking, tasks, profile, activity log) |
| `login-modal.js` | The login / sign-up popup shared by the public pages |
| `supabase-config.js` | Supabase project URL + publishable key |
| `styles.css`, `pagestyle.css`, `login.css` | Public page styles |
| `userdashboard.css`, `MyWellBeing.css`, `dashboard-extras.css` | Student page styles |
| `database/` | SQL to run in Supabase, in order (01 → 04) |

## Set up (first time)

1. Create a project at supabase.com.
2. In **SQL Editor**, run the files in `database/` **in order**: `01-tables.sql`, `02-mood-date.sql`,
   `03-activity-log.sql`, `04-profiles.sql`, `05-school-email-only.sql`.
3. Put your **Project URL** and **publishable key** in `supabase-config.js`
   (Supabase → Connect → API keys).
4. Create a test student: **Authentication → Users → Add user** (tick *Auto Confirm User*),
   or use **Sign up** on the website.
5. Open the folder in VS Code, right-click `index.html` → **Open with Live Server**.

## Seeing what students do

In Supabase → **Table Editor**: `mood_history`, `appointments`, `tasks`, `profiles`, and
`activity_log` (logins, page views, bookings, task changes, profile edits).

## Security notes

- The **publishable key** is meant to be public; the Row Level Security policies in `database/`
  are what protect each student's data. Keep RLS **on** for every table.
- **Never** put the `sb_secret_...` / service_role key or the database password in this repo.
- This site stores mood and counseling data. Keep the repository **private** and use only
  test accounts while it is a demo.

## School email only

Sign-up accepts only `@ortigas-cainta.sti.edu.ph` emails (change the domain in `supabase-config.js`
and in `database/05-school-email-only.sql`). Students get a 6-digit code by email to verify it.

## Login security

Every login needs the password **and** a 6-digit code emailed to the student's school email.
Note: this check is enforced by the website. Supabase itself has no built-in password + email-code rule,
so someone with technical skills who knows a password could talk to Supabase directly.

## Still to do

- Password reset
- My Appointments, My Journal, Resource Library pages (shown as "Soon")
- Counselor view of student appointments
