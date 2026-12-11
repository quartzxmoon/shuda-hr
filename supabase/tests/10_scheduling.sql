-- Behavioral tests for scheduling, make-up, compliance (migrations 007/008). Runs on throwaway data in a test DB only.
create schema if not exists t;
grant usage on schema t to authenticated;
create or replace function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS: %', msg; end $$;
create or replace function t.as_user(u uuid) returns void language sql as $$ select set_config('request.jwt.claim.sub', coalesce(u::text, ''), false) $$;
grant execute on all functions in schema t to authenticated;

do $$
declare
  adm uuid := gen_random_uuid(); u1 uuid := gen_random_uuid(); u2 uuid := gen_random_uuid(); u3 uuid := gen_random_uuid();
  e1 uuid; e2 uuid; e3 uuid; e4 uuid;
  today date := private.today();
  fri date; mon date; sat date; ob uuid; ob_status text; n int; j jsonb; k text; got boolean; msg text;
begin
  insert into auth.users(id, email) values (adm,'a@t'),(u1,'e1@t'),(u2,'e2@t'),(u3,'e3@t');
  insert into public.app_users(user_id, role) values (adm,'admin'),(u1,'employee'),(u2,'employee'),(u3,'employee');
  insert into public.employees(first_name,last_name,pay_type,hire_date,user_id,schedule_role,std_start) values ('Ann','One','hourly',today-400,u1,'rep','09:00') returning id into e1;
  insert into public.employees(first_name,last_name,pay_type,hire_date,user_id,schedule_role,std_start) values ('Bo','Two','hourly',today-400,u2,'rep','09:00') returning id into e2;
  insert into public.employees(first_name,last_name,pay_type,hire_date,user_id,schedule_role,std_start,flsa_status) values ('Cy','Three','salary',today-400,u3,'team_lead','09:00','exempt') returning id into e3;
  insert into public.employees(first_name,last_name,pay_type,hire_date,schedule_role,std_start) values ('Di','Four','hourly',today-400,'rep','09:00') returning id into e4;
  perform t.as_user(adm);

  -- Easter math (known dates)
  perform t.ok(private.easter_sunday(2026) = date '2026-04-05', 'Easter 2026 = Apr 5');
  perform t.ok(private.easter_sunday(2027) = date '2027-03-28', 'Easter 2027 = Mar 28');
  perform t.ok(private.easter_sunday(2028) = date '2028-04-16', 'Easter 2028 = Apr 16');

  -- one-time full closure on a Friday >= 3 weeks out, make-up required
  fri := date_trunc('week', (today + 21)::timestamp)::date + 4;  -- always inside the 28-day alert window
  insert into public.closure_rules(name, rule_type, one_date, open_hours, makeup_required) values ('Test Friday off','one_time', fri, 0, true);
  select count(*) into n from public.calendar_days where day = fri;
  perform t.ok(n = 1, 'calendar_days built for one-time closure');
  select count(*) into n from public.makeup_obligations where closure_date = fri;
  perform t.ok(n = 4, 'make-up obligation created for each active employee (4), got ' || n);
  select hours_owed into n from public.makeup_obligations where closure_date = fri and employee_id = e1;
  perform t.ok(n = 8, 'owed hours = full standard day (8)');
  select autofill_on into mon from public.makeup_obligations where closure_date = fri and employee_id = e1;
  perform t.ok(mon = date_trunc('week', fri::timestamp)::date - 7, 'autofill date = Monday of closure week minus 7 days notice');
  perform t.ok(exists(select 1 from public.notifications where audience='employee' and employee_id=e1 and kind='makeup'), 'employee notified of make-up need');
  perform t.ok(exists(select 1 from public.notifications where audience='admin' and kind='makeup'), 'admin notified of make-up alert');

  -- a closure beyond the alert window creates nothing yet (daily job picks it up when it enters the window)
  insert into public.closure_rules(name, rule_type, one_date, open_hours, makeup_required) values ('Far future','one_time', today + 90, 0, true);
  perform t.ok(not exists(select 1 from public.makeup_obligations where closure_name = 'Far future'), 'closures beyond the alert window create no obligations yet');
  delete from public.closure_rules where name = 'Far future';

  -- re-running sync is idempotent
  perform private.sync_makeups();
  select count(*) into n from public.makeup_obligations where closure_date = fri;
  perform t.ok(n = 4, 'sync_makeups is idempotent');

  -- partial day: half day with 4 open hours -> owes 4
  insert into public.closure_rules(name, rule_type, one_date, open_hours, open_start, makeup_required) values ('Half day','one_time', fri - 7, 4, '09:00', true);
  select hours_owed into j from (select hours_owed from public.makeup_obligations where closure_date = fri - 7 and employee_id = e1) q;
  perform t.ok((select hours_owed from public.makeup_obligations where closure_date = fri - 7 and employee_id = e1) = 4, 'half day owes 4h');

  -- cadence rule: every 2 weeks on Friday, anchored; count within window
  insert into public.closure_rules(name, rule_type, weekday, every_n_weeks, anchor_date, open_hours, makeup_required)
    values ('Mental Health Friday','cadence', 5, 2, fri - 14, 0, false);
  select count(*) into n from public.calendar_days c join public.closure_rules r on r.id = c.rule_id where r.name = 'Mental Health Friday';
  perform t.ok(n >= 10, 'cadence rule generates recurring days (' || n || ')');
  perform t.ok(not exists(select 1 from public.calendar_days c join public.closure_rules r on r.id=c.rule_id where r.name='Mental Health Friday' and ((c.day - (fri-14)) % 14) <> 0), 'cadence days are exactly every 14 days from anchor');
  perform t.ok(not exists(select 1 from public.makeup_obligations m where m.closure_name = 'Mental Health Friday'), 'makeup_required=false creates no obligation');

  -- Easter offset rule (Good Friday)
  insert into public.closure_rules(name, rule_type, easter_offset, open_hours) values ('Good Friday','easter_offset', -2, 0);
  perform t.ok(exists(select 1 from public.calendar_days c join public.closure_rules r on r.id=c.rule_id where r.name='Good Friday' and extract(isodow from c.day)=5), 'Good Friday lands on a Friday');

  -- options + plan as admin
  select id into ob from public.makeup_obligations where closure_date = fri and employee_id = e1;
  j := public.makeup_options(ob, false);
  perform t.ok(jsonb_typeof(j) = 'array' and jsonb_array_length(j) >= 3, 'makeup_options returns extend, spread and saturday options');
  perform t.ok(exists(select 1 from jsonb_array_elements(j) o where (o->>'valid')::boolean), 'at least one option is valid');
  -- employee A cannot read employee B's options
  perform t.as_user(u2);
  begin perform public.makeup_options(ob, false); got := false; exception when others then got := true; end;
  perform t.ok(got, 'employee cannot view another employee''s make-up options');
  -- employee proposes their own
  perform t.as_user(u1);
  select o->>'key' into k from jsonb_array_elements(public.makeup_options(ob, false)) o where (o->>'valid')::boolean limit 1;
  perform public.propose_makeup(ob, k);
  select status into ob_status from public.makeup_obligations where id = ob;
  perform t.ok(ob_status = 'employee_proposed', 'employee proposal recorded');
  -- non-admin cannot plan
  begin perform public.plan_makeup(ob, k, false); got := false; exception when others then got := true; end;
  perform t.ok(got, 'employee cannot call plan_makeup');
  -- admin approves proposal
  perform t.as_user(adm);
  perform public.plan_makeup(ob, k, false);
  select status into ob_status from public.makeup_obligations where id = ob;
  perform t.ok(ob_status = 'planned', 'admin approval -> planned');
  select count(*) into n from public.shifts where makeup_id = ob and kind = 'makeup';
  perform t.ok(n >= 1, 'make-up shifts created (' || n || ')');
  perform t.ok((select sum(hours) from public.shifts where makeup_id = ob) = 8, 'make-up shift hours total exactly 8');

  -- autofill: force one obligation due now
  select id into ob from public.makeup_obligations where closure_date = fri and employee_id = e2;
  update public.makeup_obligations set autofill_on = today where id = ob;
  n := private.makeup_autofill();
  select status, planned_by into ob_status, msg from public.makeup_obligations where id = ob;
  perform t.ok(ob_status = 'planned' and msg = 'auto_fill', 'autofill plans unchosen obligations (got ' || ob_status || '/' || coalesce(msg,'-') || ', n=' || n || ')');
  perform t.ok((select sum(hours) from public.shifts where makeup_id = ob) = 8, 'autofill hours total exactly 8');

  -- waive requires note
  select id into ob from public.makeup_obligations where closure_date = fri and employee_id = e3;
  begin perform public.waive_makeup(ob, ''); got := false; exception when others then got := true; end;
  perform t.ok(got, 'waive requires a note');
  perform public.waive_makeup(ob, 'exempt, owner decision');
  perform t.ok((select status from public.makeup_obligations where id = ob) = 'waived', 'waive works with note');

  -- removing the closure cancels open obligations and flags planned ones
  delete from public.closure_rules where name = 'Half day';
  perform t.ok(not exists(select 1 from public.makeup_obligations where closure_date = fri - 7 and status in ('open','employee_proposed','planned')), 'removed closure cancels open make-ups');

  -- shift guards
  mon := date_trunc('week', (today + 56)::timestamp)::date;
  sat := mon + 5;
  insert into public.shifts(employee_id, shift_date, start_time, end_time, break_minutes) values (e1, mon, '09:00', '17:30', 30);
  perform t.ok((select hours from public.shifts where employee_id = e1 and shift_date = mon) = 8, 'generated hours = 8 (8.5h minus 30m break)');
  begin insert into public.shifts(employee_id, shift_date, start_time, end_time) values (e1, mon, '12:00', '14:00'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'overlapping shift rejected');
  -- closed day needs override
  begin insert into public.shifts(employee_id, shift_date, start_time, end_time) values (e1, fri, '09:00', '12:00'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'shift on closed day rejected without override');
  insert into public.shifts(employee_id, shift_date, start_time, end_time, override_reason) values (e4, fri, '09:00', '12:00', 'coverage');
  perform t.ok(true, 'shift on closed day allowed with override reason');
  -- Saturday cap (2 reps)
  insert into public.shifts(employee_id, shift_date, start_time, end_time) values (e1, sat, '09:00', '13:00'),(e2, sat, '09:00', '13:00');
  begin insert into public.shifts(employee_id, shift_date, start_time, end_time) values (e4, sat, '09:00', '13:00'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'third rep on Saturday rejected (cap 2)');
  insert into public.shifts(employee_id, shift_date, start_time, end_time) values (e3, sat, '09:00', '13:00');
  perform t.ok(true, 'one team lead allowed on Saturday');
  insert into public.shifts(employee_id, shift_date, start_time, end_time, override_reason) values (e4, sat, '09:00', '13:00', 'owner exception');
  perform t.ok(true, 'cap can be overridden with recorded reason');

  -- warnings: long day + short rest + overtime
  insert into public.shifts(employee_id, shift_date, start_time, end_time) values (e2, mon, '07:00', '19:00');
  insert into public.shifts(employee_id, shift_date, start_time, end_time) values (e2, mon + 1, '04:00', '13:00');
  insert into public.shifts(employee_id, shift_date, start_time, end_time, break_minutes) values (e2, mon + 2, '09:00', '19:00', 0),(e2, mon + 3, '09:00', '19:00', 0),(e2, mon + 4, '09:00', '19:00', 0);
  perform t.ok(exists(select 1 from public.schedule_warnings(mon, mon) w where w.employee_id = e2 and w.kind = 'long_day'), 'warning: long day');
  perform t.ok(exists(select 1 from public.schedule_warnings(mon, mon) w where w.employee_id = e2 and w.kind = 'short_rest'), 'warning: short rest');
  perform t.ok(exists(select 1 from public.schedule_warnings(mon, mon) w where w.employee_id = e2 and w.kind = 'overtime'), 'warning: scheduled overtime');
  perform t.ok(exists(select 1 from public.schedule_warnings(mon, mon) w where w.kind = 'override'), 'warning: overrides are listed');

  -- publish
  n := public.publish_schedule(mon, mon + 6, 'test');
  perform t.ok(n > 0 and not exists(select 1 from public.shifts where shift_date between mon and mon+6 and status='draft'), 'publish converts all drafts in range (' || n || ')');
  begin perform public.publish_schedule(mon, mon + 6, 'again'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'publishing with no drafts raises');
  perform t.ok(exists(select 1 from public.notifications where audience='employee' and employee_id=e2 and title='New schedule posted'), 'employees notified on publish');
  perform t.ok((select count(*) from public.schedule_publications) = 1, 'publication recorded');

  -- fill + copy
  j := public.fill_week_from_standard(mon + 14);
  perform t.ok((j->>'created')::int > 0, 'fill_week_from_standard creates shifts: ' || j::text);
  j := public.copy_week(mon + 14, mon + 21);
  perform t.ok((j->>'created')::int > 0, 'copy_week creates shifts: ' || j::text);
  j := public.fill_week_from_standard(mon + 14);
  perform t.ok((j->>'created')::int = 0, 'fill is idempotent (second run creates 0)');
  begin perform public.fill_week_from_standard(mon + 1); got := false; exception when others then got := true; end;
  perform t.ok(got, 'fill requires a Monday');

  -- compliance: log 46h for e1 two weeks ago, flsa nonexempt
  update public.employees set flsa_status = 'nonexempt' where id = e1;
  declare w date := date_trunc('week', (today - 14)::timestamp)::date; d int; begin
    for d in 0..4 loop
      insert into public.time_entries(employee_id, clock_in, clock_out) values (e1, ((w + d)::text || ' 13:00:00+00')::timestamptz, ((w + d)::text || ' 22:12:00+00')::timestamptz);
    end loop;
  end;
  perform t.ok((select ot_hours from public.compliance_weeks(today-14, today-14) c where c.employee_id = e1 limit 1) > 0, 'compliance computes overtime from logged time');
  perform t.ok((select ot_pay_status from public.compliance_weeks(today-14, today-14) c where c.employee_id = e1 limit 1) = 'pay_due', 'nonexempt overtime -> pay_due');
  perform t.ok((select 'ot_logged' = any(flags) from public.compliance_weeks(today-14, today-14) c where c.employee_id = e1 limit 1), 'ot_logged flag raised');

  -- permissions
  perform t.as_user(u1);
  begin perform public.compliance_weeks(today-14, today); got := false; exception when others then got := true; end;
  perform t.ok(got, 'employee cannot call compliance_weeks');
  begin perform public.publish_schedule(mon, mon, 'x'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'employee cannot publish');
  begin perform public.schedule_warnings(mon, mon); got := false; exception when others then got := true; end;
  perform t.ok(got, 'employee cannot call schedule_warnings');
  perform t.as_user(null);
