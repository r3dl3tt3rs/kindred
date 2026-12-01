-- Kindred usage drill-downs and emailed reports, file 11. Run after 001 to 010.
-- Adds:
--   app_screen_seconds(since)
--                   time on each screen: from opening it until the next
--                   screen, leaving the app, or the visit's last action,
--                   at most 30 minutes. Worked out from the events already
--                   recorded, so it covers history too. Internal.
--   admin_usage_drill(f, by, days, include_me, before_at, before_id, page_size)
--                   every number on Insights, opened up. f narrows the
--                   events (user, name, screen, dow, hour, day, week, month,
--                   visit); by says how to list them:
--                     people    who, how often, visits, time on screen
--                     visits    each visit: who, when, how long
--                     events    every single event, newest first (ground level)
--                     workouts  finished workouts: who, when, how long, sets
--                     screens   screens with total and average time
--                   Lists come a page at a time, cursor-paged by
--                   (time, id), never by offset. Admins only.
--   Reports by email. Kindred sends them itself through Brevo's email API
--   (free plan), from the database (pg_net), so nothing else runs anywhere:
--     admin_report_status()          is sending set up, the schedule, the last reports
--     admin_email_report(kind, labels)  email a report to yourself now
--     admin_report_schedule(kind, utc_hour, labels)  every Monday, or off (kind null)
--   Kinds: 'weekly' (last 7 days), 'monthly' (last 30), 'people' (every
--   member, last 30). The Brevo API key and the sender address live in
--   Supabase Vault (see supabase/README.md), never in this repo. Reports go
--   to the admins' own sign-in emails, read from auth.users here.
--
-- Safe to run more than once.

-- Extensions for sending and scheduling. On Supabase both are free.
do $$ begin
  create extension if not exists pg_net with schema extensions;
exception when others then raise notice 'pg_net not available: %', sqlerrm;
end $$;
do $$ begin
  create extension if not exists pg_cron with schema pg_catalog;
exception when others then raise notice 'pg_cron not available: %', sqlerrm;
end $$;

-- ---------- Time on screen ----------

create or replace function app_screen_seconds(since timestamptz)
returns table (id uuid, seconds int)
language sql stable set search_path = public, pg_temp as $$
  with s as (
    select e.id, e.name, e.at, e.app_session, max(e.at) over (partition by e.app_session) as last_at
    from app_events e
    where e.at >= since and e.app_session is not null
  ), t as (
    select s.id, s.name, s.at, s.last_at,
           lead(s.at) over (partition by s.app_session order by s.at, s.id) as nxt
    from s where s.name in ('screen', 'app_hide', 'app_open')
  )
  select t.id, greatest(0, least(extract(epoch from coalesce(t.nxt, t.last_at) - t.at), 1800))::int
  from t where t.name = 'screen'
$$;
revoke all on function app_screen_seconds(timestamptz) from public, anon, authenticated;

-- ---------- Drill-downs ----------

create or replace function admin_usage_drill(
  f jsonb default '{}', by text default 'people', days int default 30, include_me boolean default true,
  before_at timestamptz default null, before_id text default null, page_size int default 50)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d     int := least(greatest(coalesce(days, 30), 1), 730);
  since timestamptz := now() - make_interval(days => d);
  lim   int := least(greatest(coalesce(page_size, 50), 1), 200);
  me    uuid := auth.uid();
  f_user uuid; f_visit uuid; f_day date; f_week date; f_month date;
  rows  jsonb;
  summary jsonb;
