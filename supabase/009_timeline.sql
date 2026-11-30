-- Kindred timeline, file 9. Run after 001 to 008.
-- Adds:
--   feed(...)       the timeline, newest first, one page at a time. The
--                   cursor is the last post's (created_at, id), so pages never
--                   skip or repeat a post when new ones arrive. Runs with the
--                   reader's rights: the posts rule (file 8) decides what
--                   shows. Each row carries the author's name and photo path,
--                   the cheer and comment counts and whether you cheered.
--                   Your own private posts show only on your own profile
--                   (and when you open one).
--   post_comments(...)  a post's comments, oldest first, a page at a time,
--                   with each author's name and photo path.
--   profile_cards   the stats card your phone works out (workouts, streak,
--                   workouts a week, top lifts). Owner-only.
--   member_cards    the friend card: a member's name, handle, bio, photo and
--                   only the parts of their card they switched on (the share
--                   switches in user_settings, file 6). Height, body weight
--                   and age come from the setup answers, and only when their
--                   switch is on (off by default). Runs as its owner so it can
--                   read past the owner-only rules, and returns only these
--                   columns, so the switches are enforced here, not on phones.
--   posts           a third kind, 'note': a post of your own words (the
--                   caption, 1 to 500 characters), not tied to a workout.
--                   You write, edit and delete your own workout posts and
--                   notes; goal hits are still made only by the database.
--   sessions, session_sets  members no longer read the workouts behind posts
--                   (file 2 let them, notes included). A workout post carries
--                   its own summary in posts.body instead.
--
-- Safe to run more than once.

-- Workout posts carry their summary; the workout itself stays private.
drop policy if exists sessions_posted on sessions;
drop policy if exists sets_posted on session_sets;

create index if not exists comments_post on comments (post_id, created_at, id);

-- Notes: posts of your own words.
alter table posts drop constraint if exists posts_kind_check;
alter table posts add constraint posts_kind_check check (
  (kind = 'workout' and session_id is not null)
  or (kind = 'goal_hit' and goal_id is not null)
  or (kind = 'note' and session_id is null and goal_id is null and char_length(btrim(coalesce(caption, ''))) between 1 and 500));

drop policy if exists posts_insert on posts;
create policy posts_insert on posts for insert with check (
  user_id = auth.uid() and is_member() and (
    (kind = 'workout' and owns_session(session_id))
    or (kind = 'note' and session_id is null and goal_id is null)));

drop policy if exists posts_update on posts;
create policy posts_update on posts for update
  using (user_id = auth.uid() and kind in ('workout', 'note'))
  with check (user_id = auth.uid() and (
    (kind = 'workout' and owns_session(session_id))
    or (kind = 'note' and session_id is null and goal_id is null)));

-- The timeline. author: one person's posts (their profile), or null for
-- all. one_post: just that post (opening it from a link).
create or replace function feed(before_at timestamptz default null, before_id uuid default null,
                                page_size int default 20, author uuid default null, one_post uuid default null)
returns table (
  id uuid, user_id uuid, kind text, session_id uuid, goal_id uuid, caption text, body jsonb,
  visibility text, created_at timestamptz,
  author_name text, author_handle text, author_avatar text,
  like_count bigint, comment_count bigint, liked boolean)
language sql stable security invoker set search_path = public as $$
  select p.id, p.user_id, p.kind, p.session_id, p.goal_id, p.caption, p.body, p.visibility, p.created_at,
         pr.display_name, pr.handle, pr.avatar_path,
         (select count(*) from likes l where l.post_id = p.id),
         (select count(*) from comments c where c.post_id = p.id),
         exists (select 1 from likes l where l.post_id = p.id and l.user_id = auth.uid())
  from posts p
  join profiles pr on pr.id = p.user_id
  where (before_at is null or (p.created_at, p.id) < (before_at, coalesce(before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)))
    and (author is null or p.user_id = author)
    and (one_post is null or p.id = one_post)
    and (p.visibility = 'members' or (p.user_id = auth.uid() and (author = auth.uid() or one_post is not null)))
  order by p.created_at desc, p.id desc
  limit least(greatest(coalesce(page_size, 20), 1), 50)
$$;
revoke all on function feed(timestamptz, uuid, int, uuid, uuid) from public, anon;
grant execute on function feed(timestamptz, uuid, int, uuid, uuid) to authenticated;

-- A post's comments. A comment by someone whose profile you cannot see
-- (private) still shows, as "A member".
create or replace function post_comments(pid uuid, after_at timestamptz default null, after_id uuid default null,
                                         page_size int default 50)
returns table (id uuid, post_id uuid, user_id uuid, body text, created_at timestamptz,
               author_name text, author_handle text, author_avatar text)
language sql stable security invoker set search_path = public as $$
  select c.id, c.post_id, c.user_id, c.body, c.created_at,
         coalesce(pr.display_name, 'A member'), pr.handle, pr.avatar_path
  from comments c
  left join profiles pr on pr.id = c.user_id
  where c.post_id = pid
    and (after_at is null or (c.created_at, c.id) > (after_at, coalesce(after_id, '00000000-0000-0000-0000-000000000000'::uuid)))
  order by c.created_at, c.id
  limit least(greatest(coalesce(page_size, 50), 1), 100)
$$;
revoke all on function post_comments(uuid, timestamptz, uuid, int) from public, anon;
grant execute on function post_comments(uuid, timestamptz, uuid, int) to authenticated;

-- Your stats card, as your phone worked it out. Only you read or write it.
create table if not exists profile_cards (
  user_id     uuid primary key references profiles on delete cascade,
  card        jsonb not null default '{}' check (jsonb_typeof(card) = 'object' and pg_column_size(card) < 4096),
  updated_at  timestamptz not null default now()
);
alter table profile_cards enable row level security;
drop policy if exists profile_cards_own on profile_cards;
create policy profile_cards_own on profile_cards for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and is_member());
drop trigger if exists profile_cards_updated on profile_cards;
create trigger profile_cards_updated before update on profile_cards
  for each row execute function set_updated_at();

-- The friend card. A part shows unless its switch is off; body stats show
-- only when their switch is on.
drop view if exists member_cards;
create view member_cards with (security_invoker = false) as
  select p.id, p.display_name, p.handle, p.bio, p.avatar_path, p.visibility,
    jsonb_strip_nulls(jsonb_build_object(
      'workouts', case when coalesce(s.share->>'workouts', 'true') <> 'false' then c.card->'workouts' end,
      'streak',   case when coalesce(s.share->>'streak', 'true') <> 'false' then c.card->'streak' end,
      'perWeek',  case when coalesce(s.share->>'perWeek', 'true') <> 'false' then c.card->'perWeek' end,
      'top',      case when coalesce(s.share->>'lifts', 'true') <> 'false' then c.card->'top' end,
      'height_cm', case when s.share->>'height' = 'true' then to_jsonb(a.height_cm) end,
      'weight_kg', case when s.share->>'weight' = 'true' then to_jsonb(a.weight_kg) end,
      'age',      case when s.share->>'age' = 'true' and a.birth_year is not null
                       then to_jsonb(extract(year from now())::int - a.birth_year) end
    )) as stats,
    c.updated_at as stats_at
  from profiles p
  left join user_settings s on s.user_id = p.id
  left join profile_cards c on c.user_id = p.id
  left join athlete_profiles a on a.user_id = p.id
  where p.id = auth.uid()
     or (is_member() and p.visibility = 'members' and not p.disabled);
revoke all on member_cards from public, anon;
grant select on member_cards to authenticated;
