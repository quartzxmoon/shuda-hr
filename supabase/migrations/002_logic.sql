-- Shuda HR platform: business logic (002)

-- ---------- identity helpers ----------
create function private.is_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.app_users where user_id = auth.uid() and role = 'admin') $$;

create function private.my_employee_id() returns uuid language sql stable security definer set search_path = '' as
$$ select id from public.employees where user_id = auth.uid() $$;

-- ---------- notifications ----------
create function private.notify_admin(p_kind text, p_title text, p_body text, p_link text) returns void
language sql security definer set search_path = '' as
$$ insert into public.notifications(audience, kind, title, body, link) values ('admin', p_kind, p_title, p_body, p_link) $$;

create function private.notify_employee(p_emp uuid, p_kind text, p_title text, p_body text, p_link text) returns void
language sql security definer set search_path = '' as
$$ insert into public.notifications(audience, employee_id, kind, title, body, link) values ('employee', p_emp, p_kind, p_title, p_body, p_link) $$;

create function private.emp_label(p_emp uuid) returns text language sql stable security definer set search_path = '' as
$$ select e.first_name || ' ' || e.last_name || ' (' || e.emp_no || ')' from public.employees e where e.id = p_emp $$;

-- ---------- calendar + points math ----------
create function private.add_working_days(d date, n int) returns date language plpgsql stable set search_path = '' as $$
declare cur date := d; cnt int := 0;
begin
  while cnt < n loop
    cur := cur + 1;
    if extract(isodow from cur) < 6 and not exists (select 1 from public.holidays h where h.day = cur) then cnt := cnt + 1; end if;
  end loop;
  return cur;
end $$;

create function private.active_points(p_emp uuid, p_asof date) returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(points), 0) from public.attendance_incidents
  where employee_id = p_emp and status = 'assessed' and coalesce(points, 0) > 0
    and incident_date <= p_asof and points_expire_on > p_asof
$$;

create function private.standing(p numeric) returns text language sql stable set search_path = '' as $$
  select case when p >= ps.red_min then 'red' when p >= ps.yellow_min then 'yellow' else 'green' end
  from public.policy_settings ps where ps.id = 1
$$;

create view public.employee_standing with (security_invoker = true) as
select e.id as employee_id, e.emp_no, e.first_name, e.last_name, e.status,
  private.active_points(e.id, private.today()) as points,
  private.standing(private.active_points(e.id, private.today())) as standing,
  (select min(i.points_expire_on) from public.attendance_incidents i
     where i.employee_id = e.id and i.status = 'assessed' and i.points > 0 and i.points_expire_on > private.today()) as next_expiry,
  p.id as probation_id, p.start_date as probation_start, p.end_date as probation_end
from public.employees e
left join public.probations p on p.employee_id = e.id and p.status = 'active';

create function public.weekly_standing(p_employee uuid, p_weeks int default 8)
returns table(week_start date, week_end date, points numeric, standing text)
language sql stable set search_path = '' as $$
  with w as (select (date_trunc('week', private.today()::timestamp)::date - (g * 7)) as ws from generate_series(0, greatest(p_weeks, 1) - 1) g)
  select ws, least(ws + 6, private.today()),
         private.active_points(p_employee, least(ws + 6, private.today())),
         private.standing(private.active_points(p_employee, least(ws + 6, private.today())))
  from w order by ws
$$;

create function public.leave_balances(p_employee uuid) returns table(leave_type text, balance numeric)
language sql stable set search_path = '' as $$
  select t.lt, coalesce((select sum(l.hours) from public.leave_entries l where l.employee_id = p_employee and l.leave_type = t.lt), 0)
  from (values ('pto'), ('vacation'), ('sick'), ('other_excused')) t(lt)
$$;

-- ---------- employees ----------
create function private.employee_before() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and new.user_id is null and new.invite_code is null then
    new.invite_code := private.gen_code(10);
    new.invite_expires_at := now() + interval '14 days';
  end if;
  if new.email is not null then new.email := lower(trim(new.email)); end if;
  new.updated_at := now();
  return new;
end $$;
create trigger employees_before before insert or update on public.employees for each row execute function private.employee_before();

