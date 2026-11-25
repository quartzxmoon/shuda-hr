-- Shuda HR platform: core schema (001)
create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;
create extension if not exists pgcrypto with schema extensions;

-- ---------- helpers ----------
create table private.ref_counters(prefix text not null, yr int not null default 0, n int not null default 0, primary key(prefix, yr));

create function private.today() returns date language sql stable as
$$ select (now() at time zone 'America/New_York')::date $$;

create function private.next_ref(p_prefix text, p_with_year boolean default true) returns text
language plpgsql security definer set search_path = '' as $$
declare y int := case when p_with_year then extract(year from private.today())::int else 0 end; v int;
begin
  insert into private.ref_counters(prefix, yr, n) values (p_prefix, y, 1)
  on conflict (prefix, yr) do update set n = private.ref_counters.n + 1 returning n into v;
  return p_prefix || '-' || case when p_with_year then y::text || '-' else '' end
         || lpad(v::text, case when p_with_year then 6 else 4 end, '0');
end $$;

create function private.gen_code(n int) returns text language plpgsql volatile
set search_path = '' as $$
declare alphabet text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; b bytea := extensions.gen_random_bytes(n); out text := ''; i int;
begin
  for i in 0..n-1 loop out := out || substr(alphabet, 1 + (get_byte(b, i) % length(alphabet)), 1); end loop;
  return out;
end $$;

create function private.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end $$;

-- ---------- policy + calendar ----------
create table public.policy_settings(
  id int primary key default 1 check (id = 1),
  company_name text not null default 'Shuda Enterprises LLC',
  points_expire_months int not null default 6 check (points_expire_months between 1 and 36),
  yellow_min numeric(4,2) not null default 1.0 check (yellow_min > 0),
  red_min numeric(4,2) not null default 2.0,
  probation_trigger_points numeric(4,2) not null default 2.0 check (probation_trigger_points > 0),
  probation_months int not null default 6 check (probation_months between 1 and 24),
  note_deadline_working_days int not null default 3 check (note_deadline_working_days between 1 and 30),
  standard_day_hours numeric(4,2) not null default 8 check (standard_day_hours > 0 and standard_day_hours <= 24),
  updated_at timestamptz not null default now(),
  updated_by uuid,
  check (red_min > yellow_min)
);
insert into public.policy_settings default values;

create table public.holidays(day date primary key, name text not null);

