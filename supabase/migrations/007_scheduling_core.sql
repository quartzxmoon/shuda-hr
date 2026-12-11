-- Shuda HR platform: scheduling core, phase 1 (007)
-- closure rules (partial days + recurrence), generated calendar, shifts, publications, make-up obligations

-- ---------- policy additions ----------
alter table public.policy_settings
  add column weekly_target_hours numeric(5,2) not null default 40 check (weekly_target_hours between 1 and 80),
  add column ot_threshold_hours numeric(5,2) not null default 40 check (ot_threshold_hours between 1 and 80),
  add column daily_high_hours numeric(4,2) not null default 12 check (daily_high_hours between 4 and 24),
  add column weekly_high_hours numeric(5,2) not null default 50 check (weekly_high_hours between 20 and 100),
  add column min_rest_hours numeric(4,2) not null default 10 check (min_rest_hours between 0 and 24),
  add column max_consecutive_days int not null default 6 check (max_consecutive_days between 1 and 14),
  add column max_daily_hours numeric(4,2) not null default 10 check (max_daily_hours between 4 and 24),
  add column default_shift_start time not null default '09:00',
  add column default_break_minutes int not null default 30 check (default_break_minutes between 0 and 120),
  add column sat_max_reps int not null default 2 check (sat_max_reps >= 0),
  add column sat_max_leads int not null default 1 check (sat_max_leads >= 0),
  add column sat_max_managers int not null default 0 check (sat_max_managers >= 0),
  add column makeup_alert_lead_days int not null default 28 check (makeup_alert_lead_days between 7 and 120),
  add column makeup_notice_days int not null default 7 check (makeup_notice_days between 0 and 30),
  add column makeup_default_option text not null default 'extend' check (makeup_default_option in ('extend', 'spread', 'saturday')),
  add column makeup_extend_hours numeric(3,1) not null default 2 check (makeup_extend_hours between 0.5 and 4),
  add column salaried_ot_pay_enabled boolean not null default false,
  add column ot_multiplier numeric(3,2) not null default 1.5 check (ot_multiplier >= 1);

-- ---------- employee scheduling attributes ----------
alter table public.employees
  add column schedule_role text not null default 'rep' check (schedule_role in ('rep', 'team_lead', 'supervisor', 'manager')),
  add column std_start time,
  add column std_days int[] not null default '{1,2,3,4,5}' check (std_days <@ array[1,2,3,4,5,6,7]),
  add column target_hours numeric(5,2) check (target_hours is null or (target_hours >= 0 and target_hours <= 80)),
  add column flsa_status text not null default 'unreviewed' check (flsa_status in ('unreviewed', 'nonexempt', 'exempt')),
  add column ot_pay_eligible boolean not null default false;

-- ---------- closure rules ----------
create table public.closure_rules(
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  category text not null default 'company_day' check (category in ('holiday', 'company_day', 'custom')),
  rule_type text not null check (rule_type in ('one_time', 'annual', 'cadence', 'easter_offset')),
  one_date date,
  month int check (month between 1 and 12),
  day int check (day between 1 and 31),
  weekday int check (weekday between 1 and 7),
  every_n_weeks int check (every_n_weeks between 1 and 52),
  anchor_date date,
  easter_offset int check (easter_offset between -60 and 60),
  valid_from date,
  valid_to date,
  skip_dates date[] not null default '{}',
  open_hours numeric(4,2) not null default 0 check (open_hours >= 0 and open_hours < 24),
  open_start time,
  makeup_required boolean not null default false,
  applies_to text not null default 'all' check (applies_to in ('all', 'hourly', 'salary')),
  active boolean not null default true,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (valid_to is null or valid_from is null or valid_to >= valid_from),
  check ((rule_type = 'one_time' and one_date is not null)
      or (rule_type = 'annual' and month is not null and day is not null)
      or (rule_type = 'cadence' and weekday is not null and every_n_weeks is not null and anchor_date is not null)
      or (rule_type = 'easter_offset' and easter_offset is not null))
);
create trigger closure_rules_touch before update on public.closure_rules for each row execute function private.touch_updated_at();

