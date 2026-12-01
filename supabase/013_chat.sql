-- Kindred chat, file 13. Run after 001 to 012.
-- Private messages between two members.
-- Adds:
--   conversations   one per pair of members (a < b), with when each of
--                   them last read it. Only the two can read it. Made only
--                   by start_chat().
--   messages        what they wrote. Only the two people in the
--                   conversation can read them; nobody else, admins
--                   included (no policy here names admins). The sender can
--                   delete their own message; nobody can edit one.
--                   Kindred never records message text in usage events.
--                   Messages are not end-to-end encrypted: like every table,
--                   they sit in the database, which only the project's
--                   owner can open from the Supabase dashboard.
--   blocks          people you blocked. Either side blocking stops new
--                   messages and new conversations both ways. Only you see
--                   your blocks.
--   start_chat(other)            your conversation with them (made the first
--                   time). Refused when either of you blocked the other,
--                   when they are not an active member, or (for a new
--                   conversation) when their profile is private.
--   my_chats(...)                your conversations, latest first, a page at
--                   a time (cursor: last_at, id), with the other person's
--                   name and photo, the last message and how many are unread.
--   chat_messages(...)           one conversation's messages, newest first, a
--                   page at a time (cursor: created_at, id), or only the ones
--                   after a time (for new messages while it is open).
--   mark_chat_read(cid)          you have read it up to now.
--   unread_chats()               conversations with something unread (the badge).
-- Everything goes with the account (on delete cascade).
--
-- Safe to run more than once.

create table if not exists conversations (
  id          uuid primary key default gen_random_uuid(),
  a           uuid not null references profiles on delete cascade,
  b           uuid not null references profiles on delete cascade,
  a_read_at   timestamptz,
  b_read_at   timestamptz,
  created_at  timestamptz not null default now(),
  last_at     timestamptz not null default now(),
  check (a < b),
  unique (a, b)
);
create index if not exists conversations_a on conversations (a, last_at desc, id desc);
create index if not exists conversations_b on conversations (b, last_at desc, id desc);

create table if not exists messages (
  id               uuid primary key,                 -- made on the phone, so a resend is not a second message
  conversation_id  uuid not null references conversations on delete cascade,
  sender_id        uuid not null references profiles on delete cascade,
  body             text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at       timestamptz not null default now()
);
create index if not exists messages_list on messages (conversation_id, created_at desc, id desc);
create index if not exists messages_sender on messages (sender_id);

