-- Pin search_path on private.today() (Supabase security advisor: mutable search_path).
alter function private.today() set search_path = '';