begin
  if not is_admin() then
    raise exception 'Only the admin can see Insights' using errcode = '42501';
  end if;
  f := coalesce(f, '{}');
  begin
    f_user  := nullif(f->>'user', '')::uuid;
    f_visit := nullif(f->>'visit', '')::uuid;
    f_day   := nullif(f->>'day', '')::date;
    f_week  := nullif(f->>'week', '')::date;
    f_month := nullif(f->>'month', '')::date;
  exception when others then
    raise exception 'That filter is not valid' using errcode = '22023';
  end;

  if by = 'workouts' then
    with w as (
      select s.id, s.user_id, p.display_name as person, p.avatar_path, s.name, s.started_at, s.ended_at,
             coalesce(s.active_seconds, extract(epoch from s.ended_at - s.started_at)::int) as seconds,
             (select count(*) from session_sets x where x.session_id = s.id) as sets
      from sessions s join profiles p on p.id = s.user_id
      where s.status = 'done' and s.ended_at >= since and not p.disabled and (include_me or p.id <> me)
        and (f_user is null or s.user_id = f_user)
        and (f_week is null or date_trunc('week', s.ended_at)::date = f_week)
        and (f_day is null or s.ended_at::date = f_day)
        and (f_month is null or date_trunc('month', s.ended_at)::date = f_month)
    )
    select jsonb_build_object('workouts', count(*), 'people', count(distinct user_id), 'seconds', coalesce(sum(seconds), 0)),
           coalesce((select jsonb_agg(x order by x.ended_at desc, x.id desc) from (
             select * from w
             where before_at is null or (w.ended_at, w.id::text) < (before_at, before_id)
             order by w.ended_at desc, w.id desc limit lim) x), '[]')
      into summary, rows
    from w;
    return jsonb_build_object('by', by, 'days', d, 'now', now(), 'summary', summary, 'rows', rows,
      'next', case when jsonb_array_length(rows) = lim then jsonb_build_object('at', rows->(lim - 1)->>'ended_at', 'id', rows->(lim - 1)->>'id') end);
  end if;

  create temp table if not exists kd_drill (
    id uuid, user_id uuid, person text, avatar_path text, name text, screen text, props jsonb,
    app_session uuid, at timestamptz, lt timestamp, seconds int) on commit drop;
  truncate kd_drill;
  insert into kd_drill
    select e.id, e.user_id, p.display_name, p.avatar_path, e.name, e.screen, e.props, e.app_session, e.at,
           app_event_local(e.at, e.utc_offset), st.seconds
    from app_events e
    join profiles p on p.id = e.user_id
    left join app_screen_seconds(since - interval '1 day') st on st.id = e.id
    where e.at >= since and not p.disabled and (include_me or p.id <> me)
      and (f_user is null or e.user_id = f_user)
      and (f_visit is null or e.app_session = f_visit)
      and (f->>'name' is null or e.name = f->>'name')
      and (f->>'screen' is null or e.screen = f->>'screen')
      and (f->>'dow' is null or extract(isodow from app_event_local(e.at, e.utc_offset))::int - 1 = (f->>'dow')::int)
      and (f->>'hour' is null or extract(hour from app_event_local(e.at, e.utc_offset))::int = (f->>'hour')::int)
      and (f_day is null or app_event_local(e.at, e.utc_offset)::date = f_day)
      and (f_week is null or date_trunc('week', app_event_local(e.at, e.utc_offset))::date = f_week)
      and (f_month is null or date_trunc('month', app_event_local(e.at, e.utc_offset))::date = f_month);

  select jsonb_build_object('events', count(*), 'people', count(distinct user_id), 'visits', count(distinct app_session),
           'seconds', coalesce(sum(seconds), 0), 'first', min(at), 'last', max(at))
    into summary from kd_drill;

  if by = 'events' then
    select coalesce(jsonb_agg(x order by x.at desc, x.id desc), '[]') into rows from (
      select id, user_id, person, avatar_path, name, screen, props, app_session as visit, at, lt as local_at, seconds
      from kd_drill
      where before_at is null or (at, id::text) < (before_at, before_id)
      order by at desc, id desc limit lim) x;
    return jsonb_build_object('by', by, 'days', d, 'now', now(), 'summary', summary, 'rows', rows,
      'next', case when jsonb_array_length(rows) = lim then jsonb_build_object('at', rows->(lim - 1)->>'at', 'id', rows->(lim - 1)->>'id') end);
  end if;

  if by = 'visits' then
    select coalesce(jsonb_agg(x order by x.start desc, x.id desc), '[]') into rows from (
      select v.*, (select count(*) from app_events a where a.app_session = v.id) as all_events,
             (select extract(epoch from max(a.at) - min(a.at))::int from app_events a where a.app_session = v.id) as length_s
      from (
        select app_session as id, min(user_id::text)::uuid as user_id, min(person) as person, min(avatar_path) as avatar_path,
               min(at) as start, max(at) as stop, min(lt) as local_start, count(*) as events, coalesce(sum(seconds), 0) as seconds
        from kd_drill where app_session is not null group by app_session) v
      where before_at is null or (v.start, v.id::text) < (before_at, before_id)
      order by v.start desc, v.id desc limit lim) x;
    return jsonb_build_object('by', by, 'days', d, 'now', now(), 'summary', summary, 'rows', rows,
      'next', case when jsonb_array_length(rows) = lim then jsonb_build_object('at', rows->(lim - 1)->>'start', 'id', rows->(lim - 1)->>'id') end);
  end if;

  if by = 'screens' then
    select coalesce(jsonb_agg(x order by x.events desc, x.screen), '[]') into rows from (
      select screen, count(*) as events, count(distinct user_id) as people, coalesce(sum(seconds), 0) as seconds,
             coalesce(round(avg(seconds))::int, 0) as avg_seconds
      from kd_drill where name = 'screen' and screen is not null group by screen limit lim) x;
    return jsonb_build_object('by', by, 'days', d, 'now', now(), 'summary', summary, 'rows', rows, 'next', null);
  end if;

  -- people (the default)
  select coalesce(jsonb_agg(x order by x.last desc, x.user_id desc), '[]') into rows from (
    select g.*,
      case when f_week is not null then exists (
        select 1 from app_events a where a.user_id = g.user_id
          and date_trunc('week', app_event_local(a.at, a.utc_offset))::date = f_week + 7) end as back
    from (
      select user_id, min(person) as person, min(avatar_path) as avatar_path, count(*) as events,
             count(distinct app_session) as visits, count(distinct lt::date) as active_days,
             coalesce(sum(seconds), 0) as seconds, min(at) as first, max(at) as last
      from kd_drill group by user_id) g
    where before_at is null or (g.last, g.user_id::text) < (before_at, before_id)
    order by g.last desc, g.user_id desc limit lim) x;
  return jsonb_build_object('by', 'people', 'days', d, 'now', now(), 'summary', summary, 'rows', rows,
    'next', case when jsonb_array_length(rows) = lim then jsonb_build_object('at', rows->(lim - 1)->>'last', 'id', rows->(lim - 1)->>'user_id') end);
