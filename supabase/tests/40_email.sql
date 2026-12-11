-- Email outbox (migration 010). pg_net/vault are stubbed locally; this verifies queueing, redaction, payloads and retry logic.
create or replace function t.ok(cond boolean, msg text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'FAIL: %', msg; end if; raise notice 'PASS: %', msg; end $$;

do $$
declare
  adm uuid := gen_random_uuid(); ua uuid := gen_random_uuid();
  ea uuid; today date := private.today(); n int; r record; rid bigint; res jsonb; got boolean;
  fake_key text := 'FAKE-TEST-VALUE-NOT-REAL';
begin
  insert into auth.users(id,email) values (adm,'owner@example.com'),(ua,'emp@example.com');
  insert into public.app_users(user_id,role) values (adm,'admin'),(ua,'employee');
  insert into public.employees(first_name,last_name,hire_date,user_id,email) values ('Ivy','Epsilon',today-300,ua,'ivy.personal@example.com') returning id into ea;
  perform set_config('request.jwt.claim.sub', adm::text, false);
  delete from private.email_outbox;

  -- disabled by default: nothing queued
  perform private.notify_employee(ea, 'schedule', 'New schedule posted', '5 shifts', '/me/schedule');
  perform t.ok((select count(*) from private.email_outbox) = 0, 'email disabled by default: nothing queued');

  update public.policy_settings set email_enabled = true;
  perform private.notify_employee(ea, 'schedule', 'New schedule posted', '5 shifts, 40 hours', '/me/schedule');
  select * into r from private.email_outbox where kind = 'schedule';
  perform t.ok(r.to_email = 'ivy.personal@example.com' and r.subject = 'New schedule posted', 'employee email goes to employee address with title as subject');
  perform t.ok(r.text_body like '%https://shuda-hr.vercel.app/me/schedule%' and r.html_body like '%https://shuda-hr.vercel.app/me/schedule%', 'link is absolute using app_url');

  -- sensitive kinds are redacted
  perform private.notify_employee(ea, 'discipline', 'Written warning issued', 'Details of the warning here', '/me/discipline');
  select * into r from private.email_outbox where kind = 'discipline';
  perform t.ok(r.subject = 'You have a new notice in Shuda HR' and r.text_body not like '%Written warning%' and r.html_body not like '%Details of the warning%', 'discipline email is redacted (no details in email)');
  perform private.notify_employee(ea, 'plan', 'A plan has been issued for you: X', 'confidential plan body', '/me/plan');
  perform t.ok(not exists(select 1 from private.email_outbox where kind = 'plan' and (text_body like '%confidential plan body%' or subject like '%plan has been issued%')), 'plan email is redacted');
  perform private.notify_employee(ea, 'signature', 'Reminder: a document is waiting', 'REF-1 details', '/me/documents');
  perform t.ok(not exists(select 1 from private.email_outbox where kind = 'signature' and text_body like '%REF-1%'), 'signature email is redacted');

  -- admin notification -> admin address
  perform private.notify_admin('absence_note', 'Absence note received', 'Ivy Epsilon submitted a note', '/admin/inbox');
  perform t.ok(exists(select 1 from private.email_outbox where to_email = 'owner@example.com' and kind = 'absence_note'), 'admin alert emailed to admin');
  update public.policy_settings set email_admin_alerts = false;
  n := (select count(*) from private.email_outbox);
  perform private.notify_admin('absence_note', 'Another', 'x', '/admin/inbox');
  perform t.ok((select count(*) from private.email_outbox) = n, 'admin alerts can be switched off');
  update public.policy_settings set email_admin_alerts = true;

  -- HTML is escaped
  perform private.notify_employee(ea, 'schedule', 'Hello <b>there</b>', 'a & b "quoted"', '/me');
  select * into r from private.email_outbox where kind = 'schedule' and subject like 'Hello%';
  perform t.ok(r.html_body not like '%<b>there</b>%' and r.html_body like '%&lt;b&gt;there&lt;/b&gt;%' and r.html_body like '%a &amp; b%', 'HTML body escapes markup');

  -- employee without any email is skipped, not errored
  update public.employees set email = null where id = ea; update auth.users set email = null where id = ua;
  perform private.notify_employee(ea, 'schedule', 'No address', 'x', '/me');
  perform t.ok(exists(select 1 from private.email_outbox where subject = 'No address' and status = 'skipped'), 'missing address -> skipped with reason');
  update public.employees set email = 'ivy.personal@example.com' where id = ea; update auth.users set email = 'emp@example.com' where id = ua;

  -- a failure inside the enqueue path never blocks the business action
  alter table private.email_outbox rename to email_outbox_x;
  perform private.notify_employee(ea, 'schedule', 'Should still notify', 'x', '/me');
  perform t.ok(exists(select 1 from public.notifications where title = 'Should still notify'), 'notification still saved when email enqueue fails');
  alter table private.email_outbox_x rename to email_outbox;

  -- flush without a stored key: nothing sent
  res := private.flush_emails();
  perform t.ok(res ->> 'skipped' like 'no resend_api_key%', 'flush does nothing without an API key in vault');
  perform t.ok((select count(*) from net._calls) = 0, 'no HTTP calls were made without a key');

  -- flush with key: payload shape + auth + idempotency header
  insert into vault.store(name, payload) values ('resend_api_key', fake_key);
  res := private.flush_emails();
  perform t.ok((res ->> 'handed_off')::int between 1 and 10, 'flush hands off a batch (' || res::text || ')');
  select body, headers, url into r from net._calls order by id limit 1;
  perform t.ok(r.url = 'https://api.resend.com/emails', 'posts to the Resend API');
  perform t.ok(r.headers ->> 'Authorization' = 'Bearer ' || fake_key and r.headers ->> 'Idempotency-Key' is not null, 'sends bearer auth and idempotency key');
  perform t.ok(r.body ->> 'from' = 'Shuda HR <onboarding@resend.dev>' and jsonb_typeof(r.body -> 'to') = 'array' and r.body ? 'subject' and r.body ? 'html' and r.body ? 'text', 'payload has from/to[]/subject/html/text');
  perform t.ok(not (r.body ? 'reply_to'), 'no reply_to when unset (null stripped)');
  perform t.ok(not exists(select 1 from private.email_outbox where status = 'sending' and request_id is null), 'sending rows carry a request id');

  -- success path
  for r in select id, request_id from private.email_outbox where status = 'sending' loop
    insert into net._http_response(id, status_code, content) values (r.request_id, 200, '{"id":"x"}');
  end loop;
  res := private.flush_emails();
  perform t.ok((res ->> 'confirmed_sent')::int >= 1 and exists(select 1 from private.email_outbox where status = 'sent' and sent_at is not null), '2xx response marks email sent');

  -- transient failure -> retried; permanent -> failed
  perform private.notify_employee(ea, 'schedule', 'Fail test one', 'x', '/me');
  perform private.notify_employee(ea, 'schedule', 'Fail test two', 'x', '/me');
  res := private.flush_emails();
  with s as (select request_id, subject from private.email_outbox where status = 'sending')
  insert into net._http_response(id, status_code, content) select request_id, case when subject = 'Fail test one' then 500 else 422 end, '{"message":"boom"}' from s;
  res := private.flush_emails();
  perform t.ok(exists(select 1 from private.email_outbox where subject = 'Fail test two' and status = 'failed' and last_error like 'HTTP 422%'), '4xx is a permanent failure (not retried)');
  perform t.ok(exists(select 1 from private.email_outbox where subject = 'Fail test one' and status = 'queued' and attempts = 1 and last_error like 'HTTP 500%'), '5xx goes back to the queue and is recorded');
  res := private.flush_emails();
  perform t.ok(exists(select 1 from private.email_outbox where subject = 'Fail test one' and status = 'queued' and attempts = 1), '5xx retry waits for back-off (not re-sent immediately)');
  perform t.ok(not exists(select 1 from private.email_outbox where last_error like '%' || fake_key || '%'), 'API key never appears in stored errors');

  -- admin RPCs
  perform set_config('request.jwt.claim.sub', ua::text, false);
  begin perform public.email_status(); got := false; exception when others then got := true; end;
  perform t.ok(got, 'employee cannot read email status');
  begin perform public.email_send_test(); got := false; exception when others then got := true; end;
  perform t.ok(got, 'employee cannot send test email');
  perform set_config('request.jwt.claim.sub', adm::text, false);
  res := public.email_status();
  perform t.ok((res ->> 'key_present')::boolean and (res ->> 'enabled')::boolean and res ? 'recent_problems', 'admin status reports key present + enabled');
  perform t.ok(public.email_send_test() like 'Test email queued to owner@example.com%', 'admin test email goes to the admin''s own address');
  perform t.ok(public.email_retry_failed() >= 1, 'admin can requeue failed emails');
  perform t.ok(not exists(select 1 from private.email_outbox where status = 'failed'), 'no failed rows after requeue');

  -- stale in-flight rows are recovered
  update private.email_outbox set status = 'sending', request_id = 999999, sending_since = now() - interval '1 hour', attempts = 1
   where id = (select id from private.email_outbox where status = 'queued' limit 1);
  res := private.flush_emails();
  perform t.ok(not exists(select 1 from private.email_outbox where request_id = 999999 and status = 'sending'), 'stuck sending row is re-queued after timeout');

  -- master switch off: flush is a no-op
  update public.policy_settings set email_enabled = false;
  res := private.flush_emails();
  perform t.ok(res ->> 'skipped' = 'email disabled', 'flush is a no-op when email is disabled');
  perform set_config('request.jwt.claim.sub', '', false);
end $$;
