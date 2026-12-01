-- Kindred usage tracking, file 10. Run after 001 to 009.
-- Adds:
--   app_events      one row per thing someone did in the app: opened it,
--                   opened a screen, started a workout, cheered a post...
--                   Behavior only, never content: no post or comment text,
--                   no notes, no weights. Phones queue events and send them
--                   in batches (js/features/usage.js), so offline use is
--                   counted too. Each row carries the person's UTC offset at
--                   the time, so "what time of day" is their own local time.
--                   People add only their own events and can read only their
--                   own (Download my data); the admin reads everyone's only
--                   through the summaries below. Rows go with the account
--                   (cascade from profiles), so Delete my account removes them.
--   admin_usage(days, include_me, max_people)
--                   the Insights screen in one call: totals, active people
--                   by day, week and month, coming back week to week, each
--                   person's last 12 weeks, features and screens ranked,
--                   a weekday by hour grid and session lengths. Summaries
--                   only, worked out here, so the screen stays small however
--                   many events there are. Admins only.
--   admin_usage_person(user, days)
--                   one member: activity by day, features, screens, usual
--                   times and their latest 50 events. Admins only.
--
-- Growth: at 10 people this is a few MB a year. If the table ever gets big,
-- add a daily rollup table and prune old raw rows in a new numbered file; the
-- app only reads through these two functions, so the screen will not change.
--
-- Safe to run more than once.

create table if not exists app_events (
  id           uuid primary key,                       -- made on the phone, so a resend is ignored
  user_id      uuid not null default auth.uid() references profiles on delete cascade,
  name         text not null check (name ~ '^[a-z][a-z0-9_]{1,39}$'),
  screen       text check (screen ~ '^[a-z][a-z0-9_/]{0,39}$'),
  props        jsonb not null default '{}' check (jsonb_typeof(props) = 'object' and pg_column_size(props) <= 512),
  app_session  uuid,                                   -- one visit: opening the app until 30 minutes away
  app_version  text check (char_length(app_version) <= 20),
  utc_offset   smallint check (utc_offset between -840 and 840),   -- minutes ahead of UTC
  at           timestamptz not null,
  created_at   timestamptz not null default now()
);
create index if not exists app_events_at on app_events (at);
create index if not exists app_events_user_at on app_events (user_id, at desc);

-- A phone whose clock runs ahead cannot write events in the future.
create or replace function app_events_clamp() returns trigger
language plpgsql set search_path = public, pg_temp as $$
begin
  if new.at > now() then new.at := now(); end if;
  return new;
end;
$$;
drop trigger if exists app_events_clamp on app_events;
create trigger app_events_clamp before insert on app_events for each row execute function app_events_clamp();

alter table app_events enable row level security;
drop policy if exists app_events_insert on app_events;
drop policy if exists app_events_read_own on app_events;
create policy app_events_insert on app_events for insert to authenticated
  with check (user_id = auth.uid() and is_member());
create policy app_events_read_own on app_events for select to authenticated
  using (user_id = auth.uid());
-- No update or delete rules: events are never changed. The cascade from
-- profiles still removes them with the account.
revoke all on app_events from anon;
revoke update, delete, truncate on app_events from authenticated;
grant select, insert on app_events to authenticated;

-- Local time of an event, from its stored offset.
create or replace function app_event_local(at timestamptz, off smallint) returns timestamp
language sql immutable as $$
  select (at at time zone 'UTC') + make_interval(mins => coalesce(off, 0)::int)
$$;

create or replace function admin_usage(days int default 30, include_me boolean default true, max_people int default 200)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  d     int := least(greatest(coalesce(days, 30), 1), 730);
  since timestamptz := now() - make_interval(days => d);
  me    uuid := auth.uid();
  lim   int := least(greatest(coalesce(max_people, 200), 1), 1000);
  out   jsonb;
