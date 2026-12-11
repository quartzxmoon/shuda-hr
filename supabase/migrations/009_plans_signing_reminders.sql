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
