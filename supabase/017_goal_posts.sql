-- Kindred goal accountability, file 17. Run after 001 to 016.
-- Goals your tribe can hold you to. Until now only a hit goal made a post.
-- Now a shared goal shows on the timeline when you:
--   goal_set     set it (an edit on the same day changes that post)
--   goal_missed  miss it: its date passed before you hit it (once per date)
--   goal_update  change its target or date, or reset it after a miss
--                (edits within a day of the last change make one post)
--   goal_hit     hit it (file 8, unchanged)
-- Every goal post is made by the database, never by the app, and follows
-- its goal: shared or private together, and gone if the goal is deleted.
-- A private goal's posts are private (only you see them on your profile).
-- Bodies hold the goal's title, its shareable line and percent, and the
-- dates; a body weight goal still shares only the change, never a weight.
--
-- Notifications gain 'goal_missed', which your phone adds once per goal and
-- date when it marks a goal missed, asking you to reset it or close it out.
-- my_notifications() names the goal for every kind of goal post.
--
-- Safe to run more than once.

-- A goal can now have more than one post. Only its hit post stays one.
alter table posts drop constraint if exists posts_goal_id_key;
create unique index if not exists posts_goal_hit_one on posts (goal_id) where kind = 'goal_hit';
create index if not exists posts_goal on posts (goal_id);

alter table posts drop constraint if exists posts_kind_check;
alter table posts add constraint posts_kind_check check (
  (kind = 'workout' and session_id is not null)
  or (kind in ('goal_hit', 'goal_set', 'goal_missed', 'goal_update') and goal_id is not null)
  or (kind = 'note' and session_id is null and goal_id is null and char_length(btrim(coalesce(caption, ''))) between 1 and 500));

-- File 8's hit post, now one of several goal posts.
create or replace function goal_post() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'achieved' then
    insert into posts (user_id, kind, goal_id, body, visibility, created_at)
    values (new.owner_id, 'goal_hit', new.id,
      jsonb_build_object('title', new.title, 'kind', new.kind, 'line', coalesce(new.public->>'line', '')),
      new.visibility, coalesce(new.achieved_at, now()))
    on conflict (goal_id) where kind = 'goal_hit' do update
      set body = excluded.body, visibility = excluded.visibility
      where posts.body is distinct from excluded.body or posts.visibility is distinct from excluded.visibility;
  else
    delete from posts where goal_id = new.id and kind = 'goal_hit';
  end if;
  return null;
end $$;
revoke all on function goal_post() from public, anon, authenticated;

-- Set, missed, changed.
create or replace function goal_events() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  b jsonb;
  prev record;
begin
  b := jsonb_build_object('title', new.title, 'kind', new.kind,
    'line', coalesce(new.public->>'line', ''),
    'pct', case when jsonb_typeof(new.public->'pct') = 'number' then new.public->'pct' else '0'::jsonb end,
    'due_on', new.due_on);

  if tg_op = 'INSERT' then
    if new.status in ('active', 'missed') then
      insert into posts (user_id, kind, goal_id, body, visibility, created_at)
        values (new.owner_id, 'goal_set', new.id, b, new.visibility, coalesce(new.created_at, now()));
    end if;
    if new.status = 'missed' then
      insert into posts (user_id, kind, goal_id, body, visibility)
        values (new.owner_id, 'goal_missed', new.id, b, new.visibility);
    end if;
    return null;
  end if;

  -- Goal posts are shared or private with their goal (the hit post: goal_post).
  if new.visibility is distinct from old.visibility then
    update posts set visibility = new.visibility
      where goal_id = new.id and kind in ('goal_set', 'goal_missed', 'goal_update');
  end if;

  if new.status = 'missed' and old.status is distinct from 'missed' then
    -- One miss per date: missing, moving the date back and forth, and missing
    -- again on the same date does not post it twice.
    if not exists (select 1 from posts where goal_id = new.id and kind = 'goal_missed'
                   and body->>'due_on' is not distinct from new.due_on::text) then
      insert into posts (user_id, kind, goal_id, body, visibility)
        values (new.owner_id, 'goal_missed', new.id, b, new.visibility);
    end if;
  elsif new.status = 'active'
        and (old.status = 'missed' or new.title is distinct from old.title or new.due_on is distinct from old.due_on) then
    select id, kind, body, created_at into prev from posts
      where goal_id = new.id order by created_at desc, id desc limit 1;
    if old.status <> 'missed' and prev.id is not null and prev.kind in ('goal_set', 'goal_update')
       and prev.created_at > now() - interval '1 day' then
      -- Fine-tuning soon after: change that post, keep what it said it was.
      update posts set body = b || case when prev.kind = 'goal_set' then '{}'::jsonb else jsonb_strip_nulls(jsonb_build_object(
          'prev_title', coalesce(prev.body->'prev_title', case when new.title is distinct from old.title then to_jsonb(old.title) end),
          'prev_due', coalesce(prev.body->'prev_due', case when new.due_on is distinct from old.due_on then to_jsonb(old.due_on) end),
          'reset', prev.body->'reset')) end
        where id = prev.id;
    else
      insert into posts (user_id, kind, goal_id, body, visibility)
        values (new.owner_id, 'goal_update', new.id, b || jsonb_strip_nulls(jsonb_build_object(
          'prev_title', case when new.title is distinct from old.title then old.title end,
          'prev_due', case when new.due_on is distinct from old.due_on then old.due_on end,
          'reset', case when old.status = 'missed' then true end)), new.visibility);
    end if;
  end if;
  return null;
