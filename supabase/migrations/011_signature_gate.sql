-- Shuda HR platform: optional "sign before continuing" gate (011). Run AFTER 010. Safe to run once.
-- Policy choice, OFF by default. When on, an employee with a pending signature request is sent to it
-- before using most pages. Notices, appeals, documents and attendance notes stay reachable so rights and deadlines are not blocked.
alter table public.policy_settings add column signature_gate_enabled boolean not null default false;