-- ---------- attendance incidents ----------
create function private.incident_before() returns trigger language plpgsql set search_path = '' as $$
declare c public.action_codes; ps public.policy_settings; pr public.probations; day_hrs numeric;
begin
  select * into ps from public.policy_settings where id = 1;
  if tg_op = 'INSERT' then
    select * into c from public.action_codes where code = new.code;
    if not found then raise exception 'Unknown action code %', new.code; end if;
    if c.kind not in ('attendance', 'leave') then raise exception 'Code % is not an attendance or leave code', new.code; end if;
    select coalesce(e.scheduled_day_hours, ps.standard_day_hours) into day_hrs from public.employees e where e.id = new.employee_id;
    if new.status is null then
      new.status := case when new.code = 'ABS-PND' then 'pending_note' when c.kind = 'leave' then 'excused' else 'assessed' end;
    end if;
    if new.points is null then new.points := case when new.status = 'assessed' then c.default_points else 0 end; end if;
    if new.status = 'pending_note' then
      new.points := 0;
      new.note_due_date := coalesce(new.note_due_date, private.add_working_days(new.incident_date, ps.note_deadline_working_days));
    end if;
    if new.hours is null then
      new.hours := case when new.code in ('ABS-UNX', 'NCNS-01', 'ABS-PND') then day_hrs else 0 end;
    end if;
    new.created_by := coalesce(new.created_by, auth.uid());
  end if;
  if new.status in ('excused', 'voided') and tg_op = 'UPDATE' and new.status is distinct from old.status and new.status = 'excused' then
    new.points := 0; new.points_expire_on := null; new.during_probation := false; new.probation_id := null;
  end if;
  if new.status = 'assessed' and coalesce(new.points, 0) > 0 then
    if new.points_expire_on is null then
      new.points_expire_on := (new.incident_date + make_interval(months => ps.points_expire_months))::date;
    end if;
    if not new.during_probation then
      select * into pr from public.probations
        where employee_id = new.employee_id and status = 'active' and new.incident_date between start_date and end_date limit 1;
      if found then new.during_probation := true; new.probation_id := pr.id; end if;
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger incident_before before insert or update on public.attendance_incidents for each row execute function private.incident_before();

create function private.incident_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare ps public.policy_settings; pts numeric; new_prob uuid;
begin
  select * into ps from public.policy_settings where id = 1;
  if new.status = 'assessed' and coalesce(new.points, 0) > 0
     and (tg_op = 'INSERT' or old.status is distinct from 'assessed' or old.points is distinct from new.points) then
    if new.during_probation then
      perform private.notify_admin('probation_infraction', 'Probation infraction logged',
        private.emp_label(new.employee_id) || ' - ' || new.code || ' on ' || new.incident_date || '. Review for next steps.',
        '/admin/employees/' || new.employee_id);
    else
      pts := private.active_points(new.employee_id, private.today());
      if pts >= ps.probation_trigger_points and not exists (select 1 from public.probations where employee_id = new.employee_id and status = 'active') then
        insert into public.probations(employee_id, start_date, end_date, trigger_points, trigger_incident_id, notes)
        values (new.employee_id, private.today(), (private.today() + make_interval(months => ps.probation_months))::date, pts, new.id,
                'Auto-started: active attendance points reached ' || pts) returning id into new_prob;
        perform private.notify_admin('probation_started', 'Probation started',
          private.emp_label(new.employee_id) || ' reached ' || pts || ' points. ' || ps.probation_months || '-month probation began today.',
          '/admin/employees/' || new.employee_id);
        perform private.notify_employee(new.employee_id, 'probation', 'You are now on attendance probation',
          'Your active attendance points reached ' || pts || '. A ' || ps.probation_months || '-month probation period has started.', '/me');
      end if;
    end if;
  end if;
  if tg_op = 'INSERT' and new.status = 'pending_note' then
    perform private.notify_employee(new.employee_id, 'attendance', 'Excuse note needed',
      'An absence on ' || new.incident_date || ' needs an excuse note by ' || new.note_due_date || ' or it will be marked unexcused (1 point).', '/me/attendance');
  end if;
  return null;
end $$;
create trigger incident_after after insert or update on public.attendance_incidents for each row execute function private.incident_after();

-- convert pending absences whose note deadline passed into unexcused absences
create function private.convert_expired_pending(p_asof date default null) returns int
language plpgsql security definer set search_path = '' as $$
declare r public.attendance_incidents; c public.action_codes; n int := 0; asof date := coalesce(p_asof, private.today());
begin
  select * into c from public.action_codes where code = 'ABS-UNX';
  for r in select * from public.attendance_incidents where status = 'pending_note' and note_due_date < asof loop
    update public.attendance_incidents
       set code = 'ABS-UNX', status = 'assessed', points = c.default_points, converted_at = now(),
           notes = coalesce(notes || E'\n', '') || 'Auto-converted: excuse note not received by ' || r.note_due_date || '.'
     where id = r.id;
    perform private.notify_employee(r.employee_id, 'attendance', 'Absence marked unexcused',
      'No excuse note was received by ' || r.note_due_date || ' for ' || r.incident_date || '. The day is charged as unexcused (' || c.default_points || ' point). You may file an appeal.', '/me/attendance');
    n := n + 1;
  end loop;
  return n;
