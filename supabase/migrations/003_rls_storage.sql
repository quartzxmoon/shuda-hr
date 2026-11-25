-- Shuda HR platform: row level security + storage (003)

-- lock down anon completely, trim authenticated
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on functions from anon;
revoke truncate, references, trigger on all tables in schema public from authenticated;

-- helper: does the caller own the appeal target
create function private.owns_target(p_type text, p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case
    when p_id is null then p_type in ('other', 'probation')
    when p_type = 'attendance_incident' then exists (select 1 from public.attendance_incidents where id = p_id and employee_id = private.my_employee_id())
    when p_type = 'discipline_action' then exists (select 1 from public.discipline_actions where id = p_id and employee_id = private.my_employee_id() and visible_to_employee)
    when p_type = 'probation' then exists (select 1 from public.probations where id = p_id and employee_id = private.my_employee_id())
    else false end
$$;

do $$
declare t text;
begin
  foreach t in array array['policy_settings','holidays','employees','app_users','employee_admin_notes','action_codes','attendance_incidents',
    'leave_entries','time_off_requests','absence_notes','time_entries','probations','discipline_actions','documents','letter_templates',
    'form_requests','signature_requests','appeals','notifications','audit_log','jobot_messages']
  loop execute format('alter table public.%I enable row level security', t); end loop;
end $$;

-- reference data
create policy ps_sel on public.policy_settings for select to authenticated using (true);
create policy ps_upd on public.policy_settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy hol_sel on public.holidays for select to authenticated using (true);
create policy hol_all on public.holidays for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy ac_sel on public.action_codes for select to authenticated using (true);
create policy ac_all on public.action_codes for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- people
create policy emp_sel on public.employees for select to authenticated using ((select private.is_admin()) or user_id = (select auth.uid()));
create policy emp_ins on public.employees for insert to authenticated with check ((select private.is_admin()));
create policy emp_upd on public.employees for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy au_sel on public.app_users for select to authenticated using ((select private.is_admin()) or user_id = (select auth.uid()));
create policy au_upd on public.app_users for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy note_all on public.employee_admin_notes for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- attendance and leave (employees read own, admin writes; employees act through RPCs)
create policy inc_sel on public.attendance_incidents for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy inc_ins on public.attendance_incidents for insert to authenticated with check ((select private.is_admin()));
create policy inc_upd on public.attendance_incidents for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy lv_sel on public.leave_entries for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy lv_ins on public.leave_entries for insert to authenticated with check ((select private.is_admin()));
create policy lv_upd on public.leave_entries for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy te_sel on public.time_entries for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy te_ins on public.time_entries for insert to authenticated with check ((select private.is_admin()));
create policy te_upd on public.time_entries for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy pr_sel on public.probations for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy pr_ins on public.probations for insert to authenticated with check ((select private.is_admin()));
create policy pr_upd on public.probations for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy dsc_sel on public.discipline_actions for select to authenticated using ((select private.is_admin()) or (employee_id = (select private.my_employee_id()) and visible_to_employee));
create policy dsc_ins on public.discipline_actions for insert to authenticated with check ((select private.is_admin()));
create policy dsc_upd on public.discipline_actions for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- employee-submitted records
create policy tor_sel on public.time_off_requests for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy tor_ins on public.time_off_requests for insert to authenticated with check (
  (select private.is_admin()) or (employee_id = (select private.my_employee_id()) and status = 'pending'));
create policy tor_upd on public.time_off_requests for update to authenticated
  using ((select private.is_admin()) or (employee_id = (select private.my_employee_id()) and status = 'pending'))
  with check ((select private.is_admin()) or (employee_id = (select private.my_employee_id()) and status = 'cancelled'));
create policy abn_sel on public.absence_notes for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy abn_ins on public.absence_notes for insert to authenticated with check (
  (select private.is_admin()) or (employee_id = (select private.my_employee_id()) and review_status = 'pending'
    and storage_path like (select private.my_employee_id())::text || '/%'));
create policy frq_sel on public.form_requests for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy frq_ins on public.form_requests for insert to authenticated with check (
  (select private.is_admin()) or (employee_id = (select private.my_employee_id()) and status = 'open'));
create policy frq_upd on public.form_requests for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy apl_sel on public.appeals for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy apl_ins on public.appeals for insert to authenticated with check (
  (select private.is_admin()) or (employee_id = (select private.my_employee_id()) and status = 'open' and private.owns_target(target_type, target_id)));
create policy apl_upd on public.appeals for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy jb_sel on public.jobot_messages for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy jb_ins on public.jobot_messages for insert to authenticated with check (employee_id = (select private.my_employee_id()));

-- column-level insert grants so employees cannot set ref numbers, status or decision fields
revoke insert on public.time_off_requests, public.absence_notes, public.form_requests, public.appeals, public.jobot_messages from authenticated;
grant insert (employee_id, leave_type, start_date, end_date, hours, reason) on public.time_off_requests to authenticated;
grant insert (incident_id, employee_id, storage_path, file_name, comment) on public.absence_notes to authenticated;
grant insert (employee_id, form_type, details) on public.form_requests to authenticated;
grant insert (employee_id, target_type, target_id, reason, filed_via) on public.appeals to authenticated;
grant insert (employee_id, role, content) on public.jobot_messages to authenticated;

-- documents, templates, signatures
create policy doc_sel on public.documents for select to authenticated using ((select private.is_admin()) or (employee_id = (select private.my_employee_id()) and visible_to_employee));
create policy doc_all on public.documents for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy lt_all on public.letter_templates for all to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
create policy sig_sel on public.signature_requests for select to authenticated using ((select private.is_admin()) or employee_id = (select private.my_employee_id()));
create policy sig_ins on public.signature_requests for insert to authenticated with check ((select private.is_admin()));
create policy sig_upd on public.signature_requests for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- notifications + audit
create policy nt_sel on public.notifications for select to authenticated using (
  ((select private.is_admin()) and audience = 'admin') or (audience = 'employee' and employee_id = (select private.my_employee_id())));
create policy nt_upd on public.notifications for update to authenticated
  using (((select private.is_admin()) and audience = 'admin') or (audience = 'employee' and employee_id = (select private.my_employee_id())))
  with check (((select private.is_admin()) and audience = 'admin') or (audience = 'employee' and employee_id = (select private.my_employee_id())));
revoke update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;
create policy aud_sel on public.audit_log for select to authenticated using ((select private.is_admin()));

grant select on public.employee_standing to authenticated;

-- storage
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
 ('employee-docs', 'employee-docs', false, 15728640, array['application/pdf','image/png','image/jpeg','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain']),
 ('absence-notes', 'absence-notes', false, 10485760, array['application/pdf','image/png','image/jpeg','image/heic'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create policy "docs admin all" on storage.objects for all to authenticated
  using (bucket_id = 'employee-docs' and (select private.is_admin())) with check (bucket_id = 'employee-docs' and (select private.is_admin()));
create policy "docs employee read visible" on storage.objects for select to authenticated using (
  bucket_id = 'employee-docs' and exists (select 1 from public.documents d where d.storage_path = storage.objects.name
    and d.employee_id = (select private.my_employee_id()) and d.visible_to_employee));
create policy "notes admin all" on storage.objects for all to authenticated
  using (bucket_id = 'absence-notes' and (select private.is_admin())) with check (bucket_id = 'absence-notes' and (select private.is_admin()));
create policy "notes employee read own" on storage.objects for select to authenticated using (
  bucket_id = 'absence-notes' and (storage.foldername(name))[1] = (select private.my_employee_id())::text);
create policy "notes employee upload own" on storage.objects for insert to authenticated with check (
  bucket_id = 'absence-notes' and (storage.foldername(name))[1] = (select private.my_employee_id())::text);