end $$;
revoke all on function goal_events() from public, anon, authenticated;

drop trigger if exists goals_events on goals;
create trigger goals_events after insert or update of status, visibility, title, due_on on goals
  for each row execute function goal_events();

-- Goals set before this file: their set post (dated when they were set), and
-- a missed post for goals missed in the last 30 days.
insert into posts (user_id, kind, goal_id, body, visibility, created_at)
  select g.owner_id, 'goal_set', g.id,
    jsonb_build_object('title', g.title, 'kind', g.kind, 'line', coalesce(g.public->>'line', ''),
      'pct', case when jsonb_typeof(g.public->'pct') = 'number' then g.public->'pct' else '0'::jsonb end, 'due_on', g.due_on),
    g.visibility, g.created_at
  from goals g
  where g.status in ('active', 'missed')
    and not exists (select 1 from posts p where p.goal_id = g.id and p.kind = 'goal_set');
insert into posts (user_id, kind, goal_id, body, visibility)
  select g.owner_id, 'goal_missed', g.id,
    jsonb_build_object('title', g.title, 'kind', g.kind, 'line', coalesce(g.public->>'line', ''),
      'pct', case when jsonb_typeof(g.public->'pct') = 'number' then g.public->'pct' else '0'::jsonb end, 'due_on', g.due_on),
    g.visibility
  from goals g
  where g.status = 'missed' and g.due_on >= current_date - 30
    and not exists (select 1 from posts p where p.goal_id = g.id and p.kind = 'goal_missed');

-- Notifications: your phone may add 'goal_missed' (once per key).
alter table notifications drop constraint if exists notifications_kind_check;
alter table notifications add constraint notifications_kind_check check (
  kind in ('cheer', 'comment', 'reply', 'joined', 'goal_deadline', 'goal_missed', 'phase_ready'));

drop policy if exists notifications_device on notifications;
create policy notifications_device on notifications for insert with check (
  user_id = auth.uid() and is_member()
  and kind in ('goal_deadline', 'goal_missed', 'phase_ready')
  and actor_id is null and post_id is null and comment_id is null and key is not null
  and (goal_id is null or exists (select 1 from goals g where g.id = goal_id and g.owner_id = auth.uid())));

-- File 12's list, naming the goal for every goal post.
create or replace function my_notifications(before_at timestamptz default null, before_id uuid default null, page_size int default 30)
returns table (id uuid, kind text, created_at timestamptz, read_at timestamptz, actor_id uuid,
  actor_name text, actor_handle text, actor_avatar text, post_id uuid, post_kind text,
  post_line text, comment_line text, goal_id uuid, data jsonb)
language sql stable security definer set search_path = public as $$
  select n.id, n.kind, n.created_at, n.read_at, n.actor_id,
    a.display_name, a.handle, a.avatar_path,
    n.post_id, p.kind,
    left(case when p.kind = 'workout' then p.body->>'name'
              when p.kind like 'goal\_%' then p.body->>'title'
              else p.caption end, 80),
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
