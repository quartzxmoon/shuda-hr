-- Run ONLY to wipe test data before go-live. Keeps action_codes, letter_templates, policy_settings, holidays.
-- Do not run after real employee data exists: it deletes everything below.
truncate table public.absence_notes, public.appeals, public.attendance_incidents, public.discipline_actions,
  public.documents, public.employee_admin_notes, public.form_requests, public.jobot_messages, public.leave_entries,
  public.notifications, public.probations, public.signature_requests, public.time_entries,
  public.time_off_requests, public.employees, public.app_users, public.audit_log restart identity cascade;
