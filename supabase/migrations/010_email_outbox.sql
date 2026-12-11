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
