-- Absence note lateness: honor the working-day deadline for admin-logged absences too.
-- A note is late when the absence was already converted to an assessed unexcused absence,
-- or when today is past the due date (explicit note_due_date, else incident date + policy working days).
create or replace function private.note_before()
returns trigger language plpgsql security definer set search_path = '' as $$
declare i public.attendance_incidents; due date; n int;
begin
  select * into i from public.attendance_incidents where id = new.incident_id;
  if not found then raise exception 'unknown incident'; end if;
  if not private.is_admin() and i.employee_id is distinct from private.my_employee_id() then
    raise exception 'not authorized for this incident';
  end if;
  select note_deadline_working_days into n from public.policy_settings where id = 1;
  due := coalesce(i.note_due_date, private.add_working_days(i.incident_date, n));
  new.employee_id := i.employee_id;
  new.late := (i.status = 'assessed' and i.converted_at is not null) or private.today() > due;
  return new;
end $$;
