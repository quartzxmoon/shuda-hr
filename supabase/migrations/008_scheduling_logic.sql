-- Shuda HR platform: scheduling logic, phase 1 (008)

-- ---------- small helpers ----------
create function private.tmin(t time) returns int language sql immutable set search_path = '' as
$$ select (extract(hour from t) * 60 + extract(minute from t))::int $$;

create function private.mtime(m int) returns time language sql immutable set search_path = '' as
$$ select time '00:00' + make_interval(mins => m) $$;

create function private.fmt_t(t time) returns text language sql immutable set search_path = '' as
$$ select to_char(date '2000-01-01' + t, 'FMHH12:MI AM') $$;

create function private.role_bucket(r text) returns text language sql immutable set search_path = '' as
$$ select case when r = 'rep' then 'rep' when r in ('team_lead', 'supervisor') then 'lead' else 'manager' end $$;

-- Gregorian Easter Sunday (anonymous algorithm)
create function private.easter_sunday(y int) returns date language plpgsql immutable set search_path = '' as $$
declare a int := y % 19; b int := y / 100; c int := y % 100; d int := (y / 100) / 4; e int := (y / 100) % 4;
  f int := ((y / 100) + 8) / 25; g int; h int; i int := (y % 100) / 4; k int := (y % 100) % 4; l int; m int; mon int; dy int;
begin
  g := (b - f + 1) / 3;
  h := (19 * a + b - d - g + 15) % 30;
  l := (32 + 2 * e + 2 * i - h - k) % 7;
  m := (a + 11 * h + 22 * l) / 451;
  mon := (h + l - 7 * m + 114) / 31;
  dy := ((h + l - 7 * m + 114) % 31) + 1;
  return make_date(y, mon, dy);
end $$;

create function private.is_closed(d date) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.holidays h where h.day = d)
      or exists (select 1 from public.calendar_days c where c.day = d and c.open_hours = 0 and c.applies_to = 'all')
$$;

-- hours the company is open for this employee on a day: null = normal day, 0 = closed, else partial day
create function private.open_hours_for(p_emp uuid, d date) returns numeric language sql stable security definer set search_path = '' as $$
  select case when exists (select 1 from public.holidays h where h.day = d) then 0::numeric
    else (select min(c.open_hours) from public.calendar_days c join public.employees e on e.id = p_emp
          where c.day = d and (c.applies_to = 'all' or (c.applies_to = 'hourly' and e.pay_type = 'hourly') or (c.applies_to = 'salary' and e.pay_type = 'salary'))) end
$$;

create function private.on_leave(p_emp uuid, d date) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.time_off_requests r where r.employee_id = p_emp and r.status = 'approved' and d between r.start_date and r.end_date)
$$;

create function private.leave_hours_in_week(p_emp uuid, p_wk date) returns numeric language sql stable security definer set search_path = '' as $$
  select coalesce(sum(r.hours * w.c / nullif(t.c, 0)), 0)
  from public.time_off_requests r
  cross join lateral (select count(*) c from generate_series(greatest(r.start_date, p_wk)::timestamp, least(r.end_date, p_wk + 6)::timestamp, interval '1 day') g
                      where extract(isodow from g) < 6 and not private.is_closed(g::date)) w
  cross join lateral (select count(*) c from generate_series(r.start_date::timestamp, r.end_date::timestamp, interval '1 day') g
                      where extract(isodow from g) < 6 and not private.is_closed(g::date)) t
  where r.employee_id = p_emp and r.status = 'approved' and r.start_date <= p_wk + 6 and r.end_date >= p_wk
$$;

-- working-day math now also honors generated closures (company days off, partial-day rules at 0 hours)
create or replace function private.add_working_days(d date, n int) returns date language plpgsql stable set search_path = '' as $$
declare cur date := d; cnt int := 0;
begin
  while cnt < n loop
    cur := cur + 1;
    if extract(isodow from cur) < 6 and not private.is_closed(cur) then cnt := cnt + 1; end if;
  end loop;
  return cur;
end $$;

-- ---------- calendar generation ----------
create function private.rebuild_calendar() returns int language plpgsql security definer set search_path = '' as $$
declare w_from date := private.today() - 60; w_to date := private.today() + 548; r public.closure_rules; d date; n int := 0; hit boolean;
begin
  delete from public.calendar_days where true;
  for r in select * from public.closure_rules where active loop
    for d in select g::date from generate_series(w_from::timestamp, w_to::timestamp, interval '1 day') g loop
      if (r.valid_from is not null and d < r.valid_from) or (r.valid_to is not null and d > r.valid_to) or d = any(r.skip_dates) then continue; end if;
      hit := case r.rule_type
        when 'one_time' then d = r.one_date
        when 'annual' then extract(month from d) = r.month and extract(day from d) = r.day
        when 'easter_offset' then d = private.easter_sunday(extract(year from d)::int) + r.easter_offset
        when 'cadence' then extract(isodow from d) = r.weekday
          and (((d - (extract(isodow from d)::int - 1)) - (r.anchor_date - (extract(isodow from r.anchor_date)::int - 1))) / 7) % r.every_n_weeks = 0
        else false end;
      if hit then
        insert into public.calendar_days(day, rule_id, name, category, open_hours, open_start, makeup_required, applies_to)
        values (d, r.id, r.name, r.category, r.open_hours, r.open_start, r.makeup_required, r.applies_to) on conflict do nothing;
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end $$;