-- generated, one row per (day, rule). Rebuilt from closure_rules; never edited by hand.
create table public.calendar_days(
  day date not null,
  rule_id uuid not null references public.closure_rules(id) on delete cascade,
  name text not null,
  category text not null,
  open_hours numeric(4,2) not null,
  open_start time,
  makeup_required boolean not null,
  applies_to text not null,
  primary key (day, rule_id)
);
create index calendar_days_day_idx on public.calendar_days(day);

-- ---------- make-up obligations ----------
create table public.makeup_obligations(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('MKP'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  closure_date date not null,
  closure_name text not null,
  hours_owed numeric(5,2) not null check (hours_owed > 0),
  window_start date not null,
  window_end date not null,
  autofill_on date not null,
  status text not null default 'open' check (status in ('open', 'employee_proposed', 'planned', 'needs_attention', 'waived', 'cancelled')),
  proposed_option text,
  planned_option text,
  planned_by text check (planned_by in ('owner', 'employee_approved', 'auto_employee_choice', 'auto_fill')),
  planned_at timestamptz,
  admin_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (employee_id, closure_date)
);
create index makeup_status_idx on public.makeup_obligations(status, autofill_on);
create trigger makeup_touch before update on public.makeup_obligations for each row execute function private.touch_updated_at();

-- ---------- shifts ----------
create table public.shifts(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  shift_date date not null,
  start_time time not null,
  end_time time not null,
  break_minutes int not null default 0 check (break_minutes between 0 and 240),
  hours numeric(5,2) generated always as (round((extract(epoch from (end_time - start_time)) / 3600.0 - break_minutes / 60.0)::numeric, 2)) stored,
  kind text not null default 'regular' check (kind in ('regular', 'extra', 'makeup')),
  status text not null default 'draft' check (status in ('draft', 'published')),
  published_at timestamptz,
  makeup_id uuid references public.makeup_obligations(id) on delete set null,
  note text,
  override_reason text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_time > start_time),
  check (extract(epoch from (end_time - start_time)) / 60.0 > break_minutes)
);
create index shifts_emp_date_idx on public.shifts(employee_id, shift_date);
create index shifts_date_idx on public.shifts(shift_date);

create table public.schedule_publications(
  id uuid primary key default gen_random_uuid(),
  range_start date not null,
  range_end date not null,
  shift_count int not null,
  employee_count int not null,
  note text,
  published_by uuid,
  published_at timestamptz not null default now(),
  check (range_end >= range_start)
);

-- ---------- RLS ----------
alter table public.closure_rules enable row level security;
alter table public.calendar_days enable row level security;
alter table public.makeup_obligations enable row level security;
alter table public.shifts enable row level security;
alter table public.schedule_publications enable row level security;

create function private.cal_visible(p_applies text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_admin() or p_applies = 'all' or exists (
    select 1 from public.employees e where e.user_id = auth.uid()
      and ((p_applies = 'hourly' and e.pay_type = 'hourly') or (p_applies = 'salary' and e.pay_type = 'salary')))
$$;

create policy cr_all on public.closure_rules for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy cd_sel on public.calendar_days for select to authenticated using ((select private.cal_visible(applies_to)));
create policy mk_sel on public.makeup_obligations for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy sh_sel on public.shifts for select to authenticated using ((select private.is_admin()) or (employee_id = (select private.my_employee_id()) and status = 'published'));
create policy sh_ins on public.shifts for insert to authenticated with check ((select private.is_admin()));
create policy sh_upd on public.shifts for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy sh_del on public.shifts for delete to authenticated using ((select private.is_admin()));
create policy sp_sel on public.schedule_publications for select to authenticated using ((select private.is_admin()));

-- generated columns cannot be written
revoke insert, update on public.calendar_days from authenticated;
revoke insert, update, delete on public.makeup_obligations from authenticated;
revoke insert, update, delete on public.schedule_publications from authenticated;

-- audit trail on the human-edited scheduling tables
do $$
declare t text;
begin
  foreach t in array array['closure_rules', 'shifts', 'makeup_obligations', 'schedule_publications']
  loop
    execute format('create trigger audit_%1$s after insert or update or delete on public.%1$s for each row execute function private.audit_trigger()', t);
  end loop;
end $$;