end $$;

create function private.close_finished_probations() returns int language plpgsql security definer set search_path = '' as $$
declare r public.probations; n int := 0; inf int;
begin
  for r in select * from public.probations where status = 'active' and end_date < private.today() loop
    update public.probations set status = 'completed', closed_at = now() where id = r.id;
    select count(*) into inf from public.attendance_incidents where probation_id = r.id and status = 'assessed';
    perform private.notify_admin('probation_complete', 'Probation period ended',
      private.emp_label(r.employee_id) || ': probation ended ' || r.end_date || ' with ' || inf || ' logged infraction(s).', '/admin/employees/' || r.employee_id);
    perform private.notify_employee(r.employee_id, 'probation', 'Probation period ended', 'Your attendance probation period has ended.', '/me');
    n := n + 1;
  end loop;
  return n;
end $$;

create function private.run_maintenance() returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; b int;
begin a := private.convert_expired_pending(); b := private.close_finished_probations();
  return jsonb_build_object('converted_absences', a, 'closed_probations', b);
end $$;

create function public.run_attendance_maintenance() returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  return private.run_maintenance();
end $$;

-- ---------- absence notes ----------
create function private.note_before() returns trigger language plpgsql security definer set search_path = '' as $$
declare i public.attendance_incidents;
begin
  select * into i from public.attendance_incidents where id = new.incident_id;
  if not found then raise exception 'unknown incident'; end if;
  if not private.is_admin() and i.employee_id is distinct from private.my_employee_id() then
    raise exception 'not authorized for this incident';
  end if;
  new.employee_id := i.employee_id;
  new.late := (i.status = 'assessed' and i.converted_at is not null) or (i.note_due_date is not null and private.today() > i.note_due_date);
  return new;
end $$;
create trigger note_before before insert on public.absence_notes for each row execute function private.note_before();

create function private.note_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare i public.attendance_incidents;
begin
  select * into i from public.attendance_incidents where id = new.incident_id;
  if i.status = 'pending_note' then
    if new.late then perform private.convert_expired_pending();
    else update public.attendance_incidents set status = 'note_submitted' where id = i.id; end if;
  end if;
  perform private.notify_admin('absence_note', case when new.late then 'LATE absence note received' else 'Absence note received' end,
    private.emp_label(new.employee_id) || ' submitted a note for ' || i.incident_date || '.', '/admin/inbox');
  return null;
end $$;
create trigger note_after after insert on public.absence_notes for each row execute function private.note_after();

create function public.review_absence_note(p_note_id uuid, p_accept boolean, p_comment text) returns void
language plpgsql security definer set search_path = '' as $$
declare n public.absence_notes; i public.attendance_incidents; c public.action_codes;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into n from public.absence_notes where id = p_note_id for update;
  if not found then raise exception 'note not found'; end if;
  select * into i from public.attendance_incidents where id = n.incident_id for update;
  update public.absence_notes set review_status = case when p_accept then 'accepted' else 'rejected' end,
         reviewed_by = auth.uid(), reviewed_at = now(), review_comment = p_comment where id = n.id;
  if p_accept then
    update public.attendance_incidents
       set status = 'excused', code = case when code in ('ABS-PND', 'ABS-UNX') then 'EXC-01' else code end,
           notes = coalesce(notes || E'\n', '') || 'Excused after note review' || coalesce(': ' || p_comment, '.')
     where id = i.id and status <> 'voided';
    perform private.notify_employee(n.employee_id, 'attendance', 'Absence excused', 'Your note for ' || i.incident_date || ' was accepted.', '/me/attendance');
  else
    if i.status in ('note_submitted', 'pending_note') then
      select * into c from public.action_codes where code = 'ABS-UNX';
      update public.attendance_incidents set code = 'ABS-UNX', status = 'assessed', points = c.default_points, converted_at = now(),
             notes = coalesce(notes || E'\n', '') || 'Note rejected' || coalesce(': ' || p_comment, '.') where id = i.id;
    end if;
    perform private.notify_employee(n.employee_id, 'attendance', 'Absence note not accepted',
      'Your note for ' || i.incident_date || ' was not accepted' || coalesce(': ' || p_comment, '.') || ' You may file an appeal.', '/me/attendance');
  end if;