-- ---------- make-up obligations ----------
create function private.sync_makeups() returns int language plpgsql security definer set search_path = '' as $$
declare ps public.policy_settings; cd record; e public.employees; v_open numeric; v_name text; owed numeric; ws date; made int := 0; batch int; v_ob uuid; flagged int := 0;
begin
  select * into ps from public.policy_settings where id = 1;
  -- closures that were removed or changed after obligations were created
  for v_ob in select o.id from public.makeup_obligations o
      where o.status in ('open', 'employee_proposed', 'planned') and o.closure_date >= private.today()
        and not exists (select 1 from public.calendar_days c join public.employees x on x.id = o.employee_id
          where c.day = o.closure_date and c.makeup_required
            and (c.applies_to = 'all' or (c.applies_to = 'hourly' and x.pay_type = 'hourly') or (c.applies_to = 'salary' and x.pay_type = 'salary')))
  loop
    update public.makeup_obligations set status = case when status = 'planned' then 'needs_attention' else 'cancelled' end,
      admin_note = coalesce(admin_note || ' | ', '') || 'Closure removed or changed on ' || private.today() || case when status = 'planned' then ': review the linked make-up shifts.' else '.' end
    where id = v_ob;
    flagged := flagged + 1;
  end loop;
  if flagged > 0 then
    perform private.notify_admin('makeup', 'Make-up plans affected by a closure change', flagged || ' make-up item(s) were cancelled or need review because a closure rule changed.', '/admin/makeups');
  end if;

  for cd in select c.day from public.calendar_days c
            where c.makeup_required and c.day between private.today() and private.today() + ps.makeup_alert_lead_days group by c.day order by c.day loop
    batch := 0; v_name := null;
    for e in select * from public.employees x where x.status = 'active'
              and (x.hire_date is null or x.hire_date <= cd.day) and (x.termination_date is null or x.termination_date > cd.day)
              and extract(isodow from cd.day)::int = any(x.std_days)
              and not exists (select 1 from public.makeup_obligations o where o.employee_id = x.id and o.closure_date = cd.day)
    loop
      select min(c.open_hours), min(c.name) into v_open, v_name from public.calendar_days c
       where c.day = cd.day and c.makeup_required
         and (c.applies_to = 'all' or (c.applies_to = 'hourly' and e.pay_type = 'hourly') or (c.applies_to = 'salary' and e.pay_type = 'salary'));
      if v_open is null then continue; end if;
      if private.on_leave(e.id, cd.day) then continue; end if;
      owed := coalesce(e.scheduled_day_hours, ps.standard_day_hours) - v_open;
      if owed <= 0 then continue; end if;
      ws := date_trunc('week', cd.day::timestamp)::date;
      insert into public.makeup_obligations(employee_id, closure_date, closure_name, hours_owed, window_start, window_end, autofill_on)
      values (e.id, cd.day, v_name, owed, ws, ws + 13, ws - ps.makeup_notice_days);
      perform private.notify_employee(e.id, 'makeup', 'Make-up hours needed: ' || v_name,
        'You owe ' || owed || ' hours for ' || to_char(cd.day, 'FMMon FMDD, YYYY') || '. Choose how you want to make them up in My schedule. If nothing is chosen or approved, the system will assign them by ' || to_char(ws - ps.makeup_notice_days, 'FMMon FMDD') || '.', '/me/schedule');
      made := made + 1; batch := batch + 1;
    end loop;
    if batch > 0 then
      perform private.notify_admin('makeup', 'Make-up alerts: ' || v_name || ' (' || to_char(cd.day, 'FMMon FMDD') || ')',
        batch || ' employee(s) owe make-up hours. Review and plan them, or the system auto-fills on ' || to_char(date_trunc('week', cd.day::timestamp)::date - ps.makeup_notice_days, 'FMMon FMDD') || '.', '/admin/makeups');
    end if;
  end loop;
  return made;
end $$;

-- Validates and builds a make-up option. Returns {valid, reason, segments[{date,start,end,break,hours}]}.
create function private.makeup_plan(p_ob uuid, p_key text, p_enforce boolean) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare o public.makeup_obligations; e public.employees; ps public.policy_settings;
  v_min date; v_start time; v_paid numeric; v_brk int; per numeric; rem numeric; d date; segs jsonb := '[]'::jsonb;
  base_end int; day_hours numeric; hrs numeric; v_sat date; cap int; n_same int; end_min int; brk int; v_last date;
