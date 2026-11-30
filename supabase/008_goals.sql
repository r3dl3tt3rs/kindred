-- Kindred goals, file 8. Run after 001 to 007.
-- Adds:
--   goals         goals you set: a lift (weight or reps on one exercise),
--                 consistency (workouts a week for some weeks, or a total)
--                 or body weight (lose or gain to a number).
--                 Only the owner reads or changes the table itself. The
--                 target and the numbers behind it (target, progress) stay
--                 private. Shared goals (visibility 'members', the default)
--                 show their title and the public part (public: a percent
--                 and one line; for body weight only the change, never the
--                 weight) through member_goals, below.
--   member_goals  the shareable part of goals, for other members: shared
--                 goals of profiles that are not private. Runs as its owner,
--                 so it can read past the owner-only rule, and returns only
--                 these columns. Your own goals always show.
--   weigh_ins     your weigh-ins, for body weight goals. Owner-only.
--   posts         (drafted in file 1 for workouts) gain a kind: 'goal_hit'
--                 posts are made by the database, never by the app, when a
--                 goal is hit; they follow the goal (title, shared or
--                 private) and go if the goal is deleted or no longer hit.
--                 Posts gain their own shared or private switch, and members
--                 now see only shared posts from profiles that are not
--                 private (before, every member saw every post).
--   likes         the cheers (double-tap) and comments now need a post you
--                 can see, to read or to add.
--
-- Safe to run more than once.

create table if not exists goals (
  id           uuid primary key,                 -- made on the device
  owner_id     uuid not null references profiles on delete cascade,
  kind         text not null check (kind in ('lift', 'consistency', 'body')),
  title        text not null check (char_length(title) between 1 and 80),
  target       jsonb not null default '{}' check (jsonb_typeof(target) = 'object'),
  progress     jsonb not null default '{}' check (jsonb_typeof(progress) = 'object'),
  public       jsonb not null default '{}' check (jsonb_typeof(public) = 'object'),
  visibility   text not null default 'members' check (visibility in ('members', 'private')),
  status       text not null default 'active' check (status in ('active', 'achieved', 'missed', 'ended')),
  starts_on    date not null default current_date,
  due_on       date,
  achieved_at  timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (pg_column_size(target) + pg_column_size(progress) + pg_column_size(public) < 16384),
  check (pg_column_size(public) < 2048)
);
create index if not exists goals_owner on goals (owner_id);

create table if not exists weigh_ins (
  id           uuid primary key,                 -- made on the device
  user_id      uuid not null references profiles on delete cascade,
  weight_kg    numeric(5,1) not null check (weight_kg between 20 and 400),
  measured_at  timestamptz not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists weigh_ins_user on weigh_ins (user_id, measured_at);

-- Posts (file 1) were drafted for workouts only. They now also hold goal
-- hits, carry their own shared or private switch, and keep a small body.
alter table posts add column if not exists kind text not null default 'workout';
alter table posts add column if not exists goal_id uuid unique references goals on delete cascade;
alter table posts add column if not exists body jsonb not null default '{}';
alter table posts add column if not exists visibility text not null default 'members';
alter table posts alter column session_id drop not null;
alter table posts drop constraint if exists posts_kind_check;
alter table posts add constraint posts_kind_check check (
  (kind = 'workout' and session_id is not null) or (kind = 'goal_hit' and goal_id is not null));
alter table posts drop constraint if exists posts_visibility_check;
alter table posts add constraint posts_visibility_check check (visibility in ('members', 'private'));
alter table posts drop constraint if exists posts_body_check;
alter table posts add constraint posts_body_check check (jsonb_typeof(body) = 'object' and pg_column_size(body) < 4096);
-- The timeline reads newest first, a page at a time.
create index if not exists posts_feed_order on posts (created_at desc, id);
create index if not exists posts_user on posts (user_id, created_at desc);
create index if not exists likes_user on likes (user_id);

drop trigger if exists goals_updated on goals;
create trigger goals_updated before update on goals for each row execute function set_updated_at();
drop trigger if exists weigh_ins_updated on weigh_ins;
create trigger weigh_ins_updated before update on weigh_ins for each row execute function set_updated_at();

-- Row level security on every new table.
alter table goals     enable row level security;
alter table weigh_ins enable row level security;

drop policy if exists goals_own on goals;
create policy goals_own on goals for all
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and is_member());