end $$;

-- ---------- employee self-service ----------
create function public.report_absence(p_date date, p_reason text) returns uuid language plpgsql security definer set search_path = '' as $$
declare emp uuid := private.my_employee_id(); v_id uuid;
begin
  if emp is null then raise exception 'not an employee account'; end if;
  if p_date > private.today() then raise exception 'The date cannot be in the future'; end if;
  if p_date < private.today() - 30 then raise exception 'That date is too old to report here. Contact management.'; end if;
  if exists (select 1 from public.attendance_incidents where employee_id = emp and incident_date = p_date
             and code in ('ABS-PND', 'ABS-UNX', 'NCNS-01') and status <> 'voided') then
    raise exception 'An absence is already recorded for that date';
  end if;
  insert into public.attendance_incidents(employee_id, incident_date, code, notes, source)
  values (emp, p_date, 'ABS-PND', nullif(trim(p_reason), ''), 'employee') returning id into v_id;
  perform private.notify_admin('absence_reported', 'Absence reported', private.emp_label(emp) || ' reported an absence on ' || p_date || '.', '/admin/attendance');
  perform private.convert_expired_pending();
  return v_id;
end $$;

create function public.clock_in() returns uuid language plpgsql security definer set search_path = '' as $$
declare emp uuid := private.my_employee_id(); v_id uuid;
begin
  if emp is null then raise exception 'not an employee account'; end if;
  insert into public.time_entries(employee_id, clock_in) values (emp, now()) returning id into v_id;
  return v_id;
exception when unique_violation then raise exception 'You are already clocked in';
end $$;

create function public.clock_out() returns void language plpgsql security definer set search_path = '' as $$
declare emp uuid := private.my_employee_id(); n int;
begin
  if emp is null then raise exception 'not an employee account'; end if;
  update public.time_entries set clock_out = greatest(now(), clock_in + interval '1 second') where employee_id = emp and clock_out is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'You are not clocked in'; end if;
end $$;

