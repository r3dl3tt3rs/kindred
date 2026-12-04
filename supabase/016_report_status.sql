-- Kindred report sending status, file 16. Run after 001 to 015.
--
-- Why a report could say "Sending" for days: Insights worked out each
-- report's state from pg_net's response table (net._http_response) every
-- time it loaded. pg_net keeps a response only for a few hours (its ttl,
-- 6 hours by default), and a request that never got an answer has no
-- response at all. Either way the report had nothing to read, and "no
-- response" was shown as "Sending", forever.
--
-- Now each report keeps its own result: once the email service answers,
-- the status code (and any error) is copied onto the report row. A report
-- with no answer after 10 minutes is settled as not sent. Running this file
-- settles the reports already stuck.
--
-- Insights no longer lists past reports (the inbox is the record). It shows
-- only the report being sent now, through admin_report_result(id), and a
-- note if the latest Monday report did not go out.

begin;

alter table usage_reports add column if not exists status_code int;
alter table usage_reports add column if not exists done_at timestamptz;

-- Reports from before an email service was set up, or refused at once,
-- were never waiting on anything.
update usage_reports set done_at = sent_at where done_at is null and (error is not null or request_id is null);

-- Copy answers from pg_net onto the reports still waiting, and settle the
-- ones that waited too long. Internal; returns how many were settled.
create or replace function usage_reports_settle() returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare n int := 0; m int := 0;
begin
  begin
    execute $q$
      update usage_reports r
         set status_code = h.status_code,
             error = case when h.error_msg is not null then h.error_msg
                          when h.status_code is null or h.status_code >= 300 then coalesce(left(h.content::text, 500), 'The email service answered ' || coalesce(h.status_code::text, 'with no status'))
                     end,
             done_at = now()
        from net._http_response h
       where r.done_at is null and r.request_id = h.id
         and (h.status_code is not null or h.error_msg is not null or h.timed_out)$q$;
    get diagnostics n = row_count;
  exception when others then n := 0;   -- pg_net missing: the step below still settles
  end;
  update usage_reports
     set error = 'The email service never answered, so this report was most likely not sent.', done_at = now()
   where done_at is null and sent_at < now() - interval '10 minutes';
  get diagnostics m = row_count;
  return n + m;
end;
$$;
revoke all on function usage_reports_settle() from public, anon, authenticated;

-- The one report just asked for: sending, sent or failed (with the error).
create or replace function admin_report_result(report_id bigint) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare r usage_reports;
begin
  if not is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  perform usage_reports_settle();
  select * into r from usage_reports where id = report_id;
  if r.id is null then raise exception 'No such report' using errcode = 'P0002'; end if;
  return jsonb_build_object('id', r.id, 'kind', r.kind,
    'state', case when r.done_at is null then 'sending'
                  when r.error is null and r.status_code < 300 then 'sent'
                  else 'failed' end,
    'status_code', r.status_code, 'error', r.error);
end;
$$;

-- Is sending set up, the schedule, and the latest Monday report if it did
-- not go out (in the last 8 days). No list of past reports.
create or replace function admin_report_status() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare out jsonb; missed jsonb;
begin
  if not is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  perform usage_reports_settle();
  select case when r.done_at is not null and (r.error is not null or r.status_code >= 300)
              then jsonb_build_object('sent_at', r.sent_at, 'kind', r.kind, 'error', coalesce(r.error, 'The email service answered ' || r.status_code)) end
    into missed
    from usage_reports r
   where r.sent_by is null and r.sent_at > now() - interval '8 days'
   order by r.sent_at desc limit 1;
  select jsonb_build_object(
    'configured', kd_secret('brevo_api_key') is not null and kd_secret('report_sender') is not null,
    'kind', s.kind, 'utc_hour', s.utc_hour, 'missed', missed)
    into out from (select 1) one left join usage_report_settings s on s.id = 1;
  return out;
end;
$$;

revoke all on function admin_report_result(bigint) from public, anon;
revoke all on function admin_report_status() from public, anon;
grant execute on function admin_report_result(bigint) to authenticated;
grant execute on function admin_report_status() to authenticated;

-- Settle the reports already stuck on "Sending".
select usage_reports_settle();

commit;
