-- Kindred notifications, file 12. Run after 001 to 011.
-- Adds:
--   notifications   one row per thing you should know about, yours only.
--                   Made by the database as things happen:
--                     cheer    someone cheered your post (taking the cheer
--                              back removes it)
--                     comment  someone commented on your post
--                     reply    someone commented on a post you commented on
--                     joined   someone joined Kindred with your invite
--                   and by your own phone, for what it works out there:
--                     goal_deadline  a goal is due within a week
--                     phase_ready    your program phase is done, ready to review
--                   Nobody reads anyone else's notifications, admins
--                   included. You can mark yours read or delete them; the
--                   only thing you can change is read_at. Your phone can
--                   add only its own two kinds, for you, once per key.
--                   The switches under Settings > Notifications (prefs
--                   'notify' in user_settings, file 6) turn kinds off; the
--                   database checks them before it makes one.
--                   They go with the account (on delete cascade), and with
--                   the post, comment or goal they point at. Read ones older
--                   than 120 days are cleared nightly (pg_cron, file 11).
--   my_notifications(...)      yours, newest first, a page at a time; the
--                   cursor is the last row's (created_at, id). Each row
--                   carries who did it (name, handle, photo path) and a
--                   short line of the post or comment it is about.
--   unread_notifications()     how many are unread (the badge).
--   mark_notifications_read()  marks them all read.
--
-- Safe to run more than once.

create table if not exists notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles on delete cascade,
  kind        text not null check (kind in ('cheer', 'comment', 'reply', 'joined', 'goal_deadline', 'phase_ready')),
  actor_id    uuid references profiles on delete cascade,
  post_id     uuid references posts on delete cascade,
  comment_id  uuid references comments on delete cascade,
  goal_id     uuid references goals on delete cascade,
  key         text check (char_length(key) <= 200),     -- one notification per key
  data        jsonb not null default '{}' check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 2048),
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  unique (user_id, key)
);
create index if not exists notifications_list on notifications (user_id, created_at desc, id desc);
create index if not exists notifications_unread on notifications (user_id) where read_at is null;
create index if not exists notifications_actor on notifications (actor_id);
create index if not exists notifications_post on notifications (post_id);
create index if not exists notifications_comment on notifications (comment_id);
create index if not exists notifications_goal on notifications (goal_id);

alter table notifications enable row level security;

drop policy if exists notifications_read on notifications;
create policy notifications_read on notifications for select using (user_id = auth.uid());

drop policy if exists notifications_device on notifications;
create policy notifications_device on notifications for insert with check (
  user_id = auth.uid() and is_member()
  and kind in ('goal_deadline', 'phase_ready')
  and actor_id is null and post_id is null and comment_id is null and key is not null
  and (goal_id is null or exists (select 1 from goals g where g.id = goal_id and g.owner_id = auth.uid())));

drop policy if exists notifications_mark on notifications;
create policy notifications_mark on notifications for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());

drop policy if exists notifications_delete on notifications;
create policy notifications_delete on notifications for delete using (user_id = auth.uid());

-- Only read_at can change.
revoke update on notifications from anon, authenticated;
grant update (read_at) on notifications to authenticated;

-- Does this person want this kind? (Settings > Notifications; on unless switched off.)
create or replace function notify_wanted(uid uuid, what text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select s.prefs->'notify'->>what from user_settings s where s.user_id = uid), 'true') <> 'false'
$$;
revoke all on function notify_wanted(uuid, text) from public, anon, authenticated;

-- Cheers.
create or replace function notify_cheer() returns trigger
language plpgsql security definer set search_path = public as $$
declare owner uuid;
begin
  if tg_op = 'DELETE' then
    delete from notifications where kind = 'cheer' and post_id = old.post_id and actor_id = old.user_id;
    return old;
  end if;
  select p.user_id into owner from posts p where p.id = new.post_id;
  if owner is null or owner = new.user_id or not notify_wanted(owner, 'cheer') then return new; end if;
  insert into notifications (user_id, kind, actor_id, post_id, key)
    values (owner, 'cheer', new.user_id, new.post_id, 'cheer:' || new.post_id || ':' || new.user_id)
    on conflict (user_id, key) do nothing;
  return new;
end $$;
revoke all on function notify_cheer() from public, anon, authenticated;
drop trigger if exists likes_notify on likes;
create trigger likes_notify after insert or delete on likes for each row execute function notify_cheer();