begin
  if not is_admin() then
    raise exception 'Only the admin can see Insights' using errcode = '42501';
  end if;

  with kd_people as (
    select p.id, p.display_name, p.avatar_path, p.created_at as joined from profiles p
    where not p.disabled and (include_me or p.id <> me)
  ),
  -- Events in the range, plus the last 12 weeks for each person's trend.
  kd_ev as (
    select e.user_id, e.name, e.screen, e.app_session, e.at, app_event_local(e.at, e.utc_offset) as lt
    from app_events e join kd_people p on p.id = e.user_id
    where e.at >= least(since, now() - interval '84 days')
  )
  select jsonb_build_object(
    'days', d,
    'since', since,
    'now', now(),
    'totals', (
      select jsonb_build_object(
        'members',   (select count(*) from kd_people),
        'active1',   (select count(distinct user_id) from kd_ev where at >= now() - interval '1 day'),
        'active7',   (select count(distinct user_id) from kd_ev where at >= now() - interval '7 days'),
        'active30',  (select count(distinct user_id) from kd_ev where at >= now() - interval '30 days'),
        'events',    (select count(*) from kd_ev where at >= since),
        'visits',    (select count(distinct app_session) from kd_ev where at >= since),
        'workouts',  (select count(*) from sessions s join kd_people p on p.id = s.user_id
                      where s.status = 'done' and s.ended_at >= since),
        'everyone',  (select count(*) from profiles where not disabled)
      )),
    'daily', coalesce((
      select jsonb_agg(x order by x.day) from (
        select lt::date as day, count(distinct user_id) as people, count(*) as events, count(distinct app_session) as visits
        from kd_ev where at >= since group by 1) x), '[]'),
    'weekly', coalesce((
      select jsonb_agg(x order by x.week) from (
        select date_trunc('week', lt)::date as week, count(distinct user_id) as people, count(*) as events
        from kd_ev where at >= since group by 1) x), '[]'),
    'monthly', coalesce((
      select jsonb_agg(x order by x.month) from (
        select date_trunc('month', lt)::date as month, count(distinct user_id) as people, count(*) as events
        from kd_ev where at >= since group by 1) x), '[]'),
    -- Of the people active in a week, how many came back the next week.
    'returning', coalesce((
      select jsonb_agg(x order by x.week) from (
        with uw as (select distinct user_id, date_trunc('week', lt)::date as week from kd_ev where at >= since)
        select a.week, count(*) as prev, count(b.user_id) as back
        from uw a left join uw b on b.user_id = a.user_id and b.week = a.week + 7
        where a.week + 7 <= date_trunc('week', now())::date
        group by a.week) x), '[]'),
    'workoutsWeekly', coalesce((
      select jsonb_agg(x order by x.week) from (
        select date_trunc('week', s.ended_at)::date as week, count(*) as workouts, count(distinct s.user_id) as people
        from sessions s join kd_people p on p.id = s.user_id
        where s.status = 'done' and s.ended_at >= since group by 1) x), '[]'),
    'features', coalesce((
      select jsonb_agg(x order by x.events desc, x.name) from (
        select name, count(*) as events, count(distinct user_id) as people
        from kd_ev where at >= since and name <> 'screen' group by name) x), '[]'),
    'screens', coalesce((
      select jsonb_agg(x order by x.events desc, x.screen) from (
        select screen, count(*) as events, count(distinct user_id) as people
        from kd_ev where at >= since and name = 'screen' and screen is not null group by screen) x), '[]'),
    -- dow 0 = Monday, hour 0 to 23, both local to the person.
    'heat', coalesce((
      select jsonb_agg(x) from (
        select (extract(isodow from lt)::int - 1) as dow, extract(hour from lt)::int as hour,
               count(*) as events, count(distinct app_session) as visits
        from kd_ev where at >= since group by 1, 2) x), '[]'),
    'visitMinutes', (
      select jsonb_build_object(
        'count', count(*),
        'median', coalesce(round((percentile_cont(0.5) within group (order by m))::numeric, 1), 0),
        'mean', coalesce(round(avg(m)::numeric, 1), 0))
      from (select extract(epoch from max(at) - min(at)) / 60 as m
            from kd_ev where at >= since and app_session is not null group by app_session) v),
    'peopleTotal', (select count(*) from kd_people),
    'people', coalesce((
      select jsonb_agg(x order by x.last_seen desc nulls last, x.name) from (
        select p.id, p.display_name as name, p.avatar_path, p.joined,
          (select max(e.at) from app_events e where e.user_id = p.id) as last_seen,
          -- Active days in each of the last 12 rolling weeks, newest first.
          (select coalesce(array_agg(coalesce(w.n, 0) order by g.k), '{}')
             from generate_series(0, 11) g(k)
             left join (select floor(extract(epoch from now() - at) / 604800)::int as k, count(distinct lt::date) as n
                        from kd_ev where user_id = p.id and at >= now() - interval '84 days' group by 1) w on w.k = g.k) as weeks,
          (select count(*) from kd_ev where user_id = p.id and at >= since) as events,
          (select count(distinct app_session) from kd_ev where user_id = p.id and at >= since) as visits,
          (select count(*) from sessions s where s.user_id = p.id and s.status = 'done' and s.ended_at >= since) as workouts
        from kd_people p
        order by last_seen desc nulls last, p.display_name
        limit lim) x), '[]')
  ) into out;
  return out;
