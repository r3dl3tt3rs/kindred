-- Kindred accounts and sync, file 3. Run after 001 and 002.
-- Adds: plan items stored inline, invite roles, and redeem_invite(), the only
-- way a signed-in person becomes a member (gets a profiles row).

-- Plans keep their exercise list inline, like sessions do. template_items
-- stays for shared library templates later.
alter table workout_templates add column if not exists items jsonb not null default '[]';

-- An invite can make the person an admin (used once, for the owner).
alter table invites add column if not exists role text not null default 'member'
  check (role in ('member', 'admin'));

-- Redeem an invite code: checks it, marks it used, creates the profile.
-- Runs as the table owner so it can write rows the caller cannot.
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
  update invites set used_by = auth.uid(), used_at = now() where code = inv.code;
  return me;
end $$;

revoke all on function redeem_invite(text, text) from public;
grant execute on function redeem_invite(text, text) to authenticated;
