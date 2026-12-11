# Shuda HR - runbook

## Where things live
- App: Next.js on Vercel (auto-deploys from the GitHub repo `quartzxmoon/shuda-hr`).
- Data and logins: Supabase project `macleokpzizzrreremtp`.
- Scheduled jobs (inside Supabase, pg_cron): daily maintenance (point expiry, probation, note deadlines, make-up sync and auto-fill, reminders) and email send every minute.

## Applying database changes
All SQL files are in `supabase/migrations`, numbered. For the current live database use the single file `supabase/scripts/apply_all_pending.sql`: paste it into Supabase > SQL Editor and run it once. It runs as one transaction, so a failure applies nothing. Do not run it twice.

## Running the automated database tests
They run on a throwaway local Postgres 16 and never touch live data.

1. Start a scratch cluster once: `initdb -D /tmp/pgtest/data` then `pg_ctl -D /tmp/pgtest/data -o "-p 5544 -k /tmp/pgtest" start`.
2. `PGHOST=/tmp/pgtest PGPORT=5544 PGUSER=postgres supabase/tests/run.sh`
3. Expect `ALL OK` and 167 PASS lines. Any `FAIL:` stops the run.

Run this before applying any new migration to live.

## Routine checks
- Settings > Email notifications: failed count should be 0.
- Supabase > Database > Cron: both jobs show recent successful runs.
- Audit log page: review weekly.
- Supabase > Advisors: no new security warnings.

## If something breaks
- A page shows "Something went wrong": the reference shown matches the Vercel runtime logs. A failed page load changes nothing.
- Roll back a bad app deploy: Vercel > Deployments > previous deployment > Promote to Production.
- Database mistakes: the audit log records who changed what. The Supabase free tier has NO automatic backups (see the launch checklist).

## Access hygiene
- Use a strong unique password for the owner login and turn on MFA in Supabase Auth settings when your plan allows it.
- Remove people's access the day they leave: set the employee inactive.
- Revoke any CLI or deploy sessions used during setup (Vercel > Account Settings > Tokens and Sessions).