-- ---------- identity ----------
create table public.employees(
  id uuid primary key default gen_random_uuid(),
  emp_no text unique not null default private.next_ref('EMP', false),
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text not null check (length(trim(last_name)) > 0),
  email text,
  phone text,
  position text,
  department text,
  worker_type text not null default 'w2' check (worker_type in ('w2','1099')),
  pay_type text not null default 'hourly' check (pay_type in ('hourly','salary')),
  hire_date date,
  status text not null default 'active' check (status in ('active','on_leave','inactive','terminated')),
  termination_date date,
  scheduled_day_hours numeric(4,2),
  user_id uuid unique references auth.users(id) on delete set null,
  invite_code text unique,
  invite_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index employees_email_uq on public.employees (lower(email)) where email is not null;

create table public.app_users(
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null check (role in ('admin','employee')),
  created_at timestamptz not null default now()
);

create table private.bootstrap_secret(id int primary key default 1 check (id = 1), code_hash text not null, used_at timestamptz);

create table public.employee_admin_notes(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  note text not null,
  created_by uuid,
  created_at timestamptz not null default now()
);

-- ---------- code system ----------
create table public.action_codes(
  code text primary key,
  label text not null,
  kind text not null check (kind in ('attendance','leave','discipline','probation')),
  default_points numeric(4,2) not null default 0 check (default_points >= 0),
  leave_type text check (leave_type in ('pto','vacation','sick','other_excused')),
  requires_note boolean not null default false,
  active boolean not null default true,
  sort int not null default 0
);
insert into public.action_codes(code, label, kind, default_points, leave_type, requires_note, sort) values
 ('TRD-01','Tardy (late arrival)','attendance',0.5,null,false,10),
 ('EOD-01','Early departure','attendance',0.5,null,false,20),
 ('ABS-UNX','Unexcused absence (full day)','attendance',1,null,false,30),
 ('NCNS-01','No call / no show','attendance',2,null,false,40),
 ('ABS-PND','Absence - awaiting excuse note','attendance',0,null,true,50),
 ('PTO-01','Paid time off taken','leave',0,'pto',false,60),
 ('VAC-01','Vacation taken','leave',0,'vacation',false,70),
 ('SCK-01','Sick time taken','leave',0,'sick',false,80),
 ('EXC-01','Other excused absence (bereavement, jury duty, etc.)','leave',0,'other_excused',false,90),
 ('VWN-01','Verbal warning','discipline',0,null,false,100),
 ('WWN-01','Written warning (write-up)','discipline',0,null,false,110),
 ('FWN-01','Final written warning','discipline',0,null,false,120),
 ('SUS-01','Suspension','discipline',0,null,false,130),
 ('TRM-01','Termination','discipline',0,null,false,140),
 ('PRB-01','Probation started','probation',0,null,false,150),
 ('PRB-02','Probation completed','probation',0,null,false,160);

-- ---------- attendance ----------
create table public.attendance_incidents(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('ATT'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  incident_date date not null,
  code text not null references public.action_codes(code),
  points numeric(4,2),
  hours numeric(5,2),
  status text check (status in ('pending_note','note_submitted','excused','assessed','voided')),
  note_due_date date,
  points_expire_on date,
  during_probation boolean not null default false,
  probation_id uuid,
  source text not null default 'admin' check (source in ('admin','employee','system')),
  notes text,
  created_by uuid,
  converted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.attendance_incidents(employee_id, incident_date);
create index on public.attendance_incidents(status);

create table public.leave_entries(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  leave_type text not null check (leave_type in ('pto','vacation','sick','other_excused')),
  entry_date date not null,
  hours numeric(6,2) not null check (hours <> 0),
  kind text not null check (kind in ('allotment','used','adjustment')),
  request_id uuid,
  note text,
  created_by uuid,
  created_at timestamptz not null default now()
);
create index on public.leave_entries(employee_id, leave_type);

create table public.time_off_requests(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('TOR'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  leave_type text not null check (leave_type in ('pto','vacation','sick','other_excused')),
  start_date date not null,
  end_date date not null,
  hours numeric(6,2) not null check (hours > 0),
  reason text,
  status text not null default 'pending' check (status in ('pending','approved','denied','cancelled')),
  decided_by uuid,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.absence_notes(
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references public.attendance_incidents(id) on delete cascade,
  employee_id uuid not null references public.employees(id) on delete cascade,
  storage_path text not null,
  file_name text not null,
  comment text,
  submitted_at timestamptz not null default now(),
  late boolean not null default false,
  review_status text not null default 'pending' check (review_status in ('pending','accepted','rejected')),
  reviewed_by uuid,
  reviewed_at timestamptz,
  review_comment text
);

create table public.time_entries(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  clock_in timestamptz not null,
  clock_out timestamptz,
  source text not null default 'clock' check (source in ('clock','manual')),
  note text,
  edited_by uuid,
  edited_at timestamptz,
  created_at timestamptz not null default now(),
  check (clock_out is null or clock_out > clock_in)
);
create unique index time_entries_one_open on public.time_entries(employee_id) where clock_out is null;

-- ---------- probation + discipline ----------
create table public.probations(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('PRB'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  status text not null default 'active' check (status in ('active','completed','cancelled')),
  trigger_points numeric(4,2),
  trigger_incident_id uuid,
  notes text,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  check (end_date > start_date)
);
create unique index probations_one_active on public.probations(employee_id) where status = 'active';
alter table public.attendance_incidents add foreign key (probation_id) references public.probations(id) on delete set null;

create table public.discipline_actions(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('DSC'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  code text not null references public.action_codes(code),
  action_date date not null default private.today(),
  summary text not null,
  details text,
  related_incident_id uuid references public.attendance_incidents(id) on delete set null,
  probation_id uuid references public.probations(id) on delete set null,
  status text not null default 'issued' check (status in ('issued','appealed','rescinded')),
  visible_to_employee boolean not null default true,
  issued_by uuid,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- documents, forms, signatures, appeals ----------
create table public.documents(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid references public.employees(id) on delete cascade,
  category text not null check (category in ('identity_i9','tax_forms','offer_employment','policy_agreement','discipline','medical_leave','excuse_note','payroll','training','performance','letter','termination','other')),
  title text not null,
  file_name text not null,
  storage_path text unique not null,
  mime_type text,
  size_bytes bigint,
  visible_to_employee boolean not null default false,
  retention_until date,
  notes text,
  uploaded_by uuid,
  uploaded_at timestamptz not null default now()
);
create index on public.documents(employee_id, category);

create table public.letter_templates(
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  category text not null default 'letter',
  body_html text not null,
  requires_signature boolean not null default false,
  active boolean not null default true,
  updated_at timestamptz not null default now()
);

create table public.form_requests(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('REQ'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  form_type text not null check (form_type in ('work_verification','income_verification','direct_deposit_setup','tax_forms','pto_policy','reference_letter','other')),
  details text,
  status text not null default 'open' check (status in ('open','in_progress','fulfilled','declined')),
  fulfilled_document_id uuid references public.documents(id) on delete set null,
  admin_response text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.signature_requests(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('SIG'),
  document_id uuid not null references public.documents(id) on delete cascade,
  employee_id uuid references public.employees(id) on delete cascade,
  signer_role text not null check (signer_role in ('employee','admin')),
  message text,
  status text not null default 'pending' check (status in ('pending','signed','declined','void')),
  requested_at timestamptz not null default now(),
  signed_at timestamptz,
  signer_user_id uuid,
  typed_name text,
  signature_data text,
  consent_text text,
  signer_ip text,
  signer_agent text,
  doc_sha256 text
);

create table public.appeals(
  id uuid primary key default gen_random_uuid(),
  ref_no text unique not null default private.next_ref('APL'),
  employee_id uuid not null references public.employees(id) on delete cascade,
  target_type text not null check (target_type in ('attendance_incident','discipline_action','probation','other')),
  target_id uuid,
  reason text not null check (length(trim(reason)) >= 10),
  filed_via text not null default 'portal' check (filed_via in ('portal','jobot')),
  status text not null default 'open' check (status in ('open','approved','denied','withdrawn')),
  admin_response text,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- notifications, audit, JOBot ----------
create table public.notifications(
  id uuid primary key default gen_random_uuid(),
  audience text not null check (audience in ('admin','employee')),
  employee_id uuid references public.employees(id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  link text,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  check (audience = 'admin' or employee_id is not null)
);
create index on public.notifications(audience, read_at);

create table public.audit_log(
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  action text not null,
  table_name text not null,
  row_id text,
  old_row jsonb,
  new_row jsonb
);
create index on public.audit_log(table_name, at desc);

create table public.jobot_messages(
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.employees(id) on delete cascade,
  role text not null check (role in ('user','assistant')),
  content text not null,
  created_at timestamptz not null default now()
);
create index on public.jobot_messages(employee_id, created_at);
