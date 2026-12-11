-- Shuda HR: ONE-PASTE UPDATE. Paste this whole file into Supabase > SQL Editor > New query > Run, once.
-- Applies: rest of 008 (make-up logic), 009 (plans, decline-to-sign, reminders), 010 (email outbox), 011 (signature gate), 012 (indexes).
-- It runs as a single transaction: if anything fails, nothing is applied. Do not run it twice.

-- Shuda HR scheduling: remaining logic (008c onward). 008a and 008b are already applied.
-- Run this whole script once in the Supabase SQL Editor.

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

-- Shuda HR platform: performance plans (PIP), decline-to-sign record, automated reminders (009)
-- Run AFTER 008. Safe to run once.

-- ---------- e-signature: record a refusal instead of leaving the request hanging ----------
alter table public.signature_requests
  add column declined_at timestamptz,
  add column decline_statement text check (decline_statement is null or length(decline_statement) <= 1500);

create function public.decline_signature(p_id uuid, p_statement text) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.signature_requests;
begin
  select * into r from public.signature_requests where id = p_id for update;
  if not found or r.status <> 'pending' then raise exception 'signature request is not pending'; end if;
  if r.signer_role <> 'employee' or r.employee_id is distinct from private.my_employee_id() then raise exception 'not authorized'; end if;
  update public.signature_requests
     set status = 'declined', declined_at = now(), signer_user_id = auth.uid(), decline_statement = nullif(trim(coalesce(p_statement, '')), '')
   where id = p_id;
  perform private.notify_admin('signature', 'Employee declined to sign',
    private.emp_label(r.employee_id) || ' declined to sign ' || r.ref_no || '. The refusal and any statement are recorded. Review and follow your documented process.', '/admin/signatures');
end $$;

-- ---------- performance plans ----------
create table public.performance_plans(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('PIP'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  kind text not null default 'attendance' check (kind in ('attendance', 'performance', 'conduct')),
  title text not null check (length(trim(title)) > 0),
  reason text not null check (length(trim(reason)) > 0),
  start_date date not null,
  end_date date not null,
  status text not null default 'draft' check (status in ('draft', 'active', 'extended', 'completed_met', 'completed_not_met', 'cancelled')),
  probation_id uuid references public.probations(id) on delete set null,
  auto_created boolean not null default false,
  acknowledged_at timestamptz,
  activated_at timestamptz,
  closed_at timestamptz,
  outcome_note text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date > start_date)
);
create unique index performance_plans_one_open on public.performance_plans(employee_id, kind) where status in ('draft', 'active', 'extended');
create index performance_plans_emp_idx on public.performance_plans(employee_id, status);
create trigger performance_plans_touch before update on public.performance_plans for each row execute function private.touch_updated_at();

