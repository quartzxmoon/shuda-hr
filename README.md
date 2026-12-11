# Shuda HR - Workforce Command Center

Employee management for Shuda Enterprises LLC: admin console (owner) and employee portal, with JOBot assistant.

Stack: Next.js 15 (App Router), Supabase (Postgres, Auth, Storage, RLS), optional Anthropic API for JOBot.

## Setup
1. Apply `supabase/migrations/001..012` in order to a Supabase project (an existing live database uses `supabase/scripts/apply_all_pending.sql` instead).
2. Copy `.env.example` to `.env.local` and set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
3. Optional: `ANTHROPIC_API_KEY` (and `ANTHROPIC_MODEL`) to enable the AI version of JOBot. Without it JOBot uses rule-based replies.
4. `npm install && npm run build && npm start`.

## Security notes
- No service-role key is used by the app. All privileged logic is in SECURITY DEFINER SQL functions with their own authorization checks, plus RLS on every table.
- Full SSNs and bank account numbers must not be stored. Documents live in private storage buckets and are served by short-lived signed URLs.
- `supabase/scripts/reset_demo_data.sql` deletes all employee data. Use only before go-live.

## Docs
- `docs/LAUNCH-CHECKLIST.md`: what to do before beta and production, and the risks to verify
- `docs/RUNBOOK.md`: operating the system, applying SQL, running the 167 automated database tests
- `docs/EMAIL-SETUP.md`: Resend email setup
- `docs/HANDBOOK-ADDENDUM-DRAFT.md`: draft policy language for attorney review
