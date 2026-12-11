-- Shuda HR platform: covering indexes for foreign keys flagged by the Supabase performance advisor (012).
-- Run AFTER 011. Safe to run once (all statements are if-not-exists).
create index if not exists absence_notes_employee_idx on public.absence_notes(employee_id);
create index if not exists absence_notes_incident_idx on public.absence_notes(incident_id);
create index if not exists appeals_employee_idx on public.appeals(employee_id);
create index if not exists attendance_incidents_code_idx on public.attendance_incidents(code);
create index if not exists attendance_incidents_probation_idx on public.attendance_incidents(probation_id);
create index if not exists calendar_days_rule_idx on public.calendar_days(rule_id);
create index if not exists discipline_actions_code_idx on public.discipline_actions(code);
create index if not exists discipline_actions_employee_idx on public.discipline_actions(employee_id);
create index if not exists discipline_actions_probation_idx on public.discipline_actions(probation_id);
create index if not exists discipline_actions_incident_idx on public.discipline_actions(related_incident_id);
create index if not exists employee_admin_notes_employee_idx on public.employee_admin_notes(employee_id);
create index if not exists form_requests_employee_idx on public.form_requests(employee_id);
create index if not exists form_requests_document_idx on public.form_requests(fulfilled_document_id);
create index if not exists notifications_employee_idx on public.notifications(employee_id);
create index if not exists shifts_makeup_idx on public.shifts(makeup_id);
create index if not exists signature_requests_document_idx on public.signature_requests(document_id);
create index if not exists signature_requests_employee_idx on public.signature_requests(employee_id);
create index if not exists time_off_requests_employee_idx on public.time_off_requests(employee_id);