end;
$$;

create or replace function admin_usage_person(member uuid, days int default 30)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  d     int := least(greatest(coalesce(days, 30), 1), 730);
  since timestamptz := now() - make_interval(days => d);
  out   jsonb;
begin
  if not is_admin() then
    raise exception 'Only the admin can see Insights' using errcode = '42501';
  end if;
  if not exists (select 1 from profiles where id = member) then
    return null;
  end if;

  with ev as (
    select e.name, e.screen, e.app_session, e.at, e.props, app_event_local(e.at, e.utc_offset) as lt
    from app_events e where e.user_id = member and e.at >= since
  )
  select jsonb_build_object(
    'days', d,
    'now', now(),
    'id', p.id,
    'name', p.display_name,
    'avatar_path', p.avatar_path,
    'joined', p.created_at,
    'last_seen', (select max(at) from app_events where user_id = member),
    'events', (select count(*) from ev),
    'visits', (select count(distinct app_session) from ev),
    'workouts', (select count(*) from sessions s where s.user_id = member and s.status = 'done' and s.ended_at >= since),
    'daily', coalesce((select jsonb_agg(x order by x.day) from (
        select lt::date as day, count(*) as events, count(distinct app_session) as visits from ev group by 1) x), '[]'),
    'features', coalesce((select jsonb_agg(x order by x.events desc, x.name) from (
        select name, count(*) as events from ev where name <> 'screen' group by name) x), '[]'),
    'screens', coalesce((select jsonb_agg(x order by x.events desc, x.screen) from (
        select screen, count(*) as events from ev where name = 'screen' and screen is not null group by screen) x), '[]'),
    'heat', coalesce((select jsonb_agg(x) from (
        select (extract(isodow from lt)::int - 1) as dow, extract(hour from lt)::int as hour, count(*) as events
        from ev group by 1, 2) x), '[]'),
    'recent', coalesce((select jsonb_agg(x order by x.at desc) from (
        select at, lt as local_at, name, screen, props from ev order by at desc limit 50) x), '[]')
  ) into out
  from profiles p where p.id = member;
  return out;
end;
$$;

revoke all on function admin_usage(int, boolean, int) from public, anon;
grant execute on function admin_usage(int, boolean, int) to authenticated;
revoke all on function admin_usage_person(uuid, int) from public, anon;
grant execute on function admin_usage_person(uuid, int) to authenticated;