begin
  select * into o from public.makeup_obligations where id = p_ob;
  if not found then return jsonb_build_object('valid', false, 'reason', 'Obligation not found', 'segments', '[]'::jsonb); end if;
  select * into e from public.employees where id = o.employee_id;
  select * into ps from public.policy_settings where id = 1;
  v_min := private.today() + case when p_enforce then ps.makeup_notice_days else 0 end;
  v_start := coalesce(e.std_start, ps.default_shift_start);
  v_paid := coalesce(e.scheduled_day_hours, ps.standard_day_hours);
  v_brk := ps.default_break_minutes;

  if p_key in ('extend', 'spread') then
    per := case when p_key = 'extend' then ps.makeup_extend_hours else 1 end;
    rem := o.hours_owed;
    v_last := case when p_key = 'extend' then o.window_start + 6 else o.window_end end;
    for d in select g::date from generate_series(o.window_start::timestamp, v_last::timestamp, interval '1 day') g loop
      exit when rem <= 0;
      if d < v_min or d = o.closure_date or extract(isodow from d) > 5 or not (extract(isodow from d)::int = any(e.std_days)) then continue; end if;
      if private.open_hours_for(e.id, d) is not null or private.on_leave(e.id, d) then continue; end if;
      select max(private.tmin(s.end_time)), coalesce(sum(s.hours), 0) into base_end, day_hours
        from public.shifts s where s.employee_id = e.id and s.shift_date = d and s.makeup_id is distinct from p_ob;
      if base_end is null then
        base_end := private.tmin(v_start) + (v_paid * 60)::int + case when v_paid >= 6 then v_brk else 0 end;
        day_hours := v_paid;
      end if;
      hrs := least(per, rem);
      if day_hours + hrs > ps.max_daily_hours then continue; end if;
      if base_end + (hrs * 60)::int > 1380 then continue; end if;
      segs := segs || jsonb_build_array(jsonb_build_object('date', d, 'start', private.mtime(base_end)::text,
        'end', private.mtime(base_end + (hrs * 60)::int)::text, 'break', 0, 'hours', hrs));
      rem := rem - hrs;
    end loop;
    if rem > 0 then
      return jsonb_build_object('valid', false, 'segments', '[]'::jsonb,
        'reason', 'Not enough eligible days' || case when p_enforce then ' with at least ' || ps.makeup_notice_days || ' days of notice' else '' end || ' (daily limit ' || ps.max_daily_hours || 'h).');
    end if;
    return jsonb_build_object('valid', true, 'reason', null, 'segments', segs);

  elsif p_key like 'saturday:%' then
    v_sat := substr(p_key, 10)::date;
    if extract(isodow from v_sat) <> 6 or v_sat < o.window_start or v_sat > o.window_end then
      return jsonb_build_object('valid', false, 'reason', 'Not a Saturday inside the make-up window.', 'segments', '[]'::jsonb); end if;
    if v_sat < v_min then
      return jsonb_build_object('valid', false, 'reason', 'Less than ' || ps.makeup_notice_days || ' days of notice.', 'segments', '[]'::jsonb); end if;
    if private.open_hours_for(e.id, v_sat) is not null or private.on_leave(e.id, v_sat) then
      return jsonb_build_object('valid', false, 'reason', 'Closed, partial day, or approved time off.', 'segments', '[]'::jsonb); end if;
    if o.hours_owed > ps.max_daily_hours then
      return jsonb_build_object('valid', false, 'reason', 'More hours than the daily limit.', 'segments', '[]'::jsonb); end if;
    if exists (select 1 from public.shifts s where s.employee_id = e.id and s.shift_date = v_sat and s.makeup_id is distinct from p_ob) then
      return jsonb_build_object('valid', false, 'reason', 'Already scheduled that day.', 'segments', '[]'::jsonb); end if;
    cap := case private.role_bucket(e.schedule_role) when 'rep' then ps.sat_max_reps when 'lead' then ps.sat_max_leads else ps.sat_max_managers end;
    select count(distinct s.employee_id) into n_same from public.shifts s join public.employees x on x.id = s.employee_id
     where s.shift_date = v_sat and s.employee_id <> e.id and private.role_bucket(x.schedule_role) = private.role_bucket(e.schedule_role);
    if n_same >= cap then
      return jsonb_build_object('valid', false, 'reason', 'Saturday staffing cap reached for this role.', 'segments', '[]'::jsonb); end if;
    brk := case when o.hours_owed >= 6 then v_brk else 0 end;
    end_min := private.tmin(v_start) + (o.hours_owed * 60)::int + brk;
    if end_min > 1439 then
      return jsonb_build_object('valid', false, 'reason', 'Shift would run past midnight.', 'segments', '[]'::jsonb); end if;
    return jsonb_build_object('valid', true, 'reason', null, 'segments', jsonb_build_array(jsonb_build_object(
      'date', v_sat, 'start', v_start::text, 'end', private.mtime(end_min)::text, 'break', brk, 'hours', o.hours_owed)));
  end if;
  return jsonb_build_object('valid', false, 'reason', 'Unknown option.', 'segments', '[]'::jsonb);
end $$;