create function public.acknowledge_discipline(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.discipline_actions set acknowledged_at = now()
   where id = p_id and employee_id = private.my_employee_id() and acknowledged_at is null and visible_to_employee;
  if not found then raise exception 'not found'; end if;
end $$;

-- ---------- requests ----------
create function private.notify_on_request() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'time_off_requests' then
    perform private.notify_admin('time_off', 'Time-off request', private.emp_label(new.employee_id) || ' requested ' || new.hours || 'h ' || new.leave_type || ' (' || new.start_date || ' to ' || new.end_date || ').', '/admin/inbox');
  elsif tg_table_name = 'form_requests' then
    perform private.notify_admin('form_request', 'Form request', private.emp_label(new.employee_id) || ' requested: ' || replace(new.form_type, '_', ' ') || '.', '/admin/inbox');
  elsif tg_table_name = 'appeals' then
    perform private.notify_admin('appeal', 'Appeal filed', private.emp_label(new.employee_id) || ' filed appeal ' || new.ref_no || ' (' || new.filed_via || ').', '/admin/inbox');
  end if;
  return null;
end $$;
create trigger notify_tor after insert on public.time_off_requests for each row execute function private.notify_on_request();
create trigger notify_req after insert on public.form_requests for each row execute function private.notify_on_request();
create trigger notify_apl after insert on public.appeals for each row execute function private.notify_on_request();

create function public.decide_time_off(p_id uuid, p_approve boolean, p_note text) returns text
language plpgsql security definer set search_path = '' as $$
declare r public.time_off_requests; d date; n int := 0; per numeric; bal numeric; v_code text; msg text := 'ok';
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into r from public.time_off_requests where id = p_id for update;
  if not found or r.status <> 'pending' then raise exception 'request is not pending'; end if;
  update public.time_off_requests set status = case when p_approve then 'approved' else 'denied' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_id;
  if p_approve then
    select coalesce(sum(hours), 0) into bal from public.leave_entries where employee_id = r.employee_id and leave_type = r.leave_type;
    if bal < r.hours then msg := 'approved with a negative ' || r.leave_type || ' balance (' || (bal - r.hours) || 'h)'; end if;
    insert into public.leave_entries(employee_id, leave_type, entry_date, hours, kind, request_id, note, created_by)
    values (r.employee_id, r.leave_type, r.start_date, -r.hours, 'used', r.id, 'Approved request ' || r.ref_no, auth.uid());
    select ac.code into v_code from public.action_codes ac where ac.kind = 'leave' and ac.leave_type = r.leave_type limit 1;
    for d in select g::date from generate_series(r.start_date::timestamp, r.end_date::timestamp, interval '1 day') g loop
      if extract(isodow from d) < 6 and not exists (select 1 from public.holidays h where h.day = d) then n := n + 1; end if;
    end loop;
    if n > 0 then
      per := round(r.hours / n, 2);
      for d in select g::date from generate_series(r.start_date::timestamp, r.end_date::timestamp, interval '1 day') g loop
        if extract(isodow from d) < 6 and not exists (select 1 from public.holidays h where h.day = d) then
          insert into public.attendance_incidents(employee_id, incident_date, code, hours, source, notes)
          values (r.employee_id, d, v_code, per, 'system', 'Approved request ' || r.ref_no);
        end if;
      end loop;
    end if;
  end if;
  perform private.notify_employee(r.employee_id, 'time_off', case when p_approve then 'Time off approved' else 'Time off denied' end,
    r.ref_no || ' (' || r.start_date || ' to ' || r.end_date || ')' || coalesce(' - ' || p_note, ''), '/me/time-off');
  return msg;
end $$;

create function public.decide_appeal(p_id uuid, p_approve boolean, p_response text) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.appeals;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into a from public.appeals where id = p_id for update;
  if not found or a.status <> 'open' then raise exception 'appeal is not open'; end if;
  update public.appeals set status = case when p_approve then 'approved' else 'denied' end, admin_response = p_response,
         decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_approve and a.target_id is not null then
    if a.target_type = 'attendance_incident' then
      update public.attendance_incidents set status = 'voided', notes = coalesce(notes || E'\n', '') || 'Voided on appeal ' || a.ref_no where id = a.target_id;
    elsif a.target_type = 'discipline_action' then
      update public.discipline_actions set status = 'rescinded' where id = a.target_id;
    end if;
  end if;
  perform private.notify_employee(a.employee_id, 'appeal', 'Appeal ' || case when p_approve then 'approved' else 'denied' end,
    a.ref_no || coalesce(': ' || p_response, ''), '/me/appeals');
end $$;

-- ---------- discipline + probation ----------
create function private.discipline_before() returns trigger language plpgsql set search_path = '' as $$
declare c public.action_codes; pr public.probations;
begin
  select * into c from public.action_codes where code = new.code;
  if not found then raise exception 'Unknown action code %', new.code; end if;
  if c.kind <> 'discipline' then raise exception 'Code % is not a discipline code', new.code; end if;
  new.issued_by := coalesce(new.issued_by, auth.uid());
  select * into pr from public.probations where employee_id = new.employee_id and status = 'active' and new.action_date between start_date and end_date limit 1;
  if found then new.probation_id := coalesce(new.probation_id, pr.id); end if;
  return new;
end $$;
create trigger discipline_before before insert on public.discipline_actions for each row execute function private.discipline_before();

create function private.discipline_after() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.code = 'TRM-01' then
    update public.employees set status = 'terminated', termination_date = new.action_date where id = new.employee_id;
  end if;
  if new.visible_to_employee then
    perform private.notify_employee(new.employee_id, 'discipline', 'New notice: ' || new.code, new.summary, '/me/discipline');
  end if;
  return null;
end $$;
create trigger discipline_after after insert on public.discipline_actions for each row execute function private.discipline_after();

-- ---------- e-signature ----------
create function public.sign_request(p_id uuid, p_typed_name text, p_signature text, p_consent boolean, p_ip text, p_agent text, p_sha256 text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.signature_requests;
begin
  select * into r from public.signature_requests where id = p_id for update;
  if not found or r.status <> 'pending' then raise exception 'signature request is not pending'; end if;
  if r.signer_role = 'admin' then
    if not private.is_admin() then raise exception 'not authorized'; end if;
  elsif r.employee_id is distinct from private.my_employee_id() then raise exception 'not authorized';
  end if;
  if not coalesce(p_consent, false) then raise exception 'You must consent to sign electronically'; end if;
  if length(trim(coalesce(p_typed_name, ''))) < 2 then raise exception 'Type your full legal name'; end if;
  if length(coalesce(p_signature, '')) > 300000 then raise exception 'signature image too large'; end if;
  update public.signature_requests set status = 'signed', signed_at = now(), signer_user_id = auth.uid(), typed_name = trim(p_typed_name),
    signature_data = p_signature, signer_ip = left(p_ip, 80), signer_agent = left(p_agent, 300), doc_sha256 = p_sha256,
    consent_text = 'I agree to sign this document electronically and understand my typed name and drawn mark are my legal signature.'
   where id = p_id;
  if r.signer_role = 'employee' then
    perform private.notify_admin('signature', 'Document signed', private.emp_label(r.employee_id) || ' signed ' || r.ref_no || '.', '/admin/signatures');
  elsif r.employee_id is not null then
    perform private.notify_employee(r.employee_id, 'signature', 'Document signed by management', r.ref_no || ' has been signed.', '/me/documents');
  end if;
end $$;

-- ---------- bootstrap + invites ----------
create function public.claim_super_admin(p_code text) returns boolean language plpgsql security definer set search_path = '' as $$
declare s private.bootstrap_secret;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if exists (select 1 from public.app_users where role = 'admin') then raise exception 'an administrator already exists'; end if;
  select * into s from private.bootstrap_secret where id = 1 and used_at is null;
  if not found or s.code_hash <> encode(extensions.digest(trim(p_code), 'sha256'), 'hex') then raise exception 'invalid setup code'; end if;
  insert into public.app_users(user_id, role) values (auth.uid(), 'admin') on conflict (user_id) do update set role = 'admin';
  update private.bootstrap_secret set used_at = now() where id = 1;
  return true;
end $$;

create function public.claim_employee(p_code text) returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.employees;
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  select * into e from public.employees where invite_code = upper(trim(p_code)) and user_id is null and invite_expires_at > now();
  if not found then raise exception 'That invite code is invalid or expired. Ask management for a new one.'; end if;
  if exists (select 1 from public.app_users where user_id = auth.uid()) then raise exception 'This login is already set up'; end if;
  update public.employees set user_id = auth.uid(), invite_code = null, invite_expires_at = null where id = e.id;
  insert into public.app_users(user_id, role) values (auth.uid(), 'employee');
  perform private.notify_admin('employee_joined', 'Employee activated account', private.emp_label(e.id) || ' created their login.', '/admin/employees/' || e.id);
  return e.id;
end $$;

create function public.regenerate_invite(p_employee uuid) returns text language plpgsql security definer set search_path = '' as $$
declare c text := private.gen_code(10);
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  update public.employees set invite_code = c, invite_expires_at = now() + interval '14 days' where id = p_employee and user_id is null;
  if not found then raise exception 'employee not found or already activated'; end if;
  return c;
end $$;

-- ---------- audit ----------
create function private.audit_trigger() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_log(actor, action, table_name, row_id, old_row, new_row)
  values (auth.uid(), lower(tg_op), tg_table_name,
          coalesce(to_jsonb(new) ->> 'id', to_jsonb(old) ->> 'id', to_jsonb(new) ->> 'user_id', to_jsonb(old) ->> 'user_id', to_jsonb(new) ->> 'code', to_jsonb(old) ->> 'code', to_jsonb(new) ->> 'day', to_jsonb(old) ->> 'day'),
          case when tg_op <> 'INSERT' then to_jsonb(old) - array['signature_data', 'invite_code'] end,
          case when tg_op <> 'DELETE' then to_jsonb(new) - array['signature_data', 'invite_code'] end);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['employees','attendance_incidents','leave_entries','time_off_requests','probations','discipline_actions','documents',
    'form_requests','signature_requests','appeals','policy_settings','action_codes','absence_notes','time_entries','holidays','letter_templates','app_users']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s for each row execute function private.audit_trigger()', t);
  end loop;
end $$;

-- ---------- grants for RPCs ----------
do $$
declare f text;
begin
  foreach f in array array[
    'run_attendance_maintenance()','review_absence_note(uuid,boolean,text)','report_absence(date,text)','clock_in()','clock_out()',
    'acknowledge_discipline(uuid)','decide_time_off(uuid,boolean,text)','decide_appeal(uuid,boolean,text)',
    'sign_request(uuid,text,text,boolean,text,text,text)','claim_super_admin(text)','claim_employee(text)','regenerate_invite(uuid)',
    'weekly_standing(uuid,int)','leave_balances(uuid)']
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- scheduled maintenance (daily 09:10 UTC, about 5 AM Eastern) ----------
create extension if not exists pg_cron;
select cron.schedule('shuda-hr-maintenance', '10 9 * * *', 'select private.run_maintenance()');