-- Comments: the post's author, and (as a reply) up to 50 others who
-- commented on it before. Never the person commenting.
create or replace function notify_comment() returns trigger
language plpgsql security definer set search_path = public as $$
declare owner uuid;
begin
  select p.user_id into owner from posts p where p.id = new.post_id;
  if owner is null then return new; end if;
  if owner <> new.user_id and notify_wanted(owner, 'comment') then
    insert into notifications (user_id, kind, actor_id, post_id, comment_id)
      values (owner, 'comment', new.user_id, new.post_id, new.id);
  end if;
  insert into notifications (user_id, kind, actor_id, post_id, comment_id)
    select x.user_id, 'reply', new.user_id, new.post_id, new.id
    from (select distinct c.user_id from comments c
          where c.post_id = new.post_id and c.id <> new.id
            and c.user_id <> new.user_id and c.user_id <> owner
          limit 50) x
    where notify_wanted(x.user_id, 'comment');
  return new;
end $$;
revoke all on function notify_comment() from public, anon, authenticated;
drop trigger if exists comments_notify on comments;
create trigger comments_notify after insert on comments for each row execute function notify_comment();

-- Someone joined with your invite (redeem_invite, file 3).
create or replace function notify_joined() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.used_by is not null and old.used_by is null and new.created_by is not null
     and new.created_by <> new.used_by and notify_wanted(new.created_by, 'joined') then
    insert into notifications (user_id, kind, actor_id, key)
      values (new.created_by, 'joined', new.used_by, 'joined:' || new.used_by)
      on conflict (user_id, key) do nothing;
  end if;
  return new;
end $$;
revoke all on function notify_joined() from public, anon, authenticated;
drop trigger if exists invites_notify on invites;
create trigger invites_notify after update of used_by on invites for each row execute function notify_joined();

-- Your notifications, a page at a time. Runs as its owner to add the
-- actor's name and photo, but only ever returns the caller's own rows.
create or replace function my_notifications(before_at timestamptz default null, before_id uuid default null, page_size int default 30)
returns table (id uuid, kind text, created_at timestamptz, read_at timestamptz, actor_id uuid,
  actor_name text, actor_handle text, actor_avatar text, post_id uuid, post_kind text,
  post_line text, comment_line text, goal_id uuid, data jsonb)
language sql stable security definer set search_path = public as $$
  select n.id, n.kind, n.created_at, n.read_at, n.actor_id,
    a.display_name, a.handle, a.avatar_path,
    n.post_id, p.kind,
    left(case p.kind when 'workout' then p.body->>'name' when 'goal_hit' then p.body->>'title' else p.caption end, 80),
    left(c.body, 140),
    n.goal_id, n.data
  from notifications n
  left join profiles a on a.id = n.actor_id
  left join posts p on p.id = n.post_id
  left join comments c on c.id = n.comment_id
  where n.user_id = auth.uid()
    and (before_at is null or (n.created_at, n.id) < (before_at, before_id))
  order by n.created_at desc, n.id desc
  limit least(greatest(coalesce(page_size, 30), 1), 100)
$$;
revoke all on function my_notifications(timestamptz, uuid, int) from public, anon;
grant execute on function my_notifications(timestamptz, uuid, int) to authenticated;

create or replace function unread_notifications() returns int
language sql stable security invoker set search_path = public as $$
  select count(*)::int from (select 1 from notifications
    where user_id = auth.uid() and read_at is null limit 100) x
$$;
revoke all on function unread_notifications() from public, anon;
grant execute on function unread_notifications() to authenticated;

create or replace function mark_notifications_read() returns void
language sql volatile security invoker set search_path = public as $$
  update notifications set read_at = now() where user_id = auth.uid() and read_at is null
$$;
revoke all on function mark_notifications_read() from public, anon;
grant execute on function mark_notifications_read() to authenticated;

-- Nightly: clear read notifications older than 120 days (needs pg_cron,
-- file 11; skipped with a notice if it is not on).
do $$
begin
  begin
    execute 'select cron.unschedule($1)' using 'kindred-notifications-trim';
  exception when others then null;
  end;
  execute 'select cron.schedule($1, $2, $3)' using 'kindred-notifications-trim', '23 4 * * *',
    'delete from public.notifications where read_at is not null and created_at < now() - interval ''120 days''';
exception when others then raise notice 'pg_cron not available, old notifications are kept: %', sqlerrm;
end $$;