end;
$$;
revoke all on function admin_usage_drill(jsonb, text, int, boolean, timestamptz, text, int) from public, anon;
grant execute on function admin_usage_drill(jsonb, text, int, boolean, timestamptz, text, int) to authenticated;

-- ---------- Emailed reports ----------

-- The event names shown in reports, kept in step with the app's own list
-- (KD.config.usage) each time the admin opens Reports.
create table if not exists usage_report_settings (
  id          int primary key default 1 check (id = 1),
  labels      jsonb not null default '{}',
  kind        text check (kind in ('weekly', 'monthly', 'people')),
  utc_hour    int check (utc_hour between 0 and 23),
  updated_at  timestamptz not null default now()
);
alter table usage_report_settings enable row level security;
drop policy if exists usage_report_settings_admin on usage_report_settings;
create policy usage_report_settings_admin on usage_report_settings for select to authenticated using (is_admin());
revoke insert, update, delete on usage_report_settings from anon, authenticated;

-- Each report sent: who asked (null for the schedule), the kind, and the
-- email service's request, so a failure can be seen on Insights.
create table if not exists usage_reports (
  id          bigint generated always as identity primary key,
  sent_at     timestamptz not null default now(),
  sent_by     uuid references profiles on delete set null,
  kind        text not null,
  recipients  int not null default 0,
  request_id  bigint,
  error       text
);
alter table usage_reports enable row level security;
drop policy if exists usage_reports_admin on usage_reports;
create policy usage_reports_admin on usage_reports for select to authenticated using (is_admin());
revoke insert, update, delete on usage_reports from anon, authenticated;

