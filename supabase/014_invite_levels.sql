-- Kindred invite levels, file 14. Run after 001 to 013.
--
-- Three levels decide who can invite people to Kindred:
--   Admin       profiles.role = 'admin'. Invites Ambassadors or Members.
--   Ambassador  invites Members only.
--   Member      joins and uses Kindred, cannot invite. The default.
-- Names shown in the app live in KD.config.accessLevels (admins only see them).
--
-- A person's level is kept in its own table that only admins can read,
-- because profiles is readable by every member. Nobody but an admin can
-- find out their own level or anyone else's; the app only asks
-- can_invite(), which answers yes or no.
--
-- Everyone who joined before this file has no row, which means Member.
-- Admins change a level from a member's profile in the app.

create table if not exists member_levels (
  user_id    uuid primary key references profiles on delete cascade,
  level      text not null default 'member' check (level in ('ambassador', 'member')),
  set_by     uuid references profiles on delete set null,
  updated_at timestamptz not null default now()
);
alter table member_levels enable row level security;
drop policy if exists member_levels_admin on member_levels;
create policy member_levels_admin on member_levels for all using (is_admin()) with check (is_admin());

-- The level an invite gives the person who redeems it.
alter table invites add column if not exists level text not null default 'member'
  check (level in ('ambassador', 'member'));

-- Can the caller make invites? Yes for admins and Ambassadors. Says yes or
-- no only, never the level.
create or replace function can_invite() returns boolean
language sql stable security definer set search_path = public as $$
  select is_admin() or exists (
    select 1 from member_levels l join profiles p on p.id = l.user_id
     where l.user_id = auth.uid() and l.level = 'ambassador' and not p.disabled)
$$;
revoke all on function can_invite() from public, anon;
grant execute on function can_invite() to authenticated;

-- invites: admins keep full access (file 2). Ambassadors read and cancel
-- their own unused invites and make Member invites only: never an admin
-- or Ambassador invite, never one already used, at most 31 days long.
drop policy if exists invites_admin on invites;
create policy invites_admin on invites for all using (is_admin()) with check (is_admin());

drop policy if exists invites_ambassador_read on invites;
create policy invites_ambassador_read on invites for select
  using (created_by = auth.uid() and can_invite());

drop policy if exists invites_ambassador_make on invites;
create policy invites_ambassador_make on invites for insert
  with check (created_by = auth.uid() and can_invite()
              and role = 'member' and level = 'member'
              and used_by is null and used_at is null
              and expires_at is not null and expires_at <= now() + interval '31 days');

drop policy if exists invites_ambassador_cancel on invites;
create policy invites_ambassador_cancel on invites for delete
  using (created_by = auth.uid() and used_by is null and can_invite());

-- Redeem an invite code (file 3), now also giving the invite's level.
create or replace function redeem_invite(invite_code text, name text)
returns profiles
language plpgsql security definer set search_path = public as $$
declare
  inv invites;
  me  profiles;
begin
  if auth.uid() is null then
    raise exception 'Sign in first';
  end if;
  select * into me from profiles where id = auth.uid();
  if found then
    return me;                                  -- already a member
  end if;
  select * into inv from invites
   where code = trim(invite_code)
     and used_by is null
     and (expires_at is null or expires_at > now())
   for update;
  if not found then
    raise exception 'That invite code is not valid or was already used';
  end if;
  insert into profiles (id, display_name, role)
    values (auth.uid(), left(coalesce(nullif(trim(name), ''), 'Member'), 60), inv.role)
    returning * into me;
  if inv.level = 'ambassador' and inv.role = 'member' then
    insert into member_levels (user_id, level, set_by)
      values (auth.uid(), 'ambassador', inv.created_by)
      on conflict (user_id) do update set level = excluded.level, set_by = excluded.set_by, updated_at = now();
  end if;
  update invites set used_by = auth.uid(), used_at = now() where code = inv.code;
  return me;
end $$;

revoke all on function redeem_invite(text, text) from public;
grant execute on function redeem_invite(text, text) to authenticated;
