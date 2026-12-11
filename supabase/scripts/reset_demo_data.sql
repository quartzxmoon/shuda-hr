-- Run ONLY to wipe test data before go-live. Keeps the owner login (app_users with role admin), action_codes, letter_templates,
-- policy_settings, holidays, calendar closures and schedule settings.
-- Do not run after real employee data exists: it deletes every employee record and everything attached to employees.
truncate table public.absence_notes, public.appeals, public.attendance_incidents, public.discipline_actions,
  public.documents, public.employee_admin_notes, public.form_requests, public.jobot_messages, public.leave_entries,
  public.notifications, public.probations, public.signature_requests, public.time_entries,
  public.time_off_requests, public.employees, public.audit_log restart identity cascade;
delete from public.app_users where role <> 'admin';
truncate table private.email_outbox, private.reminder_log;