create table if not exists blocks (
  blocker_id  uuid not null references profiles on delete cascade,
  blocked_id  uuid not null references profiles on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists blocks_blocked on blocks (blocked_id);

alter table conversations enable row level security;
alter table messages enable row level security;
alter table blocks enable row level security;

-- Is this you, in this conversation?
create or replace function in_chat(cid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from conversations c where c.id = cid and auth.uid() in (c.a, c.b))
$$;

-- Did either of these two block the other?
create or replace function chat_blocked(x uuid, y uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from blocks where (blocker_id = x and blocked_id = y) or (blocker_id = y and blocked_id = x))
$$;
revoke all on function chat_blocked(uuid, uuid) from public, anon;
grant execute on function chat_blocked(uuid, uuid) to authenticated;

drop policy if exists conversations_read on conversations;
create policy conversations_read on conversations for select using (auth.uid() in (a, b));
-- Made only by start_chat(); read marks only by mark_chat_read().
revoke insert, update, delete on conversations from anon, authenticated;

drop policy if exists messages_read on messages;
create policy messages_read on messages for select using (in_chat(conversation_id));

drop policy if exists messages_send on messages;
create policy messages_send on messages for insert with check (
  sender_id = auth.uid() and is_member() and in_chat(conversation_id)
  and not exists (
    select 1 from conversations c
    where c.id = conversation_id
      and (chat_blocked(c.a, c.b)
        or exists (select 1 from profiles p where p.id in (c.a, c.b) and p.disabled))));

drop policy if exists messages_unsend on messages;
create policy messages_unsend on messages for delete using (sender_id = auth.uid());

revoke update on messages from anon, authenticated;

drop policy if exists blocks_own on blocks;
create policy blocks_own on blocks for all
  using (blocker_id = auth.uid())
  with check (blocker_id = auth.uid() and is_member());

-- A new message moves its conversation to the top.
create or replace function chat_touch() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update conversations set last_at = new.created_at,
    a_read_at = case when a = new.sender_id then new.created_at else a_read_at end,
    b_read_at = case when b = new.sender_id then new.created_at else b_read_at end
  where id = new.conversation_id;
  return new;
end $$;
revoke all on function chat_touch() from public, anon, authenticated;
drop trigger if exists messages_touch on messages;
create trigger messages_touch after insert on messages for each row execute function chat_touch();

-- Stop the clock from being set by phones: messages get the server's time.
create or replace function chat_stamp() returns trigger
language plpgsql as $$
begin
  new.created_at := now();
  return new;
end $$;
drop trigger if exists messages_stamp on messages;
create trigger messages_stamp before insert on messages for each row execute function chat_stamp();

create or replace function start_chat(other uuid) returns uuid
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid(); lo uuid; hi uuid; cid uuid;
begin
  if me is null or not is_member() then raise exception 'Join Kindred first' using errcode = '42501'; end if;
  if other is null or other = me then raise exception 'Pick someone else to message' using errcode = '22023'; end if;
  if not exists (select 1 from profiles where id = other and not disabled) then
    raise exception 'That member is not on Kindred any more' using errcode = 'P0002';
  end if;
  if chat_blocked(me, other) then raise exception 'You can''t message this member' using errcode = '42501'; end if;
  lo := least(me, other); hi := greatest(me, other);
  select id into cid from conversations where a = lo and b = hi;
  if cid is not null then return cid; end if;
  if exists (select 1 from profiles where id = other and visibility = 'private') then
    raise exception 'This member''s profile is private' using errcode = '42501';
  end if;
  insert into conversations (a, b) values (lo, hi)
    on conflict (a, b) do update set a = excluded.a
    returning id into cid;
  return cid;
end $$;
revoke all on function start_chat(uuid) from public, anon;
grant execute on function start_chat(uuid) to authenticated;

create or replace function my_chats(before_at timestamptz default null, before_id uuid default null, page_size int default 30)
returns table (id uuid, other_id uuid, other_name text, other_handle text, other_avatar text, last_at timestamptz,
  last_body text, last_mine boolean, unread int, blocked boolean)
language sql stable security definer set search_path = public as $$
  select c.id, o.id, o.display_name, o.handle, o.avatar_path, c.last_at,
    left(m.body, 120), m.sender_id = auth.uid(),
    (select count(*)::int from (select 1 from messages x
       where x.conversation_id = c.id and x.sender_id <> auth.uid()
         and x.created_at > coalesce(case when c.a = auth.uid() then c.a_read_at else c.b_read_at end, '-infinity')
       limit 99) u),
    chat_blocked(c.a, c.b)
  from conversations c
  join profiles o on o.id = case when c.a = auth.uid() then c.b else c.a end
  left join lateral (select x.body, x.sender_id from messages x where x.conversation_id = c.id
    order by x.created_at desc, x.id desc limit 1) m on true
  where auth.uid() in (c.a, c.b)
    and exists (select 1 from messages x where x.conversation_id = c.id)
    and (before_at is null or (c.last_at, c.id) < (before_at, before_id))
  order by c.last_at desc, c.id desc
  limit least(greatest(coalesce(page_size, 30), 1), 100)
$$;
revoke all on function my_chats(timestamptz, uuid, int) from public, anon;
grant execute on function my_chats(timestamptz, uuid, int) to authenticated;

-- One conversation: the other person, and whether either of you blocked.
create or replace function chat_info(cid uuid)
returns table (id uuid, other_id uuid, other_name text, other_handle text, other_avatar text,
  blocked boolean, i_blocked boolean, other_read_at timestamptz)
language sql stable security definer set search_path = public as $$
  select c.id, o.id, o.display_name, o.handle, o.avatar_path, chat_blocked(c.a, c.b),
    exists (select 1 from blocks k where k.blocker_id = auth.uid() and k.blocked_id = o.id),
    case when c.a = auth.uid() then c.b_read_at else c.a_read_at end
  from conversations c
  join profiles o on o.id = case when c.a = auth.uid() then c.b else c.a end
  where c.id = cid and auth.uid() in (c.a, c.b)
$$;
revoke all on function chat_info(uuid) from public, anon;
grant execute on function chat_info(uuid) to authenticated;

create or replace function chat_messages(cid uuid, before_at timestamptz default null, before_id uuid default null,
  after_at timestamptz default null, page_size int default 40)
returns table (id uuid, sender_id uuid, body text, created_at timestamptz)
language sql stable security invoker set search_path = public as $$
  select m.id, m.sender_id, m.body, m.created_at from messages m
  where m.conversation_id = cid
    and (before_at is null or (m.created_at, m.id) < (before_at, before_id))
    and (after_at is null or m.created_at > after_at)
  order by m.created_at desc, m.id desc
  limit least(greatest(coalesce(page_size, 40), 1), 100)
$$;
revoke all on function chat_messages(uuid, timestamptz, uuid, timestamptz, int) from public, anon;
grant execute on function chat_messages(uuid, timestamptz, uuid, timestamptz, int) to authenticated;

create or replace function mark_chat_read(cid uuid) returns void
language sql volatile security definer set search_path = public as $$
  update conversations set
    a_read_at = case when a = auth.uid() then now() else a_read_at end,
    b_read_at = case when b = auth.uid() then now() else b_read_at end
  where id = cid and auth.uid() in (a, b)
$$;
revoke all on function mark_chat_read(uuid) from public, anon;
grant execute on function mark_chat_read(uuid) to authenticated;

create or replace function unread_chats() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from (
    select 1 from conversations c
    where auth.uid() in (c.a, c.b)
      and exists (select 1 from messages x where x.conversation_id = c.id and x.sender_id <> auth.uid()
        and x.created_at > coalesce(case when c.a = auth.uid() then c.a_read_at else c.b_read_at end, '-infinity'))
    limit 99) u
$$;
revoke all on function unread_chats() from public, anon;
grant execute on function unread_chats() to authenticated;