create table public.plan_goals(
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.performance_plans(id) on delete cascade,
  position int not null default 1,
  goal text not null check (length(trim(goal)) > 0),
  measure text,
  due_date date,
  status text not null default 'open' check (status in ('open', 'met', 'not_met')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index plan_goals_plan_idx on public.plan_goals(plan_id, position);
create trigger plan_goals_touch before update on public.plan_goals for each row execute function private.touch_updated_at();

create table public.plan_checkins(
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.performance_plans(id) on delete cascade,
  checkin_date date not null default private.today(),
  progress text not null default 'on_track' check (progress in ('on_track', 'at_risk', 'off_track')),
  summary text not null check (length(trim(summary)) > 0),
  employee_response text check (employee_response is null or length(employee_response) <= 2000),
  responded_at timestamptz,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index plan_checkins_plan_idx on public.plan_checkins(plan_id, checkin_date desc);

alter table public.performance_plans enable row level security;
alter table public.plan_goals enable row level security;
alter table public.plan_checkins enable row level security;

create function private.plan_visible_to_me(p_plan uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.performance_plans p where p.id = p_plan and p.employee_id = private.my_employee_id() and p.status <> 'draft')
$$;

create policy pp_admin on public.performance_plans for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy pp_emp on public.performance_plans for select to authenticated using (employee_id = (select private.my_employee_id()) and status <> 'draft');
create policy pg_admin on public.plan_goals for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy pg_emp on public.plan_goals for select to authenticated using ((select private.plan_visible_to_me(plan_id)));
create policy pc_admin on public.plan_checkins for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy pc_emp on public.plan_checkins for select to authenticated using ((select private.plan_visible_to_me(plan_id)));

do $$
declare t text;
begin
  foreach t in array array['performance_plans', 'plan_goals', 'plan_checkins']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s for each row execute function private.audit_trigger()', t);
  end loop;
end $$;

-- an active plan must have goals; closing/activating goes through RPCs so the employee is always notified
create function public.activate_plan(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare p public.performance_plans;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into p from public.performance_plans where id = p_id for update;
  if not found then raise exception 'Plan not found'; end if;
  if p.status <> 'draft' then raise exception 'Only a draft plan can be activated (this one is %)', p.status; end if;
  if not exists (select 1 from public.plan_goals where plan_id = p_id) then raise exception 'Add at least one goal before activating the plan'; end if;
  if p.end_date <= private.today() then raise exception 'The plan end date must be in the future'; end if;
  update public.performance_plans set status = 'active', activated_at = now(), start_date = least(start_date, private.today()) where id = p_id;
  perform private.notify_employee(p.employee_id, 'plan', 'A plan has been issued for you: ' || p.title,
    p.ref_no || ' runs through ' || to_char(p.end_date, 'FMMon FMDD, YYYY') || '. Open My plan to review the goals and acknowledge receipt. Acknowledging does not mean you agree.', '/me/plan');
end $$;

create function public.acknowledge_plan(p_id uuid) returns void language plpgsql security definer set search_path = '' as $$
declare p public.performance_plans;
begin
  select * into p from public.performance_plans where id = p_id for update;
  if not found or p.employee_id is distinct from private.my_employee_id() or p.status = 'draft' then raise exception 'not authorized'; end if;
  if p.acknowledged_at is not null then return; end if;
  update public.performance_plans set acknowledged_at = now() where id = p_id;
  perform private.notify_admin('plan', 'Plan acknowledged', private.emp_label(p.employee_id) || ' acknowledged receipt of ' || p.ref_no || '.', '/admin/employees/' || p.employee_id);
end $$;

create function public.respond_checkin(p_id uuid, p_text text) returns void language plpgsql security definer set search_path = '' as $$
declare c public.plan_checkins; p public.performance_plans;
begin
  select * into c from public.plan_checkins where id = p_id for update;
  if not found then raise exception 'not found'; end if;
  select * into p from public.performance_plans where id = c.plan_id;
  if p.employee_id is distinct from private.my_employee_id() or p.status = 'draft' then raise exception 'not authorized'; end if;
  if length(trim(coalesce(p_text, ''))) = 0 then raise exception 'Write a response first'; end if;
  if length(p_text) > 2000 then raise exception 'Response is too long (2000 characters max)'; end if;
  update public.plan_checkins set employee_response = trim(p_text), responded_at = now() where id = p_id;
  perform private.notify_admin('plan', 'Employee responded to a check-in', private.emp_label(p.employee_id) || ' responded on ' || p.ref_no || '.', '/admin/employees/' || p.employee_id);
end $$;

create function public.close_plan(p_id uuid, p_outcome text, p_note text, p_new_end date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.performance_plans;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into p from public.performance_plans where id = p_id for update;
  if not found then raise exception 'Plan not found'; end if;
  if p.status not in ('draft', 'active', 'extended') then raise exception 'This plan is already %', p.status; end if;
  if p_outcome not in ('met', 'not_met', 'extended', 'cancelled') then raise exception 'Outcome must be met, not_met, extended or cancelled'; end if;
  if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'An outcome note is required'; end if;
  if p_outcome = 'extended' then
    if p_new_end is null or p_new_end <= p.end_date then raise exception 'Choose a new end date after the current one (%).', p.end_date; end if;
    update public.performance_plans set status = 'extended', end_date = p_new_end, outcome_note = trim(p_note) where id = p_id;
  else
    update public.performance_plans set status = case p_outcome when 'met' then 'completed_met' when 'not_met' then 'completed_not_met' else 'cancelled' end,
      closed_at = now(), outcome_note = trim(p_note) where id = p_id;
  end if;
  if p.status <> 'draft' then
    perform private.notify_employee(p.employee_id, 'plan', 'Update on your plan: ' || p.title,
      p.ref_no || ' status: ' || case p_outcome when 'met' then 'completed - goals met' when 'not_met' then 'completed' when 'extended' then 'extended to ' || to_char(p_new_end, 'FMMon FMDD, YYYY') else 'cancelled' end || '. Open My plan for details.', '/me/plan');
  end if;
end $$;

create function private.checkin_after() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.performance_plans;
begin
  select * into p from public.performance_plans where id = new.plan_id;
  if p.status <> 'draft' then
    perform private.notify_employee(p.employee_id, 'plan', 'New check-in on your plan', 'A check-in was added to ' || p.ref_no || '. You can read it and respond in My plan.', '/me/plan');
  end if;
  return null;
end $$;
create trigger plan_checkins_after after insert on public.plan_checkins for each row execute function private.checkin_after();

-- when attendance probation starts, draft (never auto-issue) an attendance improvement plan for management to review
create function private.probation_draft_plan() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_plan uuid;
begin
  if new.status <> 'active' or exists (select 1 from public.performance_plans where employee_id = new.employee_id and kind = 'attendance' and status in ('draft', 'active', 'extended')) then
    return null;
  end if;
  insert into public.performance_plans(employee_id, kind, title, reason, start_date, end_date, probation_id, auto_created)
  values (new.employee_id, 'attendance', 'Attendance improvement plan',
    'Attendance probation began on ' || to_char(new.start_date, 'FMMon FMDD, YYYY') || coalesce(' after active attendance points reached ' || new.trigger_points, '') || '. This plan sets expectations for the probation period.',
    new.start_date, new.end_date, new.id, true) returning id into v_plan;
  insert into public.plan_goals(plan_id, position, goal, measure) values
    (v_plan, 1, 'No unexcused absences and no no-call/no-shows during the plan period.', 'Zero unexcused absence or no-call/no-show entries'),
    (v_plan, 2, 'Report any absence before your scheduled start time.', 'Absence reported in advance each time'),
    (v_plan, 3, 'Submit an excuse note within 3 working days of any absence.', 'Notes received inside the deadline'),
    (v_plan, 4, 'Attend scheduled check-ins with management.', 'Check-ins attended');
  perform private.notify_admin('plan', 'Draft attendance plan ready for review',
    private.emp_label(new.employee_id) || ' started probation. A draft improvement plan was prepared. Review it, edit the goals, and activate it when ready. It is not visible to the employee until you activate it.', '/admin/employees/' || new.employee_id);
  return null;
end $$;
create trigger probations_draft_plan after insert on public.probations for each row execute function private.probation_draft_plan();

-- ---------- automated reminders (run daily by maintenance) ----------
create table private.reminder_log(key text primary key, sent_at timestamptz not null default now());

create function private.once(p_key text) returns boolean language plpgsql security definer set search_path = '' as $$
declare n int;
begin insert into private.reminder_log(key) values (p_key) on conflict do nothing; get diagnostics n = row_count; return n = 1; end $$;

create function private.send_reminders() returns int language plpgsql security definer set search_path = '' as $$
declare r record; n int := 0; today date := private.today(); d int;
begin
  -- excuse note due today or tomorrow
  for r in select i.id, i.employee_id, i.incident_date, i.note_due_date from public.attendance_incidents i
           where i.status = 'pending_note' and i.note_due_date between today and today + 1 loop
    if private.once('note:' || r.id || ':' || today) then
      perform private.notify_employee(r.employee_id, 'attendance', 'Reminder: excuse note due ' || case when r.note_due_date = today then 'today' else 'tomorrow' end,
        'Upload your note for ' || to_char(r.incident_date, 'FMMon FMDD') || ' by ' || to_char(r.note_due_date, 'FMMon FMDD') || ' or the day is marked unexcused (1 point).', '/me/attendance');
      n := n + 1;
    end if;
  end loop;
  -- signatures waiting 2+ days: remind weekly
  for r in select s.id, s.employee_id, s.ref_no, (today - s.requested_at::date) as age from public.signature_requests s
           where s.status = 'pending' and s.signer_role = 'employee' and s.employee_id is not null and s.requested_at < now() - interval '2 days' loop
    if private.once('sig:' || r.id || ':' || (r.age / 7)) then
      perform private.notify_employee(r.employee_id, 'signature', 'Reminder: a document is waiting for your signature', r.ref_no || ' has been waiting ' || r.age || ' days. Please review and sign, or record that you decline.', '/me/documents');
      n := n + 1;
    end if;
  end loop;
  -- probation ending within 7 days (admin heads-up, once)
  for r in select p.id, p.employee_id, p.end_date from public.probations p where p.status = 'active' and p.end_date between today and today + 7 loop
    if private.once('prob_end:' || r.id) then
      perform private.notify_admin('probation', 'Probation ending soon', private.emp_label(r.employee_id) || ': probation ends ' || to_char(r.end_date, 'FMMon FMDD') || '. Review standing before it closes.', '/admin/employees/' || r.employee_id);
      n := n + 1;
    end if;
  end loop;
  -- plans: ending soon, or issued but not acknowledged after 3 days
  for r in select p.id, p.employee_id, p.ref_no, p.end_date, p.acknowledged_at, p.activated_at from public.performance_plans p where p.status in ('active', 'extended') loop
    if r.end_date between today and today + 7 and private.once('plan_end:' || r.id || ':' || r.end_date) then
      perform private.notify_admin('plan', 'Plan ending soon', private.emp_label(r.employee_id) || ': ' || r.ref_no || ' ends ' || to_char(r.end_date, 'FMMon FMDD') || '. Record an outcome.', '/admin/employees/' || r.employee_id);
      n := n + 1;
    end if;
    if r.acknowledged_at is null and r.activated_at < now() - interval '3 days' and private.once('plan_ack:' || r.id) then
      perform private.notify_employee(r.employee_id, 'plan', 'Reminder: please review your plan', r.ref_no || ' is waiting for you to review and acknowledge receipt.', '/me/plan');
      n := n + 1;
    end if;
  end loop;
  delete from private.reminder_log where sent_at < now() - interval '120 days';
  return n;
end $$;

create or replace function private.run_maintenance() returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; b int; c int; d int; m int; rm int;
begin
  a := private.convert_expired_pending(); b := private.close_finished_probations();
  c := private.rebuild_calendar(); d := private.sync_makeups(); m := private.makeup_autofill(); rm := private.send_reminders();
  return jsonb_build_object('converted_absences', a, 'closed_probations', b, 'calendar_rows', c, 'new_makeups', d, 'autofilled_makeups', m, 'reminders', rm);
end $$;

-- ---------- grants ----------
do $$
declare f text;
begin
  foreach f in array array['decline_signature(uuid,text)', 'activate_plan(uuid)', 'acknowledge_plan(uuid)', 'respond_checkin(uuid,text)', 'close_plan(uuid,text,text,date)']
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- Shuda HR platform: email notifications via Resend (010)
-- Run AFTER 009. The database sends mail itself (pg_net -> Resend REST API) every minute from a durable outbox.
-- The Resend API key is stored in Supabase Vault (never in the app, Vercel, or this repo).
-- Email stays OFF (policy_settings.email_enabled = false) until you turn it on in Settings.

create extension if not exists pg_net;

alter table public.policy_settings
  add column email_enabled boolean not null default false,
  add column email_from text not null default 'Shuda HR <onboarding@resend.dev>' check (length(email_from) between 5 and 200),
  add column email_reply_to text check (email_reply_to is null or length(email_reply_to) <= 200),
  add column app_url text not null default 'https://shuda-hr.vercel.app' check (app_url ~ '^https://[^\s]+$'),
  add column email_admin_alerts boolean not null default true;

create table private.email_outbox(
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  notification_id uuid,
  kind text not null,
  to_email text not null,
  to_name text,
  subject text not null,
  text_body text not null,
  html_body text not null,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  request_id bigint,
  last_error text,
  sent_at timestamptz,
  sending_since timestamptz
);
create index email_outbox_status_idx on private.email_outbox(status, created_at);

create function private.esc(p text) returns text language sql immutable set search_path = '' as $$
  select replace(replace(replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;')
$$;

-- build + queue one email
create function private.queue_email(p_notification uuid, p_kind text, p_to text, p_name text, p_subject text, p_body text, p_link text) returns void
language plpgsql security definer set search_path = '' as $$
declare ps public.policy_settings; url text; txt text; html text;
begin
  select * into ps from public.policy_settings where id = 1;
  if p_to is null or position('@' in p_to) = 0 then
    insert into private.email_outbox(notification_id, kind, to_email, subject, text_body, html_body, status, last_error)
    values (p_notification, p_kind, coalesce(p_to, ''), left(p_subject, 200), '', '', 'skipped', 'no email address on file');
    return;
  end if;
  url := rtrim(ps.app_url, '/') || coalesce(p_link, '/');
  txt := coalesce(p_body, '') || E'\n\nOpen: ' || url || E'\n\n-- Shuda Enterprises LLC. This is an automated message. Do not reply with personal or medical details.';
  html := '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0b1220">'
    || '<div style="font-size:12px;letter-spacing:.08em;color:#64748b;font-weight:700">SHUDA ENTERPRISES LLC</div>'
    || '<h2 style="margin:8px 0 12px;font-size:20px">' || private.esc(p_subject) || '</h2>'
    || case when coalesce(p_body, '') <> '' then '<p style="font-size:15px;line-height:1.5;white-space:pre-line">' || private.esc(p_body) || '</p>' else '' end
    || '<p style="margin:20px 0"><a href="' || private.esc(url) || '" style="background:#0b1220;color:#fff;padding:11px 18px;border-radius:8px;text-decoration:none;font-weight:700">Open Shuda HR</a></p>'
    || '<p style="font-size:12px;color:#64748b">This is an automated message. Do not reply with personal or medical details. Sign in to see full information.</p></div>';
  insert into private.email_outbox(notification_id, kind, to_email, to_name, subject, text_body, html_body)
  values (p_notification, p_kind, lower(trim(p_to)), p_name, left(p_subject, 200), txt, html);
end $$;

-- every in-app notification can also become an email. Failures here must never block the HR action that caused it.
create function private.enqueue_email() returns trigger language plpgsql security definer set search_path = '' as $$
declare ps public.policy_settings; e public.employees; v_to text; a record; sensitive boolean;
begin
  select * into ps from public.policy_settings where id = 1;
  if not ps.email_enabled then return null; end if;
  sensitive := new.kind in ('discipline', 'probation', 'plan', 'signature', 'appeal', 'document', 'form');
  if new.audience = 'employee' and new.employee_id is not null then
    select * into e from public.employees where id = new.employee_id;
    v_to := coalesce(e.email, (select u.email from auth.users u where u.id = e.user_id));
    if sensitive then
      perform private.queue_email(new.id, new.kind, v_to, e.first_name, 'You have a new notice in Shuda HR', 'Please sign in to view the details.', new.link);
    else
      perform private.queue_email(new.id, new.kind, v_to, e.first_name, new.title, new.body, new.link);
    end if;
  elsif new.audience = 'admin' and ps.email_admin_alerts then
    for a in select u.email from public.app_users au join auth.users u on u.id = au.user_id where au.role = 'admin' and u.email is not null loop
      perform private.queue_email(new.id, new.kind, a.email, null, new.title, new.body, new.link);
    end loop;
  end if;
  return null;
exception when others then
  return null;
end $$;
create trigger notifications_email after insert on public.notifications for each row execute function private.enqueue_email();

-- settle in-flight sends, then send queued ones. p_force lets the admin "send test" work before email is switched on.
create function private.flush_emails(p_force boolean default false) returns jsonb language plpgsql security definer set search_path = '' as $$
declare ps public.policy_settings; key text; r record; rid bigint; resp record; sent int := 0; settled int := 0; failed int := 0;
begin
  select * into ps from public.policy_settings where id = 1;
  if not (ps.email_enabled or p_force) then return jsonb_build_object('skipped', 'email disabled'); end if;
  if not exists (select 1 from private.email_outbox where status in ('queued', 'sending')) then return jsonb_build_object('idle', true); end if;
  select ds.decrypted_secret into key from vault.decrypted_secrets ds where ds.name = 'resend_api_key' limit 1;
  if key is null or length(key) < 10 then return jsonb_build_object('skipped', 'no resend_api_key in vault'); end if;

  -- 1) settle sends already handed to pg_net
  for r in select id, request_id, attempts, sending_since from private.email_outbox where status = 'sending' loop
    select h.status_code, h.error_msg, h.timed_out, left(h.content, 300) as content into resp from net._http_response h where h.id = r.request_id;
    if found then
      if resp.status_code between 200 and 299 then
        update private.email_outbox set status = 'sent', sent_at = now(), last_error = null where id = r.id; settled := settled + 1;
      elsif resp.status_code is null or resp.status_code = 429 or resp.status_code >= 500 then
        update private.email_outbox set status = case when r.attempts >= 5 then 'failed' else 'queued' end,
          last_error = left(coalesce(resp.error_msg, 'HTTP ' || coalesce(resp.status_code::text, 'timeout')) || ' ' || coalesce(resp.content, ''), 400) where id = r.id;
        if r.attempts >= 5 then failed := failed + 1; end if;
      else
        update private.email_outbox set status = 'failed', last_error = left('HTTP ' || resp.status_code || ' ' || coalesce(resp.content, ''), 400) where id = r.id; failed := failed + 1;
      end if;
    elsif r.sending_since < now() - interval '15 minutes' then
      update private.email_outbox set status = case when r.attempts >= 5 then 'failed' else 'queued' end, last_error = 'no response from mail service' where id = r.id;
    end if;
  end loop;

  -- 2) hand queued mail to pg_net (small batches keep us under provider rate limits)
  for r in select * from private.email_outbox where status = 'queued' and attempts < 5
                  and (attempts = 0 or sending_since < now() - attempts * interval '5 minutes')  -- linear back-off between retries
                order by created_at limit 10 for update skip locked loop
    rid := net.http_post(
      url := 'https://api.resend.com/emails',
      headers := jsonb_build_object('Authorization', 'Bearer ' || key, 'Content-Type', 'application/json', 'Idempotency-Key', r.id::text),
      body := jsonb_strip_nulls(jsonb_build_object('from', ps.email_from, 'to', jsonb_build_array(r.to_email), 'subject', r.subject,
                'text', r.text_body, 'html', r.html_body, 'reply_to', ps.email_reply_to)));
    update private.email_outbox set status = 'sending', request_id = rid, attempts = attempts + 1, sending_since = now() where id = r.id;
    sent := sent + 1;
  end loop;
  return jsonb_build_object('handed_off', sent, 'confirmed_sent', settled, 'failed', failed);
end $$;

-- ---------- admin RPCs ----------
create function public.email_status() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare ps public.policy_settings;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select * into ps from public.policy_settings where id = 1;
  return jsonb_build_object(
    'enabled', ps.email_enabled,
    'key_present', exists (select 1 from vault.decrypted_secrets ds where ds.name = 'resend_api_key' and length(ds.decrypted_secret) >= 10),
    'queued', (select count(*) from private.email_outbox where status = 'queued'),
    'sending', (select count(*) from private.email_outbox where status = 'sending'),
    'sent_24h', (select count(*) from private.email_outbox where status = 'sent' and sent_at > now() - interval '24 hours'),
    'failed', (select count(*) from private.email_outbox where status = 'failed'),
    'skipped_24h', (select count(*) from private.email_outbox where status = 'skipped' and created_at > now() - interval '24 hours'),
    'recent_problems', coalesce((select jsonb_agg(x) from (select o.created_at, o.kind, o.to_email, o.status, o.last_error from private.email_outbox o
                          where o.status in ('failed', 'skipped') order by o.created_at desc limit 10) x), '[]'::jsonb));
end $$;

create function public.email_send_test() returns text language plpgsql security definer set search_path = '' as $$
declare v_to text; res jsonb;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  select u.email into v_to from auth.users u where u.id = auth.uid();
  if v_to is null then raise exception 'Your account has no email address'; end if;
  if not exists (select 1 from vault.decrypted_secrets ds where ds.name = 'resend_api_key' and length(ds.decrypted_secret) >= 10) then
    raise exception 'No Resend API key is stored yet. Follow docs/EMAIL-SETUP.md step 3.';
  end if;
  perform private.queue_email(null, 'test', v_to, null, 'Shuda HR test email', 'If you can read this, email notifications are working.', '/admin/settings');
  res := private.flush_emails(true);
  return 'Test email queued to ' || v_to || '. Check your inbox (and spam) within a minute. Status: ' || res::text;
end $$;

create function public.email_retry_failed() returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not private.is_admin() then raise exception 'admins only'; end if;
  update private.email_outbox set status = 'queued', attempts = 0, last_error = null where status = 'failed'; get diagnostics n = row_count;
  return n;
end $$;

do $$
declare f text;
begin
  foreach f in array array['email_status()', 'email_send_test()', 'email_retry_failed()']
  loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------- maintenance + schedule ----------
create or replace function private.run_maintenance() returns jsonb language plpgsql security definer set search_path = '' as $$
declare a int; b int; c int; d int; m int; rm int; pruned int;
begin
  a := private.convert_expired_pending(); b := private.close_finished_probations();
  c := private.rebuild_calendar(); d := private.sync_makeups(); m := private.makeup_autofill(); rm := private.send_reminders();
  delete from private.email_outbox where status in ('sent', 'skipped') and created_at < now() - interval '30 days'; get diagnostics pruned = row_count;
  return jsonb_build_object('converted_absences', a, 'closed_probations', b, 'calendar_rows', c, 'new_makeups', d, 'autofilled_makeups', m, 'reminders', rm, 'pruned_emails', pruned);
end $$;

select cron.schedule('shuda-hr-email', '* * * * *', 'select private.flush_emails()');

-- Shuda HR platform: optional "sign before continuing" gate (011). Run AFTER 010. Safe to run once.
-- Policy choice, OFF by default. When on, an employee with a pending signature request is sent to it
-- before using most pages. Notices, appeals, documents and attendance notes stay reachable so rights and deadlines are not blocked.
alter table public.policy_settings add column signature_gate_enabled boolean not null default false;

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