create or replace function kd_html(t text) returns text language sql immutable as $$
  select replace(replace(replace(replace(coalesce(t, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;')
$$;

create or replace function kd_secret(secret_name text) returns text
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v text;
begin
  begin
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1' into v using secret_name;
  exception when others then v := null;
  end;
  return nullif(trim(v), '');
end;
$$;
revoke all on function kd_secret(text) from public, anon, authenticated;

-- The report as { subject, html }, for the admin whose id is in the
-- request (auth.uid()). Built from admin_usage(), the same numbers as Insights.
create or replace function usage_report_html(kind text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  days int := case when kind = 'weekly' then 7 else 30 end;
  u jsonb := admin_usage(case when kind = 'weekly' then 7 else 30 end, false, 1000);
  labels jsonb := coalesce((select s.labels from usage_report_settings s where s.id = 1), '{}');
  t jsonb := u->'totals';
  title text := case kind when 'weekly' then 'Kindred this week' when 'monthly' then 'Kindred this month' else 'Kindred members' end;
  css_td text := 'padding:6px 8px;border-bottom:1px solid #eee;font-size:14px;';
  html text;
  p jsonb; x jsonb;
  w int[]; recent numeric; base numeric; trend text; seen numeric;
  people_rows text := '';
  check_in text := '';
  feat text := '';
  scr text := '';
  dow_names text[] := array['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  busy_day int; busy_hour int;
begin
  -- Members: last seen, days active this week, trend (rules as in js/logic/usage.js).
  for p in select * from jsonb_array_elements(u->'people') loop
    select array_agg(v::int) into w from jsonb_array_elements_text(p->'weeks') v;
    seen := case when p->>'last_seen' is null then null else extract(epoch from now() - (p->>'last_seen')::timestamptz) / 86400 end;
    recent := (coalesce(w[1], 0) + coalesce(w[2], 0)) / 2.0;
    base := (coalesce(w[3], 0) + coalesce(w[4], 0) + coalesce(w[5], 0) + coalesce(w[6], 0)) / 4.0;
    trend := case
      when seen is null then 'Not seen yet'
      when seen >= 14 then 'Gone quiet'
      when p->>'joined' is not null and (p->>'joined')::timestamptz > now() - interval '14 days' then 'New'
      when abs(recent - base) < 0.5 then 'Steady'
      when base = 0 or (recent - base) / base >= 0.3 then 'Rising'
      when (recent - base) / base <= -0.3 then 'Fading'
      else 'Steady' end;
    if trend in ('Fading', 'Gone quiet') then
      check_in := check_in || '<li>' || kd_html(p->>'name') || ' (' || lower(trend) || ', last seen '
        || case when seen < 1 then 'today' else round(seen)::text || ' days ago' end || ')</li>';
    end if;
    people_rows := people_rows || '<tr><td style="' || css_td || '">' || kd_html(p->>'name') || '</td>'
      || '<td style="' || css_td || '">' || trend || '</td>'
      || '<td style="' || css_td || '">' || case when seen is null then 'Never' when seen < 1 then 'Today' else round(seen)::text || 'd ago' end || '</td>'
      || '<td style="' || css_td || 'text-align:right">' || least(coalesce(w[1], 0), 7) || '</td>'
      || '<td style="' || css_td || 'text-align:right">' || coalesce(p->>'visits', '0') || '</td>'
      || '<td style="' || css_td || 'text-align:right">' || coalesce(p->>'workouts', '0') || '</td></tr>';
  end loop;

  for x in select * from jsonb_array_elements(u->'features') where value->>'name' not in ('app_open', 'app_hide') limit 10 loop
    feat := feat || '<tr><td style="' || css_td || '">' || kd_html(coalesce(labels->>(x->>'name'), x->>'name')) || '</td>'
      || '<td style="' || css_td || 'text-align:right">' || (x->>'events') || '</td>'
      || '<td style="' || css_td || 'text-align:right">' || (x->>'people') || '</td></tr>';
  end loop;
  for x in select * from jsonb_array_elements(u->'screens') limit 8 loop
    scr := scr || '<tr><td style="' || css_td || '">' || kd_html(coalesce(labels->'screens'->>(x->>'screen'), x->>'screen')) || '</td>'
      || '<td style="' || css_td || 'text-align:right">' || (x->>'events') || '</td>'
      || '<td style="' || css_td || 'text-align:right">' || (x->>'people') || '</td></tr>';
  end loop;
  select (h->>'dow')::int into busy_day from jsonb_array_elements(u->'heat') h
    group by h->>'dow' order by sum((h->>'events')::int) desc limit 1;
  select (h->>'hour')::int into busy_hour from jsonb_array_elements(u->'heat') h
    group by h->>'hour' order by sum((h->>'events')::int) desc limit 1;

  html := '<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1d1d1f;max-width:620px">'
    || '<h1 style="font-size:22px;margin:0 0 4px">' || title || '</h1>'
    || '<p style="color:#666;margin:0 0 16px">Last ' || days || ' days, to ' || to_char(now(), 'Dy DD Mon YYYY') || '. You are left out of these numbers.</p>'
    || '<table style="border-collapse:collapse;width:100%;margin-bottom:18px"><tr>'
    || '<td style="' || css_td || '"><b style="font-size:20px">' || coalesce(t->>'active1', '0') || '</b><br>active today</td>'
    || '<td style="' || css_td || '"><b style="font-size:20px">' || coalesce(t->>'active7', '0') || '</b><br>last 7 days</td>'
    || '<td style="' || css_td || '"><b style="font-size:20px">' || coalesce(t->>'active30', '0') || '</b><br>last 30 days</td>'
    || '<td style="' || css_td || '"><b style="font-size:20px">' || coalesce(t->>'members', '0') || '</b><br>members</td></tr><tr>'
    || '<td style="' || css_td || '"><b style="font-size:20px">' || coalesce(t->>'visits', '0') || '</b><br>visits</td>'
    || '<td style="' || css_td || '"><b style="font-size:20px">' || coalesce(t->>'workouts', '0') || '</b><br>workouts</td>'
    || '<td style="' || css_td || '"><b style="font-size:20px">' || coalesce(t->>'events', '0') || '</b><br>things done</td>'
    || '<td style="' || css_td || '"><b style="font-size:20px">' || coalesce(round((u->'visitMinutes'->>'median')::numeric)::text, '0') || ' min</b><br>typical visit</td></tr></table>'
    || case when check_in <> '' then '<h2 style="font-size:17px">Check in with</h2><ul>' || check_in || '</ul>' else '' end
    || '<h2 style="font-size:17px">Members</h2><table style="border-collapse:collapse;width:100%">'
    || '<tr style="color:#666;font-size:12px;text-align:left"><th style="' || css_td || '">Name</th><th style="' || css_td || '">Trend</th><th style="' || css_td || '">Seen</th>'
    || '<th style="' || css_td || 'text-align:right">Days this week</th><th style="' || css_td || 'text-align:right">Visits</th><th style="' || css_td || 'text-align:right">Workouts</th></tr>'
    || people_rows || '</table>'
    || case when kind <> 'people' then
         '<h2 style="font-size:17px">Most used</h2><table style="border-collapse:collapse;width:100%">'
         || '<tr style="color:#666;font-size:12px;text-align:left"><th style="' || css_td || '">Feature</th><th style="' || css_td || 'text-align:right">Times</th><th style="' || css_td || 'text-align:right">People</th></tr>'
         || feat || '</table>'
         || '<h2 style="font-size:17px">Screens</h2><table style="border-collapse:collapse;width:100%">'
         || '<tr style="color:#666;font-size:12px;text-align:left"><th style="' || css_td || '">Screen</th><th style="' || css_td || 'text-align:right">Opened</th><th style="' || css_td || 'text-align:right">People</th></tr>'
         || scr || '</table>'
         || case when busy_day is not null then '<p>Busiest day: <b>' || dow_names[busy_day + 1] || '</b>. Busiest hour: <b>'
              || case when busy_hour = 0 then '12 AM' when busy_hour = 12 then '12 PM' when busy_hour < 12 then busy_hour || ' AM' else (busy_hour - 12) || ' PM' end
              || '</b> (each person''s local time).</p>' else '' end
       else '' end
    || '<p style="margin-top:20px"><a href="https://r3dl3tt3rs.github.io/kindred/#insights" style="color:#e8572a">Open Insights in Kindred</a></p>'
    || '<p style="color:#999;font-size:12px">Kindred records what people do in the app, never what they write.</p></div>';
  return jsonb_build_object('subject', title || ', ' || to_char(now(), 'DD Mon'), 'html', html);
end;
$$;
revoke all on function usage_report_html(text) from public, anon, authenticated;

-- Send one report to one admin. Internal.
create or replace function usage_report_send(kind text, admin uuid, asked_by uuid) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  key text := kd_secret('brevo_api_key');
  sender text := kd_secret('report_sender');
  email text;
  r jsonb;
  req bigint;
  rid bigint;
begin
  select u.email into email from auth.users u join profiles p on p.id = u.id
    where u.id = admin and p.role = 'admin' and not p.disabled;
  if email is null then return null; end if;
  if key is null or sender is null then
    insert into usage_reports (sent_by, kind, recipients, error) values (asked_by, kind, 0, 'Email is not set up yet') returning id into rid;
    return rid;
  end if;
  -- Build it as that admin, so admin_usage() sees an admin.
  perform set_config('request.jwt.claims', jsonb_build_object('sub', admin, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', admin::text, true);
  r := usage_report_html(kind);
  execute 'select net.http_post(url := $1, body := $2, headers := $3)' into req using
    'https://api.brevo.com/v3/smtp/email',
    jsonb_build_object('sender', jsonb_build_object('name', 'Kindred', 'email', sender),
      'to', jsonb_build_array(jsonb_build_object('email', email)),
      'subject', r->>'subject', 'htmlContent', r->>'html'),
    jsonb_build_object('api-key', key, 'content-type', 'application/json', 'accept', 'application/json');
  insert into usage_reports (sent_by, kind, recipients, request_id) values (asked_by, kind, 1, req) returning id into rid;
  return rid;
end;
$$;
revoke all on function usage_report_send(text, uuid, uuid) from public, anon, authenticated;

-- The scheduled job: the report to every admin.
create or replace function usage_report_job(kind text) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare a uuid; n int := 0;
begin
  for a in select id from profiles where role = 'admin' and not disabled loop
    perform usage_report_send(kind, a, null);
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function usage_report_job(text) from public, anon, authenticated;

create or replace function admin_report_labels(labels jsonb) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if labels is null or jsonb_typeof(labels) <> 'object' or pg_column_size(labels) > 20000 then return; end if;
  insert into usage_report_settings (id, labels, updated_at) values (1, labels, now())
    on conflict (id) do update set labels = excluded.labels, updated_at = now();
end;
$$;

create or replace function admin_email_report(kind text, labels jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare rid bigint; recent int;
begin
  if not is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if kind not in ('weekly', 'monthly', 'people') then raise exception 'Unknown report' using errcode = '22023'; end if;
  if kd_secret('brevo_api_key') is null or kd_secret('report_sender') is null then
    raise exception 'Email is not set up yet: add the Brevo key and sender to Vault (supabase/README.md)' using errcode = 'P0001', hint = 'not_configured';
  end if;
  select count(*) into recent from usage_reports where sent_by = auth.uid() and sent_at > now() - interval '1 day';
  if recent >= 20 then raise exception 'That is 20 reports today. Try again tomorrow.' using errcode = 'P0001'; end if;
  if labels is not null then perform admin_report_labels(labels); end if;
  rid := usage_report_send(kind, auth.uid(), auth.uid());
  return jsonb_build_object('id', rid);
end;
$$;

create or replace function admin_report_schedule(kind text, utc_hour int default 13, labels jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  if kind is not null and kind not in ('weekly', 'monthly', 'people') then raise exception 'Unknown report' using errcode = '22023'; end if;
  if labels is not null then perform admin_report_labels(labels); end if;
  begin
    execute 'select cron.unschedule($1)' using 'kindred-usage-report';
  exception when others then null;   -- not scheduled
  end;
  if kind is not null then
    begin
      execute 'select cron.schedule($1, $2, $3)' using 'kindred-usage-report',
        '0 ' || least(greatest(coalesce(utc_hour, 13), 0), 23) || ' * * 1',
        'select public.usage_report_job(' || quote_literal(kind) || ')';
    exception when others then
      raise exception 'Scheduling needs pg_cron (Database > Extensions in Supabase)' using errcode = 'P0001';
    end;
  end if;
  insert into usage_report_settings (id, kind, utc_hour, updated_at) values (1, kind, case when kind is null then null else utc_hour end, now())
    on conflict (id) do update set kind = excluded.kind, utc_hour = excluded.utc_hour, updated_at = now();
  return admin_report_status();
end;
$$;

create or replace function admin_report_status() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare out jsonb; last jsonb;
begin
  if not is_admin() then raise exception 'Admins only' using errcode = '42501'; end if;
  begin
    execute $q$
      select coalesce(jsonb_agg(x order by x.sent_at desc), '[]') from (
        select r.id, r.sent_at, r.kind, r.sent_by is null as scheduled, r.error,
               h.status_code, coalesce(h.error_msg, case when h.status_code >= 300 then left(h.content::text, 200) end) as send_error
        from usage_reports r left join net._http_response h on h.id = r.request_id
        order by r.sent_at desc limit 5) x $q$ into last;
  exception when others then
    select coalesce(jsonb_agg(x order by x.sent_at desc), '[]') into last from (
      select r.id, r.sent_at, r.kind, r.sent_by is null as scheduled, r.error from usage_reports r order by r.sent_at desc limit 5) x;
  end;
  select jsonb_build_object(
    'configured', kd_secret('brevo_api_key') is not null and kd_secret('report_sender') is not null,
    'kind', s.kind, 'utc_hour', s.utc_hour, 'last', last)
    into out from (select 1) one left join usage_report_settings s on s.id = 1;
  return out;
end;
$$;

revoke all on function admin_report_labels(jsonb) from public, anon;
revoke all on function admin_email_report(text, jsonb) from public, anon;
revoke all on function admin_report_schedule(text, int, jsonb) from public, anon;
revoke all on function admin_report_status() from public, anon;
grant execute on function admin_report_labels(jsonb) to authenticated;
grant execute on function admin_email_report(text, jsonb) to authenticated;
grant execute on function admin_report_schedule(text, int, jsonb) to authenticated;
grant execute on function admin_report_status() to authenticated;
