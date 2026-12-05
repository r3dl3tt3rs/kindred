-- Kindred goal post times, file 18. Run after 001 to 017.
-- A goal changed again within a day of its last post folds into that post
-- (file 17), but the post kept the time of the earlier change, so a reset
-- made just now read "3 h ago". Now the folded post moves to the time of the
-- latest change, so it reads "now" and comes back to the top of the feed.
-- Cheers and comments on it stay. Only goal_events() changes; nothing else.
--
-- Safe to run more than once.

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
      -- Fine-tuning soon after: change that post, keep what it said it was,
      -- and move it to now.
      update posts set body = b || case when prev.kind = 'goal_set' then '{}'::jsonb else jsonb_strip_nulls(jsonb_build_object(
          'prev_title', coalesce(prev.body->'prev_title', case when new.title is distinct from old.title then to_jsonb(old.title) end),
          'prev_due', coalesce(prev.body->'prev_due', case when new.due_on is distinct from old.due_on then to_jsonb(old.due_on) end),
          'reset', prev.body->'reset')) end,
          -- The post is about the change just made: it shows (and sorts) at
          -- the time of this change, not the earlier one it folds into.
          created_at = now()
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
