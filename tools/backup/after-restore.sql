-- Run in the SQL Editor of a NEW project, right after the restore workflow
-- has loaded a backup into it. The backup holds every table and row, but not
-- the rules on the storage schema or the photo files themselves.
-- Safe to run twice.

-- 1. The private bucket for profile photos, and who may read or write it
--    (same as supabase/004_programs_profiles.sql).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists avatars_read on storage.objects;
drop policy if exists avatars_insert on storage.objects;
drop policy if exists avatars_update on storage.objects;
drop policy if exists avatars_delete on storage.objects;

create policy avatars_read on storage.objects for select to authenticated using (
  bucket_id = 'avatars' and public.is_member() and (
    (storage.foldername(name))[1] = auth.uid()::text
    or exists (select 1 from public.profiles p
               where p.id::text = (storage.foldername(name))[1] and p.visibility = 'members' and not p.disabled)));

create policy avatars_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'avatars' and public.is_member() and (storage.foldername(name))[1] = auth.uid()::text);

create policy avatars_update on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'avatars' and public.is_member() and (storage.foldername(name))[1] = auth.uid()::text);

create policy avatars_delete on storage.objects for delete to authenticated using (
  bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text);

-- 2. Photo files are not in the database backup, so a new project has none.
--    Clear the links so profiles show initials until people add a photo again.
--    The count of cleared profiles is returned, so nothing is dropped silently.
with cleared as (
  update public.profiles set avatar_path = null where avatar_path is not null returning id
)
select count(*) as profile_photos_to_add_again from cleared;

-- 3. Check: every app table has row level security on (expect no rows back).
select tablename from pg_tables
where schemaname = 'public' and not rowsecurity;
