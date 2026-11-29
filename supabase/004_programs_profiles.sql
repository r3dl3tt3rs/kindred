-- Kindred programs and profiles, file 4. Run after 001, 002 and 003.
-- Adds:
--   athlete_profiles  the setup answers (age, body stats, goal, schedule).
--                     Private: only the owner can read or change their row.
--   programs          a person's phased training program. Private to the owner.
--   sessions          which program workout a session was (program_* columns).
--   session_sets      how hard a set felt (rir: reps left in reserve).
--   profiles          visibility: 'members' (everyone in Kindred) or 'private'.
--   avatars bucket    profile photos in Supabase Storage, members only.
-- Email addresses live only in auth.users, which members can never read.

-- Setup answers. One row per person, keyed by their account.
create table if not exists athlete_profiles (
  user_id         uuid primary key references profiles on delete cascade,
  birth_year      int check (birth_year between 1900 and 2100),
  sex             text check (sex in ('female', 'male', 'other')),
  height_cm       numeric(5,1) check (height_cm between 50 and 260),
  weight_kg       numeric(5,1) check (weight_kg between 20 and 400),
  goal            text check (goal in ('muscle', 'strength', 'fat_loss', 'general', 'endurance')),
  experience      text check (experience in ('beginner', 'intermediate', 'advanced')),
  days_per_week   int check (days_per_week between 1 and 7),
  session_minutes int check (session_minutes between 10 and 180),
  equipment       text[] not null default '{}',
  limits          text[] not null default '{}',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- A phased program. The plan itself (phases, days, exercises, results of past
-- phases) is kept as one document in data, made by js/logic/program.js.
create table if not exists programs (
  id          uuid primary key,                 -- made on the device
  owner_id    uuid not null references profiles on delete cascade,
  name        text not null check (char_length(name) between 1 and 80),
  status      text not null default 'active' check (status in ('active', 'done', 'ended')),
  data        jsonb not null default '{}',
  started_at  timestamptz,
  ended_at    timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists programs_owner on programs (owner_id);

alter table sessions add column if not exists program_id    uuid references programs on delete set null;
alter table sessions add column if not exists program_phase int;
alter table sessions add column if not exists program_week  int;
alter table sessions add column if not exists program_day   int;
alter table session_sets add column if not exists rir int check (rir between 0 and 10);

alter table profiles add column if not exists visibility text not null default 'members'
  check (visibility in ('members', 'private'));

create trigger athlete_profiles_updated before update on athlete_profiles for each row execute function set_updated_at();
create trigger programs_updated before update on programs for each row execute function set_updated_at();

-- Row level security: both new tables are the owner's alone.
alter table athlete_profiles enable row level security;
alter table programs         enable row level security;

create policy athlete_own on athlete_profiles for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and is_member());

create policy programs_own on programs for all
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid() and is_member());

-- Profiles: you always see your own; other members see yours unless it is private.
drop policy if exists profiles_read on profiles;
create policy profiles_read on profiles for select
  using (id = auth.uid() or (is_member() and visibility = 'members'));

-- Profile photos: a private bucket. Each person writes only their own folder
-- (<user id>/...). Members can view photos of profiles that are not private.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', false, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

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
