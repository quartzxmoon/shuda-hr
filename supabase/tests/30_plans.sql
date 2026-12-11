-- Performance plans, decline-to-sign, reminders (migration 009).
create or replace function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS: %', msg; end $$;

do $$
declare
  adm uuid := gen_random_uuid(); ua uuid := gen_random_uuid(); ub uuid := gen_random_uuid();
  ea uuid; eb uuid; today date := private.today(); plan uuid; plan_b uuid; got boolean; ck uuid; doc uuid; sig uuid; n int;
begin
  insert into auth.users(id,email) values (adm,'adm3@t'),(ua,'ea3@t'),(ub,'eb3@t');
  insert into public.app_users(user_id,role) values (adm,'admin'),(ua,'employee'),(ub,'employee');
  insert into public.employees(first_name,last_name,hire_date,user_id) values ('Gia','Gamma',today-300,ua) returning id into ea;
  insert into public.employees(first_name,last_name,hire_date,user_id) values ('Hal','Delta',today-300,ub) returning id into eb;
  perform set_config('request.jwt.claim.sub', adm::text, false);

  -- probation start auto-drafts an attendance plan (not visible to employee)
  insert into public.attendance_incidents(employee_id, incident_date, code) values (ea, today - 20, 'ABS-UNX'),(ea, today - 3, 'ABS-UNX');
  select id into plan from public.performance_plans where employee_id = ea;
  perform t.ok(plan is not null, 'probation start auto-drafts an attendance plan');
  perform t.ok((select status from public.performance_plans where id = plan) = 'draft' and (select auto_created from public.performance_plans where id = plan), 'auto plan is a draft flagged auto_created');
  perform t.ok((select count(*) from public.plan_goals where plan_id = plan) = 4, 'auto plan has 4 default goals');
  perform t.ok(exists(select 1 from public.notifications where audience = 'admin' and title = 'Draft attendance plan ready for review'), 'admin notified to review the draft');
  perform t.ok(not exists(select 1 from public.notifications where employee_id = ea and kind = 'plan'), 'employee NOT notified of a draft');

  -- employee cannot see the draft
  perform set_config('request.jwt.claim.sub', ua::text, false);
  set local role authenticated;
  perform t.ok((select count(*) from public.performance_plans) = 0, 'RLS: employee cannot see draft plan');
  perform t.ok((select count(*) from public.plan_goals) = 0, 'RLS: employee cannot see draft plan goals');
  reset role;

  -- activate requires goals, future end date
  perform set_config('request.jwt.claim.sub', adm::text, false);
  insert into public.performance_plans(employee_id, kind, title, reason, start_date, end_date) values (eb, 'performance', 'Perf plan', 'reason', today, today + 60) returning id into plan_b;
  begin perform public.activate_plan(plan_b); got := false; exception when others then got := true; end;
  perform t.ok(got, 'cannot activate a plan with no goals');
  insert into public.plan_goals(plan_id, position, goal, measure) values (plan_b, 1, 'Do the thing', 'measure');
  begin insert into public.performance_plans(employee_id, kind, title, reason, start_date, end_date) values (eb, 'performance', 'dup', 'r', today, today + 5); got := false; exception when others then got := true; end;
  perform t.ok(got, 'only one open plan per employee and kind');

  -- activate -> employee notified and can now see it
  perform public.activate_plan(plan);
  perform t.ok((select status from public.performance_plans where id = plan) = 'active', 'admin activates plan');
  perform t.ok(exists(select 1 from public.notifications where employee_id = ea and kind = 'plan' and title like 'A plan has been issued%'), 'employee notified on activation');
  begin perform public.activate_plan(plan); got := false; exception when others then got := true; end;
  perform t.ok(got, 'cannot activate twice');
  perform set_config('request.jwt.claim.sub', ua::text, false);
  set local role authenticated;
  perform t.ok((select count(*) from public.performance_plans) = 1 and (select count(*) from public.plan_goals) = 4, 'RLS: employee sees own active plan and goals');
  begin update public.plan_goals set status = 'met'; got := false; exception when others then got := true; end;
  perform t.ok(got or (select count(*) from public.plan_goals where status = 'met') = 0, 'RLS: employee cannot mark own goals met');
  reset role;
  -- other employee cannot see it
  perform set_config('request.jwt.claim.sub', ub::text, false);
  set local role authenticated;
  perform t.ok((select count(*) from public.performance_plans where employee_id = ea) = 0, 'RLS: other employee cannot see this plan');
  reset role;

  -- acknowledge
  perform set_config('request.jwt.claim.sub', ub::text, false);
  begin perform public.acknowledge_plan(plan); got := false; exception when others then got := true; end;
  perform t.ok(got, 'other employee cannot acknowledge this plan');
  perform set_config('request.jwt.claim.sub', ua::text, false);
  perform public.acknowledge_plan(plan);
  perform t.ok((select acknowledged_at from public.performance_plans where id = plan) is not null, 'employee acknowledges receipt');

  -- check-in + response
  perform set_config('request.jwt.claim.sub', adm::text, false);
  insert into public.plan_checkins(plan_id, progress, summary) values (plan, 'on_track', 'Doing well') returning id into ck;
  perform t.ok(exists(select 1 from public.notifications where employee_id = ea and title = 'New check-in on your plan'), 'employee notified of check-in');
  perform set_config('request.jwt.claim.sub', ua::text, false);
  begin perform public.respond_checkin(ck, '   '); got := false; exception when others then got := true; end;
  perform t.ok(got, 'blank response rejected');
  perform public.respond_checkin(ck, 'Thank you, understood.');
  perform t.ok((select employee_response from public.plan_checkins where id = ck) = 'Thank you, understood.', 'employee response recorded');
  perform set_config('request.jwt.claim.sub', ub::text, false);
  begin perform public.respond_checkin(ck, 'hijack'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'other employee cannot respond to this check-in');

  -- close: note required; extension needs later date; non-admin blocked
  perform set_config('request.jwt.claim.sub', ua::text, false);
  begin perform public.close_plan(plan, 'met', 'x'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'employee cannot close a plan');
  perform set_config('request.jwt.claim.sub', adm::text, false);
  begin perform public.close_plan(plan, 'met', ''); got := false; exception when others then got := true; end;
  perform t.ok(got, 'closing requires an outcome note');
  begin perform public.close_plan(plan, 'extended', 'more time', (select end_date from public.performance_plans where id = plan)); got := false; exception when others then got := true; end;
  perform t.ok(got, 'extension must move the end date later');
  perform public.close_plan(plan, 'extended', 'more time', (select end_date + 30 from public.performance_plans where id = plan));
  perform t.ok((select status from public.performance_plans where id = plan) = 'extended', 'plan extended');
  perform public.close_plan(plan, 'met', 'Goals completed');
  perform t.ok((select status from public.performance_plans where id = plan) = 'completed_met' and (select closed_at from public.performance_plans where id = plan) is not null, 'plan closed as met');
  begin perform public.close_plan(plan, 'met', 'again'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'closed plan cannot be closed again');

  -- decline to sign
  insert into public.documents(employee_id, title, category, storage_path, file_name, mime_type, visible_to_employee)
    values (eb, 'Final warning', 'discipline', 'x/z.pdf', 'z.pdf', 'application/pdf', true) returning id into doc;
  insert into public.signature_requests(document_id, employee_id, signer_role) values (doc, eb, 'employee') returning id into sig;
  perform set_config('request.jwt.claim.sub', ua::text, false);
  begin perform public.decline_signature(sig, 'not mine'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'other employee cannot decline someone else''s signature');
  perform set_config('request.jwt.claim.sub', ub::text, false);
  perform public.decline_signature(sig, 'I disagree with item 2');
  perform t.ok((select status from public.signature_requests where id = sig) = 'declined' and (select decline_statement from public.signature_requests where id = sig) = 'I disagree with item 2' and (select declined_at from public.signature_requests where id = sig) is not null, 'decline recorded with statement and timestamp');
  perform t.ok(exists(select 1 from public.notifications where audience = 'admin' and title = 'Employee declined to sign'), 'admin notified of refusal');
  begin perform public.sign_request(sig, 'Hal Delta', 'data:x', true, '1', 'ua', 'h'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'declined request can no longer be signed (admin must re-issue)');

  -- reminders: dedupe
  perform set_config('request.jwt.claim.sub', adm::text, false);
  insert into public.attendance_incidents(employee_id, incident_date, code, note_due_date) values (eb, today - 2, 'ABS-PND', today + 1);
  n := private.send_reminders();
  perform t.ok(n >= 1 and exists(select 1 from public.notifications where employee_id = eb and title like 'Reminder: excuse note due%'), 'note-due reminder sent (' || n || ')');
  n := private.send_reminders();
  perform t.ok(n = 0, 'reminders are not repeated on a second run');
  perform t.ok((private.run_maintenance() ->> 'reminders') is not null, 'run_maintenance reports reminders');
  perform set_config('request.jwt.claim.sub', '', false);
end $$;
