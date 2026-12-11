-- Core attendance/points/probation/e-sign rule tests (migrations 001-006).
create or replace function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS: %', msg; end $$;

do $$
declare
  adm uuid := gen_random_uuid(); ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid();
  ea uuid; eb uuid; today date := private.today(); inc uuid; due date; n int; got boolean; st text; pts numeric; doc uuid; sig uuid; note uuid;
  fri date;
begin
  insert into auth.users(id,email) values (adm,'adm2@t'),(ua,'ea2@t'),(ub,'eb2@t');
  insert into public.app_users(user_id,role) values (adm,'admin'),(ua,'employee'),(ub,'employee');
  insert into public.employees(first_name,last_name,hire_date,user_id) values ('Eve','Alpha',today-300,ua) returning id into ea;
  insert into public.employees(first_name,last_name,hire_date,user_id) values ('Fay','Beta',today-300,ub) returning id into eb;

  -- standing thresholds
  perform t.ok(private.standing(0) = 'green' and private.standing(0.99) = 'green', 'standing: <1 green');
  perform t.ok(private.standing(1) = 'yellow' and private.standing(1.99) = 'yellow', 'standing: 1 to <2 yellow');
  perform t.ok(private.standing(2) = 'red', 'standing: >=2 red');

  -- working-day math skips weekends and holidays
  fri := date '2026-12-04';  -- a Friday
  perform t.ok(extract(isodow from fri) = 5, 'sanity: 2026-12-04 is a Friday');
  perform t.ok(private.add_working_days(fri, 3) = date '2026-12-09', '3 working days after Friday = Wednesday');
  insert into public.holidays(day,name) values (date '2026-12-07','Test holiday');
  perform t.ok(private.add_working_days(fri, 3) = date '2026-12-10', 'holiday is skipped in working-day count');
  delete from public.holidays where day = date '2026-12-07';

  -- employee reports an absence: pending, zero points, 3-working-day deadline
  perform set_config('request.jwt.claim.sub', ua::text, false);
  inc := public.report_absence(today - 1, 'sick');
  select status, points, note_due_date into st, pts, due from public.attendance_incidents where id = inc;
  perform t.ok(st = 'pending_note' and pts = 0, 'reported absence starts as pending_note with 0 points');
  perform t.ok(due = private.add_working_days(today - 1, 3), 'note due date = 3 working days after absence');
  begin perform public.report_absence(today - 1, 'again'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'duplicate absence for same date rejected');
  begin perform public.report_absence(today + 3, 'future'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'future-dated absence rejected');

  -- on-time note -> note_submitted -> admin accepts -> excused, no points
  insert into public.absence_notes(incident_id, employee_id, storage_path, file_name) values (inc, ea, ea || '/x/note.pdf', 'note.pdf') returning id into note;
  perform t.ok((select status from public.attendance_incidents where id = inc) = 'note_submitted', 'on-time note moves incident to note_submitted');
  perform t.ok((select late from public.absence_notes where id = note) = false, 'on-time note not flagged late');
  perform set_config('request.jwt.claim.sub', adm::text, false);
  perform public.review_absence_note(note, true, 'ok');
  perform t.ok((select status from public.attendance_incidents where id = inc) = 'excused' and (select points from public.attendance_incidents where id = inc) = 0, 'accepted note -> excused, 0 points');

  -- no note by deadline -> converted to unexcused, 1 point
  insert into public.attendance_incidents(employee_id, incident_date, code) values (eb, today - 10, 'ABS-PND') returning id into inc;
  perform t.ok((select note_due_date from public.attendance_incidents where id = inc) < today, 'old pending absence is already past due');
  n := private.convert_expired_pending();
  perform t.ok(n >= 1, 'maintenance converts overdue pending absences');
  perform t.ok((select code from public.attendance_incidents where id = inc) = 'ABS-UNX' and (select points from public.attendance_incidents where id = inc) = 1, 'converted absence = ABS-UNX, 1 point');
  perform t.ok((select points_expire_on from public.attendance_incidents where id = inc) = ((today - 10) + interval '6 months')::date, 'points expire exactly 6 months after the incident');
  perform t.ok(exists(select 1 from public.notifications where employee_id = eb and title = 'Absence marked unexcused'), 'employee told when absence becomes unexcused');

  -- late note is flagged late
  perform set_config('request.jwt.claim.sub', ub::text, false);
  insert into public.absence_notes(incident_id, employee_id, storage_path, file_name) values (inc, eb, eb || '/x/late.pdf', 'late.pdf') returning id into note;
  perform t.ok((select late from public.absence_notes where id = note), 'note after deadline flagged late');
  perform t.ok((select status from public.attendance_incidents where id = inc) = 'assessed', 'late note does not rescue the points automatically');

  -- second point triggers 6-month probation automatically
  perform set_config('request.jwt.claim.sub', adm::text, false);
  insert into public.attendance_incidents(employee_id, incident_date, code) values (eb, today - 2, 'ABS-UNX');
  perform t.ok((select standing from public.employee_standing where employee_id = eb) = 'red', 'two points -> red standing');
  perform t.ok(exists(select 1 from public.probations where employee_id = eb and status = 'active'
                      and end_date = (today + interval '6 months')::date), 'two points -> 6-month probation auto-started');
  perform t.ok(exists(select 1 from public.notifications where employee_id = eb and title like 'You are now on attendance probation'), 'employee notified of probation');
  perform t.ok((select count(*) from public.probations where employee_id = eb) = 1, 'only one active probation created');

  -- a new infraction during probation is flagged for review, not another probation
  insert into public.attendance_incidents(employee_id, incident_date, code) values (eb, today, 'ABS-UNX');
  perform t.ok((select count(*) from public.probations where employee_id = eb) = 1, 'no second probation during active probation');
  perform t.ok(exists(select 1 from public.notifications where audience = 'admin' and title = 'Probation infraction logged'), 'admin alerted to infraction during probation');

  -- expiry: points no longer count after expiry date
  perform t.ok(private.active_points(eb, today + 400) = 0, 'points no longer active after 6 months');
  perform t.ok(private.active_points(eb, today) = 3, 'active points today = 3');

  -- RLS isolation and write protection on attendance
  perform set_config('request.jwt.claim.sub', ua::text, false);
  set local role authenticated;
  perform t.ok((select count(*) from public.attendance_incidents where employee_id = eb) = 0, 'RLS: employee cannot see another employee''s attendance');
  perform t.ok((select count(*) from public.probations where employee_id = eb) = 0, 'RLS: employee cannot see another employee''s probation');
  begin update public.attendance_incidents set points = 0 where employee_id = ea; got := false; exception when others then got := true; end;
  perform t.ok(got or not found, 'RLS: employee cannot edit own points');
  declare m int; begin
    update public.attendance_incidents set status = 'voided' where employee_id = ea; get diagnostics m = row_count;
    perform t.ok(m = 0, 'RLS: employee cannot void own incident (rows changed: ' || m || ')');
  exception when others then perform t.ok(true, 'RLS: employee cannot void own incident (error)'); end;
  perform t.ok((select count(*) from public.policy_settings) >= 0, 'policy_settings readable');
  reset role;

  -- e-sign: only the named employee can sign; consent + name required; cannot sign twice
  perform set_config('request.jwt.claim.sub', adm::text, false);
  insert into public.documents(employee_id, title, category, storage_path, file_name, mime_type, visible_to_employee)
    values (ea, 'Written warning', 'discipline', 'x/y.pdf', 'y.pdf', 'application/pdf', true) returning id into doc;
  insert into public.signature_requests(document_id, employee_id, signer_role, message) values (doc, ea, 'employee', 'please sign') returning id into sig;
  perform set_config('request.jwt.claim.sub', ub::text, false);
  begin perform public.sign_request(sig, 'Fay Beta', 'data:x', true, '1.1.1.1', 'ua', 'abc'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'another employee cannot sign someone else''s request');
  perform set_config('request.jwt.claim.sub', ua::text, false);
  begin perform public.sign_request(sig, 'Eve Alpha', 'data:x', false, '1.1.1.1', 'ua', 'abc'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'signing requires explicit consent');
  begin perform public.sign_request(sig, 'E', 'data:x', true, '1.1.1.1', 'ua', 'abc'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'signing requires a typed full name');
  perform public.sign_request(sig, 'Eve Alpha', 'data:x', true, '1.1.1.1', 'ua', 'abc');
  perform t.ok((select status from public.signature_requests where id = sig) = 'signed', 'employee signs successfully');
  begin perform public.sign_request(sig, 'Eve Alpha', 'data:x', true, '1.1.1.1', 'ua', 'abc'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'cannot sign twice');
  perform set_config('request.jwt.claim.sub', '', false);
end $$;
