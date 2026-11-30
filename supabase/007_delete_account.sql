-- Kindred account deletion, file 7. Run after 001 to 006.
-- Adds:
--   delete_my_account()  deletes the signed-in person's account and every row
--                        they own. App Store apps must offer this in the app.
--
-- How it works: every table that holds a person's data points at profiles
-- (and profiles at auth.users) with "on delete cascade", so deleting the
-- sign-in removes the profile, setup answers, settings, plans, programs,
-- workouts, sets, posts, likes, comments, gyms and live status in one step.
-- Invites are the exception (they are kept with "set null" for the other
-- person), so the ones this person made or used are deleted here too, since
-- their note can carry a name.
--
-- Photos are files in Supabase Storage, which allows removing files only
-- through its API, not SQL. The app removes them first; this function
-- refuses while any are left, so an account is never deleted with its photos
-- still stored.
--
-- Runs as its owner (security definer) because people cannot delete from
-- auth.users themselves. It only ever deletes the caller: auth.uid().
--
-- Safe to run more than once.

create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = '28000';
  end if;
  if exists (select 1 from storage.objects
             where bucket_id = 'avatars' and (storage.foldername(name))[1] = uid::text) then
    raise exception 'Your photos are still stored. Try again.' using errcode = 'P0001', hint = 'photos_left';
  end if;
  delete from public.invites where created_by = uid or used_by = uid;
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
