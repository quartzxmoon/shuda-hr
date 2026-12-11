# Launch checklist - Shuda HR (beta, then production)

Items marked VERIFY need your own confirmation (plan terms, legal rules). They are not legal advice.

## A. Do these first (blocks everything else)
1. Supabase > SQL Editor: paste and run `supabase/scripts/apply_all_pending.sql` once. Until you do, scheduling, plans, make-ups and email will show errors.
2. Push this version to GitHub (replace the repo files, commit, push). Vercel deploys automatically.
3. Supabase > Authentication > Sign In / Providers > Email: turn "Confirm email" OFF for now (or keep it on if you have configured email delivery for sign-up messages).
4. Supabase > Authentication > URL Configuration: Site URL `https://shuda-hr.vercel.app`; add `https://shuda-hr.vercel.app/**` to Redirect URLs.
5. Open `/setup` and claim the owner account with your setup code. Then sign out and back in to confirm the admin console loads.

## B. Before the first real employee
- Settings: confirm company name, point values, 6-month expiry, 2-point probation trigger, 3-working-day note deadline (these must match your written handbook).
- Settings: add the company holidays you observe. Note deadlines skip them.
- Add one test employee, use their invite code at `/join` with a test login, and walk through: report an absence, upload a note, request time off, open "My plan". Then remove or deactivate the test employee.
- Optional wipe of test data: `supabase/scripts/reset_demo_data.sql` (deletes ALL employee data; use only before go-live).
- Email: follow `docs/EMAIL-SETUP.md` end to end, including the test message.
- Optional: set `ANTHROPIC_API_KEY` in Vercel (Project > Settings > Environment Variables) to switch JOBot to AI. Without it JOBot answers with rule-based replies. JOBot never makes decisions and conversations are visible to management.

## C. Plans and hosting (VERIFY)
- Vercel Hobby is for non-commercial use under Vercel's terms. A business running payroll-adjacent HR data should be on Vercel Pro. VERIFY current terms and pricing at vercel.com/pricing.
- Supabase free tier pauses projects after inactivity and has no point-in-time recovery or scheduled daily backups. For real HR records use a paid plan with backups. VERIFY at supabase.com/pricing.
- Supabase "Leaked password protection" (Auth settings) is flagged by the advisor; it may require a paid plan. Turn it on if available.
- Turn on MFA for the owner login if your plan allows.

## D. Legal and policy review (VERIFY with an employment attorney)
- Overtime, rest-period and scheduling-notice thresholds in Settings are internal rules, not legal limits. Salaried does not mean exempt: confirm FLSA and state classification for each role.
- Make-up hours: auto-assignment changes an employee's schedule. Put the policy in the written handbook, give employees notice before first use, and confirm it is lawful for hourly and non-exempt staff in your state. A draft addendum is in `docs/HANDBOOK-ADDENDUM-DRAFT.md`.
- Attendance points: some states and cities restrict penalizing protected leave, sick time and certain absences. Review before enforcing.
- Signature gate: acknowledging a notice is not agreeing to it. The gate is OFF by default; turn it on only if your policy says employees must acknowledge before continuing.
- Retention: decide how long to keep discipline, attendance and plan records and who may access them.
- Confidential data: the system must not hold full Social Security numbers or bank account numbers. Keep it that way.

## E. After launch
- Review Settings > Email notifications (failed count) and the audit log weekly.
- Revoke the setup-time Vercel CLI session (Vercel > Account Settings) and any GitHub tokens created for setup.
- Re-run `supabase/tests/run.sh` before every database change (see `docs/RUNBOOK.md`).

## F. Known limits
- Open shifts, shift pickup and swaps (Phase 2) are not built yet.
- The first real Resend send is untested until you do step 6 of the email setup.
- Management alert emails contain employee names; turn that off in Settings if you prefer.
- Sign-up on the login page is open, but a new login has no access until it claims an owner or employee invite code.
