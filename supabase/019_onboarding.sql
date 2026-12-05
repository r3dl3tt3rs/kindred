-- Kindred onboarding, file 19. Run after 001 to 018.
-- Adds:
--   invite_preview(code)  what the invite landing page shows before anyone
--                   signs in: whether the code still works and the first
--                   name of who sent it. Anyone holding the code may ask
--                   (the code is the secret, like the link it came in).
--                   Never returns the inviter's id, email or anything else.
--   admin_members(...)  the admin Members list: every member with their
--                   level, joined date, last active, visits, total time in
--                   the app, workouts logged and who invited them, newest
--                   first, a page at a time (cursor: joined, id). Admins only;
--                   reads app_events and sessions on the server and returns
--                   counts, never content.
--
-- Safe to run more than once.

create or replace function invite_preview(invite_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  inv invites;
  who text;
begin
  select * into inv from invites where code = trim(coalesce(invite_code, ''));
  if not found then
    return jsonb_build_object('status', 'unknown');
  end if;
  select display_name into who from profiles where id = inv.created_by and not disabled;
  return jsonb_build_object(
    'status', case
      when inv.used_by is not null or inv.used_at is not null then 'used'
      when inv.expires_at is not null and inv.expires_at <= now() then 'expired'
      else 'open' end,
    -- First word of the inviter's display name only.
    'from', nullif(split_part(trim(coalesce(who, '')), ' ', 1), ''));
end;
$$;

revoke all on function invite_preview(text) from public;
grant execute on function invite_preview(text) to anon, authenticated;

create or replace function admin_members(before_at timestamptz default null, before_id uuid default null, page_size int default 50)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  lim int := least(greatest(coalesce(page_size, 50), 1), 200);
  out jsonb;
begin
  if not is_admin() then
    raise exception 'Only the admin can see members' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(x order by x.joined desc, x.id desc), '[]') into out from (
    select p.id, p.display_name as name, p.avatar_path, p.created_at as joined, p.disabled,
      case when p.role = 'admin' then 'admin' else coalesce(l.level, 'member') end as level,
      (select max(e.at) from app_events e where e.user_id = p.id) as last_seen,
      (select count(distinct e.app_session) from app_events e where e.user_id = p.id and e.app_session is not null) as visits,
      -- Time in the app: each visit runs from its first event to its last
      -- (a visit ends after 30 minutes away, js/features/usage.js).
      (select coalesce(round(sum(v.s))::int, 0) from (
         select extract(epoch from max(e.at) - min(e.at)) as s
         from app_events e where e.user_id = p.id and e.app_session is not null
         group by e.app_session) v) as seconds,
      (select count(*) from sessions s where s.user_id = p.id and s.status = 'done') as workouts,
      (select nullif(ip.display_name, '') from invites i join profiles ip on ip.id = i.created_by
        where i.used_by = p.id order by i.used_at desc nulls last limit 1) as invited_by
    from profiles p
    left join member_levels l on l.user_id = p.id
    where before_at is null or (p.created_at, p.id) < (before_at, before_id)
    order by p.created_at desc, p.id desc
    limit lim) x;
  return out;
end;
$$;

revoke all on function admin_members(timestamptz, uuid, int) from public, anon;
grant execute on function admin_members(timestamptz, uuid, int) to authenticated;
