# Email notifications (Resend) - setup

Email is OFF until you finish these steps. Nothing breaks without it: notifications still appear in the app.

## What gets emailed
- Employees: schedule changes, reminders, and "you have a new notice" messages.
- Notices about discipline, probation, plans, signatures, appeals, documents and forms are sent WITHOUT details. The email only says a notice is waiting and asks the employee to sign in.
- Management alerts (inbox items, make-up alerts) can be switched off. They contain employee names.
- The employee's email comes from their employee record first, then their login email.

## Steps
1. Create a Resend account at resend.com.
2. Add and verify a sending domain (Resend > Domains). Add the DNS records Resend shows you. Until the domain is verified, Resend only lets you send test mail from `onboarding@resend.dev` to your own address.
3. Create an API key in Resend (API Keys, "Sending access"). Do not paste it into chat, email, Vercel or GitHub.
4. Store the key in the database vault. Supabase > SQL Editor > New query. Replace the text between the first pair of quotes with your key, and run it once:

   `select vault.create_secret('PASTE-YOUR-KEY-HERE', 'resend_api_key');`

   To replace the key later, open Supabase > Database > Vault and edit the entry named `resend_api_key`.
5. In the app: Settings > Email notifications. Set the From address (for example `Shuda HR <hr@yourdomain.com>`), a reply-to if you want one, confirm the app address, and save.
6. Press "Send a test email to me". Check your inbox and spam folder within a minute.
7. Only after the test arrives, tick "Send email notifications" and save.

## Operating notes
- Mail is queued in the database and sent every minute. Failed sends retry up to 5 times with a growing delay. Permanent errors (bad address, unverified domain) are not retried and show under "Recent problems".
- Sent mail is deleted from the queue after 30 days. Failed and skipped rows stay for review.
- Verification required: the first real send could not be tested from the build environment. Run steps 6 and 7 before relying on it.
- Verify with counsel how your state treats electronic delivery of workplace notices before replacing any required written delivery with email.