drop policy if exists weigh_ins_own on weigh_ins;
create policy weigh_ins_own on weigh_ins for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and is_member());

-- Posts: yours always; others' when shared and their profile is not private
-- (file 2 let every member read every post). Goal-hit posts are made only by
-- the trigger below: you can write and edit only workout posts, and delete
-- any of your own.
drop policy if exists posts_read on posts;
create policy posts_read on posts for select using (
  user_id = auth.uid()
  or (is_member() and visibility = 'members' and exists (
    select 1 from profiles p where p.id = posts.user_id and p.visibility = 'members' and not p.disabled)));

-- owns_session reads sessions without their rules: file 2's check read
-- sessions, whose rule reads posts, which Postgres rejects as a loop.
create or replace function owns_session(sid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from sessions where id = sid and user_id = auth.uid())
$$;

drop policy if exists posts_insert on posts;
create policy posts_insert on posts for insert with check (
  kind = 'workout' and user_id = auth.uid() and is_member() and owns_session(session_id));

drop policy if exists posts_update on posts;
create policy posts_update on posts for update using (user_id = auth.uid() and kind = 'workout')
  with check (user_id = auth.uid() and kind = 'workout');

-- Likes are the cheers (double-tap). Seen by whoever can see the post; given
-- only as yourself, only by members, only on a post you can see. Comments
-- follow the same rule for reading and writing.
drop policy if exists likes_read on likes;
create policy likes_read on likes for select using (
  exists (select 1 from posts where posts.id = likes.post_id));

drop policy if exists likes_insert on likes;
create policy likes_insert on likes for insert with check (
  user_id = auth.uid() and is_member() and exists (select 1 from posts where posts.id = likes.post_id));

drop policy if exists comments_read on comments;
create policy comments_read on comments for select using (
  exists (select 1 from posts where posts.id = comments.post_id));

drop policy if exists comments_insert on comments;
create policy comments_insert on comments for insert with check (
  user_id = auth.uid() and is_member() and exists (select 1 from posts where posts.id = comments.post_id));

-- A goal that is hit gets a post; the post follows the goal.
create or replace function goal_post() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'achieved' then
    insert into posts (user_id, kind, goal_id, body, visibility, created_at)
    values (new.owner_id, 'goal_hit', new.id,
      jsonb_build_object('title', new.title, 'kind', new.kind, 'line', coalesce(new.public->>'line', '')),
      new.visibility, coalesce(new.achieved_at, now()))
    on conflict (goal_id) do update
      set body = excluded.body, visibility = excluded.visibility
      where posts.body is distinct from excluded.body or posts.visibility is distinct from excluded.visibility;
  else
    delete from posts where goal_id = new.id;
  end if;
  return null;
end $$;
revoke all on function goal_post() from public;

drop trigger if exists goals_post on goals;
create trigger goals_post after insert or update of status, visibility, title, public, achieved_at on goals
  for each row execute function goal_post();

-- The shareable part of goals. Runs with its owner's rights (not the
-- reader's), which is what lets it return other members' shared goals while
-- the goals table stays owner-only. Only these columns ever leave.
drop view if exists member_goals;
create view member_goals with (security_invoker = false) as
  select g.id, g.owner_id, g.kind, g.title, g.public, g.status, g.starts_on, g.due_on, g.achieved_at, g.updated_at
  from goals g
  join profiles p on p.id = g.owner_id
  where g.owner_id = auth.uid()
     or (is_member() and g.visibility = 'members' and g.status in ('active', 'achieved')
         and p.visibility = 'members' and not p.disabled);
revoke all on member_goals from public, anon;
grant select on member_goals to authenticated;