end $$;

-- RLS isolation, using the real authenticated role
do $$
declare u1 uuid; u2 uuid; e1 uuid; e2 uuid; n int; got boolean;
begin
  select user_id, id into u1, e1 from public.employees where first_name = 'Ann';
  select user_id, id into u2, e2 from public.employees where first_name = 'Bo';
  perform t.as_user(u1);
  set local role authenticated;
  select count(*) into n from public.shifts where employee_id = e2;
  perform t.ok(n = 0, 'RLS: employee cannot see another employee''s shifts');
  select count(*) into n from public.shifts where employee_id = e1 and status = 'draft';
  perform t.ok(n = 0, 'RLS: employee cannot see own draft shifts');
  select count(*) into n from public.shifts where employee_id = e1 and status = 'published';
  perform t.ok(n > 0, 'RLS: employee sees own published shifts (' || n || ')');
  select count(*) into n from public.makeup_obligations where employee_id = e2;
  perform t.ok(n = 0, 'RLS: employee cannot see others'' make-ups');
  begin insert into public.shifts(employee_id, shift_date, start_time, end_time) values (e1, current_date + 100, '09:00', '10:00'); got := false; exception when others then got := true; end;
  perform t.ok(got, 'RLS: employee cannot insert shifts');
  begin insert into public.closure_rules(name, rule_type, one_date) values ('x','one_time', current_date + 90); got := false; exception when others then got := true; end;
  perform t.ok(got, 'RLS: employee cannot write closure rules');
  begin update public.makeup_obligations set status = 'waived' where employee_id = e1; got := false; exception when others then got := true; end;
  perform t.ok(got, 'RLS: employee cannot write make-up rows directly');
  select count(*) into n from public.closure_rules;
  perform t.ok(n = 0, 'RLS: employee cannot read closure rule definitions');
  select count(*) into n from public.calendar_days;
  perform t.ok(n > 0, 'RLS: employee can read the company calendar');
  reset role;
end $$;
