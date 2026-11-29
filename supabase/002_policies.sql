-- Kindred access rules, draft 1. NOT APPLIED YET.
-- Every table has row level security. Members read the community; each person
-- changes only their own rows. A table without RLS is open to the world.

create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and not disabled)
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'admin' and not disabled)
$$;

alter table profiles          enable row level security;
alter table invites           enable row level security;
alter table exercises         enable row level security;
alter table workout_templates enable row level security;
alter table template_items    enable row level security;
alter table plans             enable row level security;
alter table sessions          enable row level security;
alter table session_sets      enable row level security;
alter table posts             enable row level security;
alter table likes             enable row level security;
alter table comments          enable row level security;
alter table gyms              enable row level security;
alter table live_status       enable row level security;

-- profiles: members read; owner updates own row (not role or disabled); rows
-- are created only by the invite function (service role).
create policy profiles_read on profiles for select using (is_member());
create policy profiles_update on profiles for update using (id = auth.uid())
  with check (id = auth.uid() and role = (select role from profiles where id = auth.uid())
              and disabled = (select disabled from profiles where id = auth.uid()));

-- invites: admin only.
create policy invites_admin on invites for all using (is_admin()) with check (is_admin());

-- exercises: members read; writes only through the service role import.
create policy exercises_read on exercises for select using (is_member());

-- templates: shared ones and your own.
create policy templates_read on workout_templates for select using (is_member() and (owner_id is null or owner_id = auth.uid()));
create policy templates_write on workout_templates for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy template_items_read on template_items for select using (
  exists (select 1 from workout_templates t where t.id = template_id and is_member() and (t.owner_id is null or t.owner_id = auth.uid())));
create policy template_items_write on template_items for all using (
  exists (select 1 from workout_templates t where t.id = template_id and t.owner_id = auth.uid()))
  with check (exists (select 1 from workout_templates t where t.id = template_id and t.owner_id = auth.uid()));

-- plans, gyms: own only.
create policy plans_own on plans for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy gyms_own on gyms for all using (user_id = auth.uid()) with check (user_id = auth.uid());

-- sessions and sets: own; members also see sessions that have a post.
create policy sessions_own on sessions for all using (user_id = auth.uid()) with check (user_id = auth.uid() and is_member());
create policy sessions_posted on sessions for select using (is_member() and exists (select 1 from posts p where p.session_id = sessions.id));
create policy sets_own on session_sets for all using (
  exists (select 1 from sessions s where s.id = session_id and s.user_id = auth.uid()))
  with check (exists (select 1 from sessions s where s.id = session_id and s.user_id = auth.uid()));
create policy sets_posted on session_sets for select using (
  is_member() and exists (select 1 from posts p where p.session_id = session_sets.session_id));

-- posts: members read; own insert for a session you own; own update/delete; admin delete.
create policy posts_read on posts for select using (is_member());
create policy posts_insert on posts for insert with check (
  user_id = auth.uid() and is_member() and exists (select 1 from sessions s where s.id = session_id and s.user_id = auth.uid()));
create policy posts_update on posts for update using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy posts_delete on posts for delete using (user_id = auth.uid() or is_admin());

-- likes: members read; own insert once (primary key); own delete.
create policy likes_read on likes for select using (is_member());
create policy likes_insert on likes for insert with check (user_id = auth.uid() and is_member());
create policy likes_delete on likes for delete using (user_id = auth.uid());

-- comments: members read; own insert; own update within 15 minutes; delete by
-- author, post owner or admin.
create policy comments_read on comments for select using (is_member());
create policy comments_insert on comments for insert with check (user_id = auth.uid() and is_member());
create policy comments_update on comments for update using (user_id = auth.uid() and created_at > now() - interval '15 minutes')
  with check (user_id = auth.uid());
create policy comments_delete on comments for delete using (
  user_id = auth.uid() or is_admin() or exists (select 1 from posts p where p.id = post_id and p.user_id = auth.uid()));

-- live_status: own row directly; members read through live_now only.
create policy live_own on live_status for all using (user_id = auth.uid())
  with check (user_id = auth.uid() and exists (
    select 1 from sessions s where s.id = session_id and s.user_id = auth.uid() and s.status = 'in_progress'));

create view live_now with (security_invoker = false) as
  select l.user_id, l.session_id, l.place_label, l.precision, l.started_at,
         case when l.precision = 'exact' then l.lat when l.precision = 'area' then round(l.lat::numeric, 2)::float end as lat,
         case when l.precision = 'exact' then l.lng when l.precision = 'area' then round(l.lng::numeric, 2)::float end as lng
  from live_status l
  where l.expires_at > now() and is_member();