create function private.apply_makeup(p_ob uuid, p_key text, p_by text, p_enforce boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare plan jsonb; seg jsonb; o public.makeup_obligations; txt text := '';
begin
  select * into o from public.makeup_obligations where id = p_ob for update;
  if not found then raise exception 'Make-up item not found'; end if;
  plan := private.makeup_plan(p_ob, p_key, p_enforce);
  if not (plan ->> 'valid')::boolean then raise exception 'Option not available: %', plan ->> 'reason'; end if;
  perform set_config('shuda.silent', '1', true);
  delete from public.shifts where makeup_id = p_ob;
  for seg in select * from jsonb_array_elements(plan -> 'segments') loop
    insert into public.shifts(employee_id, shift_date, start_time, end_time, break_minutes, kind, status, published_at, makeup_id, note, created_by)
    values (o.employee_id, (seg ->> 'date')::date, (seg ->> 'start')::time, (seg ->> 'end')::time, (seg ->> 'break')::int, 'makeup', 'published', now(), p_ob,
            'Make-up for ' || o.closure_name || ' (' || o.ref_no || ')', auth.uid());
    txt := txt || to_char((seg ->> 'date')::date, 'FMDy FMMon FMDD') || ' ' || private.fmt_t((seg ->> 'start')::time) || '-' || private.fmt_t((seg ->> 'end')::time) || '; ';
  end loop;
  perform set_config('shuda.silent', '', true);
  update public.makeup_obligations set status = 'planned', planned_option = p_key, planned_by = p_by, planned_at = now() where id = p_ob;
  perform private.notify_employee(o.employee_id, 'makeup', 'Make-up hours scheduled: ' || o.closure_name,
    o.hours_owed || ' hours (' || o.ref_no || '): ' || txt || case p_by when 'auto_fill' then 'Assigned automatically per company policy.' when 'auto_employee_choice' then 'Your chosen option was applied.' else '' end, '/me/schedule');
end $$;

create function private.makeup_autofill() returns int language plpgsql security definer set search_path = '' as $$
declare ps public.policy_settings; o public.makeup_obligations; k text; ok boolean; n int := 0; keys text[]; sat date; prev text; stale int := 0;
begin
  select * into ps from public.policy_settings where id = 1;
  for o in select * from public.makeup_obligations
           where status in ('open', 'employee_proposed', 'needs_attention') and autofill_on <= private.today() and window_end >= private.today()
           order by closure_date, created_at
  loop
    ok := false; prev := o.status;
    if o.proposed_option is not null then
      begin perform private.apply_makeup(o.id, o.proposed_option, 'auto_employee_choice', true); ok := true;
      exception when others then ok := false; end;
    end if;
    if not ok then
      keys := case ps.makeup_default_option when 'extend' then array['extend', 'spread', 'sat'] when 'spread' then array['spread', 'extend', 'sat'] else array['sat', 'extend', 'spread'] end;
      foreach k in array keys loop
        if k = 'sat' then
          for sat in select g::date from generate_series(o.window_start::timestamp, o.window_end::timestamp, interval '1 day') g where extract(isodow from g) = 6 loop
            begin perform private.apply_makeup(o.id, 'saturday:' || sat::text, 'auto_fill', true); ok := true;
            exception when others then ok := false; end;
            exit when ok;
          end loop;
        else
          begin perform private.apply_makeup(o.id, k, 'auto_fill', true); ok := true;
          exception when others then ok := false; end;
        end if;
        exit when ok;
      end loop;
    end if;
    if ok then n := n + 1;
    elsif prev <> 'needs_attention' then
      update public.makeup_obligations set status = 'needs_attention',
        admin_note = coalesce(admin_note || ' | ', '') || 'Auto-fill found no valid option on ' || private.today() || '.' where id = o.id;
      perform private.notify_admin('makeup', 'Make-up could not be auto-filled: ' || private.emp_label(o.employee_id),
        o.ref_no || ' (' || o.hours_owed || 'h for ' || o.closure_name || ' on ' || o.closure_date || '). No option satisfies the notice, daily-hour and Saturday-cap rules. Plan it manually or waive it.', '/admin/makeups');
    end if;
  end loop;
  -- windows that closed with nothing planned
  with u as (update public.makeup_obligations set status = 'needs_attention',
      admin_note = coalesce(admin_note || ' | ', '') || 'Make-up window ended without a plan.'
    where status in ('open', 'employee_proposed') and window_end < private.today() returning id)
  select count(*) into stale from u;
  if stale > 0 then
    perform private.notify_admin('makeup', 'Make-up windows closed without a plan', stale || ' make-up item(s) ended unplanned. Review them or waive them with a note.', '/admin/makeups');
  end if;
  return n;
end $$;

create or replace function private.run_maintenance() returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; b int; c int; d int; m int;
begin
  a := private.convert_expired_pending(); b := private.close_finished_probations();
  c := private.rebuild_calendar(); d := private.sync_makeups(); m := private.makeup_autofill();
  return jsonb_build_object('converted_absences', a, 'closed_probations', b, 'calendar_rows', c, 'new_makeups', d, 'autofilled_makeups', m);
end $$;

create function private.closure_rules_changed() returns trigger language plpgsql security definer set search_path = '' as $$
begin perform private.rebuild_calendar(); perform private.sync_makeups(); return null; end $$;
create trigger closure_rules_sync after insert or update or delete on public.closure_rules for each statement execute function private.closure_rules_changed();

-- ---------- shift guards ----------
create function private.shifts_before() returns trigger language plpgsql security definer set search_path = '' as $$
declare ps public.policy_settings; e public.employees; cap int; n int; oh numeric;
begin
  new.updated_at := now();
  if tg_op = 'INSERT' and new.created_by is null then new.created_by := auth.uid(); end if;
  if new.status = 'published' and new.published_at is null then new.published_at := now(); end if;
  if new.status = 'draft' then new.published_at := null; end if;
  if tg_op = 'UPDATE' and (new.employee_id, new.shift_date, new.start_time, new.end_time) is not distinct from (old.employee_id, old.shift_date, old.start_time, old.end_time) then
    return new;
  end if;
  select * into e from public.employees where id = new.employee_id;
  if e.status <> 'active' then raise exception 'Employee % is not active', e.emp_no; end if;
  oh := private.open_hours_for(new.employee_id, new.shift_date);
  if oh = 0 and new.override_reason is null then
    raise exception 'The company is closed on % for this employee. Add an override reason to schedule anyway.', to_char(new.shift_date, 'FMMon FMDD');
  end if;
  if exists (select 1 from public.shifts s where s.employee_id = new.employee_id and s.shift_date = new.shift_date and s.id <> new.id
             and s.start_time < new.end_time and s.end_time > new.start_time) then
    raise exception 'This overlaps another shift for % on %', e.emp_no, to_char(new.shift_date, 'FMMon FMDD');
  end if;
  if extract(isodow from new.shift_date) = 6 then
    select * into ps from public.policy_settings where id = 1;
    cap := case private.role_bucket(e.schedule_role) when 'rep' then ps.sat_max_reps when 'lead' then ps.sat_max_leads else ps.sat_max_managers end;
    select count(distinct s.employee_id) into n from public.shifts s join public.employees x on x.id = s.employee_id
     where s.shift_date = new.shift_date and s.employee_id <> new.employee_id and s.id <> new.id
       and private.role_bucket(x.schedule_role) = private.role_bucket(e.schedule_role);
    if n >= cap and new.override_reason is null then
      raise exception 'Saturday cap reached: % % already scheduled on % (maximum %). Company policy limits Saturday staffing; an override reason is recorded as a policy exception.',
        n, case private.role_bucket(e.schedule_role) when 'rep' then 'rep(s)' when 'lead' then 'supervisor/team lead(s)' else 'manager(s)' end, to_char(new.shift_date, 'FMMon FMDD'), cap;
    end if;
  end if;
  return new;
end $$;
create trigger shifts_before before insert or update on public.shifts for each row execute function private.shifts_before();

create function private.shifts_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare lbl text;
begin
  if coalesce(current_setting('shuda.silent', true), '') = '1' then return null; end if;
  if tg_op = 'DELETE' then
    if old.status = 'published' and old.shift_date >= private.today() and exists (select 1 from public.employees where id = old.employee_id) then
      perform private.notify_employee(old.employee_id, 'schedule', 'Shift removed',
        to_char(old.shift_date, 'FMDy FMMon FMDD') || ' ' || private.fmt_t(old.start_time) || ' - ' || private.fmt_t(old.end_time) || ' was removed from your schedule.', '/me/schedule');
    end if;
  elsif tg_op = 'UPDATE' and old.status = 'published' then
    lbl := to_char(new.shift_date, 'FMDy FMMon FMDD') || ' ' || private.fmt_t(new.start_time) || ' - ' || private.fmt_t(new.end_time);
    if new.status = 'draft' and (old.shift_date >= private.today()) then
      perform private.notify_employee(old.employee_id, 'schedule', 'Shift withdrawn', to_char(old.shift_date, 'FMDy FMMon FMDD') || ' was withdrawn from the posted schedule.', '/me/schedule');
    elsif new.status = 'published' and (old.shift_date, old.start_time, old.end_time, old.break_minutes) is distinct from (new.shift_date, new.start_time, new.end_time, new.break_minutes)
          and greatest(old.shift_date, new.shift_date) >= private.today() then
      perform private.notify_employee(new.employee_id, 'schedule', 'Shift changed', 'Updated to ' || lbl || '.', '/me/schedule');
    end if;
  end if;
  return null;
end $$;
create trigger shifts_after after update or delete on public.shifts for each row execute function private.shifts_after();

-- ---------- owner RPCs ----------
create function public.publish_schedule(p_from date, p_to date, p_note text) returns int
language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; ne int := 0;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  if p_to < p_from then raise exception 'End date is before start date'; end if;
  for r in select employee_id, count(*) c, sum(hours) h from public.shifts where shift_date between p_from and p_to and status = 'draft' group by employee_id loop
    n := n + r.c; ne := ne + 1;
    perform private.notify_employee(r.employee_id, 'schedule', 'New schedule posted',
      r.c || ' shift(s), ' || r.h || ' hours, between ' || to_char(p_from, 'FMMon FMDD') || ' and ' || to_char(p_to, 'FMMon FMDD') || '.', '/me/schedule');
  end loop;
  if n = 0 then raise exception 'There are no draft shifts in that range to publish.'; end if;
  update public.shifts set status = 'published', published_at = now() where shift_date between p_from and p_to and status = 'draft';
  insert into public.schedule_publications(range_start, range_end, shift_count, employee_count, note, published_by) values (p_from, p_to, n, ne, nullif(trim(p_note), ''), auth.uid());
  return n;
end $$;

create function public.fill_week_from_standard(p_week date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare ps public.policy_settings; e public.employees; dow int; d date; oh numeric; v_start time; v_paid numeric; v_brk int; made int := 0; skipped int := 0; o_start time; end_min int;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  if extract(isodow from p_week) <> 1 then raise exception 'Pick a Monday'; end if;
  select * into ps from public.policy_settings where id = 1;
  for e in select * from public.employees x where x.status = 'active' and (x.hire_date is null or x.hire_date <= p_week + 6) loop
    foreach dow in array e.std_days loop
      d := p_week + (dow - 1);
      oh := private.open_hours_for(e.id, d);
      if oh = 0 or private.on_leave(e.id, d) or exists (select 1 from public.shifts s where s.employee_id = e.id and s.shift_date = d) then skipped := skipped + 1; continue; end if;
      v_start := coalesce(e.std_start, ps.default_shift_start);
      v_paid := coalesce(e.scheduled_day_hours, ps.standard_day_hours);
      v_brk := case when v_paid >= 6 then ps.default_break_minutes else 0 end;
      if oh is not null then
        select c.open_start into o_start from public.calendar_days c
          where c.day = d and c.open_hours = oh and (c.applies_to = 'all' or (c.applies_to = 'hourly' and e.pay_type = 'hourly') or (c.applies_to = 'salary' and e.pay_type = 'salary')) limit 1;
        v_start := coalesce(o_start, v_start); v_paid := least(v_paid, oh); v_brk := 0;
      end if;
      end_min := private.tmin(v_start) + (v_paid * 60)::int + v_brk;
      if end_min > 1439 then skipped := skipped + 1; continue; end if;
      begin
        insert into public.shifts(employee_id, shift_date, start_time, end_time, break_minutes, kind, status)
        values (e.id, d, v_start, private.mtime(end_min), v_brk, 'regular', 'draft');
        made := made + 1;
      exception when others then skipped := skipped + 1; end;
    end loop;
  end loop;
  return jsonb_build_object('created', made, 'skipped', skipped);
end $$;

create function public.copy_week(p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s record; d date; made int := 0; skipped int := 0;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  if extract(isodow from p_from) <> 1 or extract(isodow from p_to) <> 1 then raise exception 'Both dates must be Mondays'; end if;
  if p_from = p_to then raise exception 'Pick a different target week'; end if;
  for s in select * from public.shifts where shift_date between p_from and p_from + 6 and kind in ('regular', 'extra') loop
    d := p_to + (s.shift_date - p_from);
    if private.open_hours_for(s.employee_id, d) = 0 or private.on_leave(s.employee_id, d) then skipped := skipped + 1; continue; end if;
    begin
      insert into public.shifts(employee_id, shift_date, start_time, end_time, break_minutes, kind, status, note)
      values (s.employee_id, d, s.start_time, s.end_time, s.break_minutes, s.kind, 'draft', s.note);
      made := made + 1;
    exception when others then skipped := skipped + 1; end;
  end loop;
  return jsonb_build_object('created', made, 'skipped', skipped);
end $$;

-- ---------- make-up RPCs ----------
create function public.makeup_options(p_ob uuid, p_ignore_notice boolean default false) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare o public.makeup_obligations; res jsonb := '[]'::jsonb; p jsonb; enforce boolean; sat date; ps public.policy_settings;
begin
  select * into o from public.makeup_obligations where id = p_ob;
  if not found then raise exception 'Not found'; end if;
  if not (private.is_admin() or o.employee_id = private.my_employee_id()) then raise exception 'Not allowed'; end if;
  select * into ps from public.policy_settings where id = 1;
  enforce := not (p_ignore_notice and private.is_admin());
  p := private.makeup_plan(p_ob, 'extend', enforce);
  res := res || jsonb_build_array(p || jsonb_build_object('key', 'extend', 'label', 'Add extra hours to other days in the week of the closure (up to ' || ps.makeup_extend_hours || ' h per day)'));
  p := private.makeup_plan(p_ob, 'spread', enforce);
  res := res || jsonb_build_array(p || jsonb_build_object('key', 'spread', 'label', 'Spread it out: 1 extra hour per day across the two-week window'));
  for sat in select g::date from generate_series(o.window_start::timestamp, o.window_end::timestamp, interval '1 day') g where extract(isodow from g) = 6 loop
    p := private.makeup_plan(p_ob, 'saturday:' || sat::text, enforce);
    res := res || jsonb_build_array(p || jsonb_build_object('key', 'saturday:' || sat::text, 'label', 'Work Saturday ' || to_char(sat, 'FMMon FMDD')));
  end loop;
  return res;
end $$;

create function public.propose_makeup(p_ob uuid, p_key text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.makeup_obligations; plan jsonb;
begin
  select * into o from public.makeup_obligations where id = p_ob for update;
  if not found or o.employee_id is distinct from private.my_employee_id() then raise exception 'Not allowed'; end if;
  if o.status not in ('open', 'employee_proposed', 'needs_attention') then raise exception 'This make-up item is already %', o.status; end if;
  plan := private.makeup_plan(p_ob, p_key, true);
  if not (plan ->> 'valid')::boolean then raise exception 'That option is no longer available: %', plan ->> 'reason'; end if;
  update public.makeup_obligations set proposed_option = p_key, status = 'employee_proposed' where id = p_ob;
  perform private.notify_admin('makeup', 'Make-up choice: ' || private.emp_label(o.employee_id),
    o.ref_no || ' (' || o.hours_owed || 'h for ' || o.closure_name || '). The employee chose an option. Approve it, change it, or let it apply automatically on ' || o.autofill_on || '.', '/admin/makeups');
end $$;

create function public.plan_makeup(p_ob uuid, p_key text, p_ignore_notice boolean default false) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.makeup_obligations;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into o from public.makeup_obligations where id = p_ob for update;
  if not found then raise exception 'Not found'; end if;
  if o.status in ('waived', 'cancelled') then raise exception 'This make-up item is %', o.status; end if;
  perform private.apply_makeup(p_ob, p_key, case when o.proposed_option = p_key then 'employee_approved' else 'owner' end, not p_ignore_notice);
end $$;

create function public.waive_makeup(p_ob uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare o public.makeup_obligations;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'A note is required to waive make-up hours'; end if;
  select * into o from public.makeup_obligations where id = p_ob for update;
  if not found then raise exception 'Not found'; end if;
  delete from public.shifts where makeup_id = p_ob;
  update public.makeup_obligations set status = 'waived', admin_note = coalesce(admin_note || ' | ', '') || 'Waived: ' || trim(p_note) where id = p_ob;
  perform private.notify_employee(o.employee_id, 'makeup', 'Make-up hours waived: ' || o.closure_name, o.ref_no || ' was waived by management.', '/me/schedule');
end $$;

-- ---------- warnings before publishing ----------
create function public.schedule_warnings(p_from date, p_to date)
returns table(employee_id uuid, week_start date, shift_date date, kind text, severity text, detail text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare ps public.policy_settings; f date; t date;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into ps from public.policy_settings where id = 1;
  f := date_trunc('week', p_from::timestamp)::date; t := date_trunc('week', p_to::timestamp)::date + 6;

  return query
  select e.id, w.wk, null::date,
    case when coalesce(sw.h, 0) = 0 then 'no_shifts' else 'under_target' end, 'info',
    'Scheduled ' || coalesce(sw.h, 0) || 'h' || case when lh.h > 0 then ' + ' || round(lh.h, 2) || 'h approved leave' else '' end || ' vs target ' || coalesce(e.target_hours, ps.weekly_target_hours) || 'h'
  from public.employees e
  cross join (select g::date wk from generate_series(f::timestamp, t::timestamp, interval '7 days') g) w
  left join lateral (select sum(s.hours) h from public.shifts s where s.employee_id = e.id and s.shift_date between w.wk and w.wk + 6) sw on true
  left join lateral (select private.leave_hours_in_week(e.id, w.wk) h) lh on true
  where e.status = 'active' and (e.hire_date is null or e.hire_date <= w.wk + 6) and coalesce(e.target_hours, ps.weekly_target_hours) > 0
    and coalesce(sw.h, 0) + coalesce(lh.h, 0) < coalesce(e.target_hours, ps.weekly_target_hours) - 0.01
    and (coalesce(sw.h, 0) > 0 or cardinality(e.std_days) > 0);

  return query
  select s.employee_id, date_trunc('week', s.shift_date::timestamp)::date, null::date, 'overtime', 'warn',
    'Scheduled ' || sum(s.hours) || 'h, over the ' || ps.ot_threshold_hours || 'h overtime threshold'
  from public.shifts s where s.shift_date between f and t group by s.employee_id, date_trunc('week', s.shift_date::timestamp)::date
  having sum(s.hours) > ps.ot_threshold_hours;

  return query
  select s.employee_id, date_trunc('week', s.shift_date::timestamp)::date, s.shift_date, 'long_day', 'warn',
    'Scheduled ' || sum(s.hours) || 'h on one day (internal limit ' || ps.max_daily_hours || 'h)'
  from public.shifts s where s.shift_date between f and t group by s.employee_id, s.shift_date having sum(s.hours) > ps.max_daily_hours;

  return query
  select null::uuid, date_trunc('week', s.shift_date::timestamp)::date, s.shift_date, 'saturday_cap', 'violation',
    count(distinct s.employee_id) filter (where private.role_bucket(x.schedule_role) = b.bucket) || ' ' || b.bucket || ' scheduled (max ' || b.cap || ')'
  from public.shifts s join public.employees x on x.id = s.employee_id
  cross join (values ('rep', ps.sat_max_reps), ('lead', ps.sat_max_leads), ('manager', ps.sat_max_managers)) b(bucket, cap)
  where s.shift_date between f and t and extract(isodow from s.shift_date) = 6
  group by s.shift_date, b.bucket, b.cap
  having count(distinct s.employee_id) filter (where private.role_bucket(x.schedule_role) = b.bucket) > b.cap;

  return query
  select s.employee_id, date_trunc('week', s.shift_date::timestamp)::date, s.shift_date, 'on_leave', 'violation', 'Shift is scheduled on a day of approved time off'
  from public.shifts s where s.shift_date between f and t and private.on_leave(s.employee_id, s.shift_date);

  return query
  select s.employee_id, date_trunc('week', s.shift_date::timestamp)::date, s.shift_date, 'partial_day', 'warn',
    'Shift is ' || s.hours || 'h but the company is open ' || private.open_hours_for(s.employee_id, s.shift_date) || 'h that day'
  from public.shifts s where s.shift_date between f and t and private.open_hours_for(s.employee_id, s.shift_date) > 0
    and s.hours > private.open_hours_for(s.employee_id, s.shift_date) and s.override_reason is null;

  return query
  select s.employee_id, date_trunc('week', s.shift_date::timestamp)::date, s.shift_date, 'override', 'warn',
    'Policy override recorded: ' || s.override_reason
  from public.shifts s where s.shift_date between f and t and s.override_reason is not null;

  return query
  select x.employee_id, date_trunc('week', x.shift_date::timestamp)::date, x.shift_date, 'short_rest', 'warn',
    'Only ' || round(x.gap, 1) || 'h between the previous shift and this one (internal minimum ' || ps.min_rest_hours || 'h)'
  from (select d.employee_id, d.shift_date, extract(epoch from ((d.shift_date + d.first_start) - (lag(d.shift_date) over (partition by d.employee_id order by d.shift_date)
                 + lag(d.last_end) over (partition by d.employee_id order by d.shift_date)))) / 3600.0 as gap
        from (select s.employee_id, s.shift_date, min(s.start_time) first_start, max(s.end_time) last_end from public.shifts s
              where s.shift_date between f - 1 and t group by s.employee_id, s.shift_date) d) x
  where x.shift_date between f and t and x.gap is not null and x.gap < ps.min_rest_hours;
end $$;

-- ---------- labor-compliance audit ----------
create function public.compliance_weeks(p_from date, p_to date)
returns table(employee_id uuid, emp_no text, full_name text, pay_type text, flsa_status text, week_start date,
              scheduled_hours numeric, logged_hours numeric, leave_hours numeric, ot_hours numeric, flags text[], ot_pay_status text)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare ps public.policy_settings; f date; t date;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into ps from public.policy_settings where id = 1;
  f := date_trunc('week', p_from::timestamp)::date; t := date_trunc('week', p_to::timestamp)::date + 6;
  return query
  with weeks as (select g::date wk from generate_series(f::timestamp, t::timestamp, interval '7 days') g),
  logged as (
    select te.employee_id, (te.clock_in at time zone 'America/New_York')::date d, sum(extract(epoch from (te.clock_out - te.clock_in)) / 3600.0) h,
           min(te.clock_in) first_in, max(te.clock_out) last_out
    from public.time_entries te where te.clock_out is not null and (te.clock_in at time zone 'America/New_York')::date between f and t group by 1, 2),
  lw as (select l.employee_id, date_trunc('week', l.d::timestamp)::date wk, sum(l.h) h, max(l.h) maxd from logged l group by 1, 2),
  sw as (select s.employee_id, date_trunc('week', s.shift_date::timestamp)::date wk, sum(s.hours) h from public.shifts s
         where s.shift_date between f and t and s.status = 'published' group by 1, 2),
  stale as (select te.employee_id, date_trunc('week', (te.clock_in at time zone 'America/New_York')::date::timestamp)::date wk from public.time_entries te
            where te.clock_out is null and te.clock_in < now() - interval '16 hours' and (te.clock_in at time zone 'America/New_York')::date between f and t group by 1, 2),
  rest as (select x.employee_id, date_trunc('week', x.d::timestamp)::date wk from
             (select l.employee_id, l.d, l.first_in, lag(l.last_out) over (partition by l.employee_id order by l.d) prev_out from logged l) x
           where x.prev_out is not null and extract(epoch from (x.first_in - x.prev_out)) / 3600.0 < ps.min_rest_hours group by 1, 2),
  isl as (select l.employee_id, l.d, l.d - (row_number() over (partition by l.employee_id order by l.d))::int grp from logged l),
  runs as (select i.employee_id, max(i.d) last_d from isl i group by i.employee_id, i.grp having count(*) > ps.max_consecutive_days),
  consec as (select r.employee_id, date_trunc('week', r.last_d::timestamp)::date wk from runs r)
  select e.id, e.emp_no, e.first_name || ' ' || e.last_name, e.pay_type, e.flsa_status, w.wk,
    round(coalesce(sw.h, 0), 2), round(coalesce(lw.h, 0), 2), round(private.leave_hours_in_week(e.id, w.wk), 2),
    round(greatest(0, coalesce(lw.h, 0) - ps.ot_threshold_hours), 2),
    array_remove(array[
      case when coalesce(lw.h, 0) > ps.ot_threshold_hours then 'ot_logged' end,
      case when coalesce(lw.h, 0) > ps.weekly_high_hours then 'high_logged' end,
      case when coalesce(lw.maxd, 0) > ps.daily_high_hours then 'long_day' end,
      case when coalesce(sw.h, 0) > ps.ot_threshold_hours then 'ot_scheduled' end,
      case when w.wk + 6 < private.today() and coalesce(sw.h, 0) - coalesce(lw.h, 0) > 4 then 'missing_time_records' end,
      case when coalesce(lw.h, 0) - coalesce(sw.h, 0) > 2 then 'worked_beyond_schedule' end,
      case when st.employee_id is not null then 'stale_timer' end,
      case when rs.employee_id is not null then 'short_rest' end,
      case when cs.employee_id is not null then 'consecutive_days' end], null),
    case when greatest(0, coalesce(lw.h, 0) - ps.ot_threshold_hours) <= 0 then null
         when e.flsa_status = 'nonexempt' then 'pay_due'
         when e.flsa_status = 'unreviewed' then 'review_classification'
         when e.ot_pay_eligible and ps.salaried_ot_pay_enabled and e.pay_type = 'salary' then 'optional_pay'
         when e.pay_type = 'hourly' then 'review_classification'
         else 'exempt_tracking' end
  from public.employees e cross join weeks w
  left join lw on lw.employee_id = e.id and lw.wk = w.wk
  left join sw on sw.employee_id = e.id and sw.wk = w.wk
  left join stale st on st.employee_id = e.id and st.wk = w.wk
  left join rest rs on rs.employee_id = e.id and rs.wk = w.wk
  left join consec cs on cs.employee_id = e.id and cs.wk = w.wk
  where (e.hire_date is null or e.hire_date <= w.wk + 6) and (e.termination_date is null or e.termination_date >= w.wk)
    and (lw.h is not null or sw.h is not null or st.employee_id is not null)
  order by w.wk desc, e.last_name, e.first_name;
end $$;

-- ---------- time off approval now respects company closures ----------
create or replace function public.decide_time_off(p_id uuid, p_approve boolean, p_note text) returns text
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
      if extract(isodow from d) < 6 and not private.is_closed(d) then n := n + 1; end if;
    end loop;
    if n > 0 then
      per := round(r.hours / n, 2);
      for d in select g::date from generate_series(r.start_date::timestamp, r.end_date::timestamp, interval '1 day') g loop
        if extract(isodow from d) < 6 and not private.is_closed(d) then
          insert into public.attendance_incidents(employee_id, incident_date, code, hours, source, notes)
          values (r.employee_id, d, v_code, per, 'system', 'Approved request ' || r.ref_no);
        end if;
      end loop;
    end if;
    if exists (select 1 from public.shifts s where s.employee_id = r.employee_id and s.shift_date between r.start_date and r.end_date) then
      msg := msg || '; NOTE: this employee has scheduled shifts inside the approved dates - review the schedule';
    end if;
  end if;
  perform private.notify_employee(r.employee_id, 'time_off', case when p_approve then 'Time off approved' else 'Time off denied' end,
    r.ref_no || ' (' || r.start_date || ' to ' || r.end_date || ')' || coalesce(' - ' || p_note, ''), '/me/time-off');
  return msg;
end $$;

-- ---------- grants ----------
do $$
declare f text;
begin
  foreach f in array array[
    'publish_schedule(date,date,text)', 'fill_week_from_standard(date)', 'copy_week(date,date)', 'makeup_options(uuid,boolean)',
    'propose_makeup(uuid,text)', 'plan_makeup(uuid,text,boolean)', 'waive_makeup(uuid,text)', 'schedule_warnings(date,date)', 'compliance_weeks(date,date)']
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
