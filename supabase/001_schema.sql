-- Kindred schema, draft 1. NOT APPLIED YET: no Supabase project exists.
-- Run in the Supabase SQL editor once the project is created, then 002_policies.sql.
-- Changes are additive: new numbered files, optional columns with defaults.
--
-- The app already stores sessions and session_sets on the device with these
-- column names (js/core/db.js), so sync is a straight upsert by id.

create extension if not exists pgcrypto;

create or replace function set_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

-- A person. id is the auth user id.
create table profiles (
  id              uuid primary key references auth.users on delete cascade,
  display_name    text not null check (char_length(display_name) between 1 and 60),
  handle          text unique check (handle ~ '^[a-z0-9_]{2,30}$'),
  avatar_path     text,
  bio             text check (char_length(bio) <= 300),
  units           text not null default 'kg' check (units in ('kg', 'lb')),
  goals           text[] not null default '{}',
  equipment       text[] not null default '{}',
  days_per_week   int check (days_per_week between 1 and 7),
  session_minutes int check (session_minutes between 5 and 240),
  experience      text check (experience in ('beginner', 'intermediate', 'advanced')),
  live_default    boolean not null default false,
  role            text not null default 'member' check (role in ('member', 'admin')),
  disabled        boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table invites (
  code        text primary key,
  created_by  uuid references profiles on delete set null,
  used_by     uuid references profiles on delete set null,
  used_at     timestamptz,
  expires_at  timestamptz,
  created_at  timestamptz not null default now()
);

-- One exercise from a library source. Filled by the import only.
create table exercises (
  id                uuid primary key default gen_random_uuid(),
  source            text not null,
  source_id         text not null,
  name              text not null,
  category          text not null,
  primary_muscles   text[] not null default '{}',
  secondary_muscles text[] not null default '{}',
  equipment         text[] not null default '{}',
  level             text not null,
  mechanic          text,
  force             text,
  instructions      text[] not null default '{}',
  image_urls        text[] not null default '{}',
  video_url         text,
  licence           text,
  attribution       text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (source, source_id)
);

create table workout_templates (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid references profiles on delete cascade, -- null for shared templates
  name        text not null,
  goal        text,
  level       text,
  est_minutes int,
  equipment   text[] not null default '{}',
  origin      text not null default 'user' check (origin in ('library', 'user')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table template_items (
  id          uuid primary key default gen_random_uuid(),
  template_id uuid not null references workout_templates on delete cascade,
  position    int not null,
  exercise_id uuid not null references exercises,
  sets        int,
  reps        int,
  duration_s  int,
  rest_s      int,
  notes       text,
  created_at  timestamptz not null default now()
);

create table plans (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles on delete cascade,
  week_start  date not null,
  days        jsonb not null default '{}',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, week_start)
);

-- One workout actually done. Written live from the device.
-- Deviation from the spec table: name, items and paused_at are added so a
-- session carries its own exercise list (it may not come from a template).
create table sessions (
  id              uuid primary key,             -- made on the device
  user_id         uuid not null references profiles on delete cascade,
  template_id     uuid references workout_templates on delete set null,
  name            text not null default 'Workout' check (char_length(name) <= 80),
  items           jsonb not null default '[]',  -- [{id, exercise_key, name, sets, reps, duration_s, rest_s}]
  status          text not null default 'in_progress' check (status in ('in_progress', 'done', 'abandoned')),
  started_at      timestamptz not null,
  paused_at       timestamptz,
  paused_seconds  int not null default 0,
  ended_at        timestamptz,
  active_seconds  int,
  effort          int check (effort between 1 and 10),
  notes           text check (char_length(notes) <= 1000),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index sessions_user_started on sessions (user_id, started_at desc);

-- One logged set. exercise_key is "<source>:<source_id>"; exercise_id is
-- filled from it on upload.
create table session_sets (
  id            uuid primary key,               -- made on the device
  session_id    uuid not null references sessions on delete cascade,
  item_id       uuid,
  exercise_id   uuid references exercises,
  exercise_key  text not null,
  exercise_name text,
  set_no        int not null,
  reps          int,
  weight        numeric(6,2),                   -- kilograms
  duration_s    int,
  distance_m    numeric(8,1),
  done_at       timestamptz not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index session_sets_session on session_sets (session_id);

create table posts (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles on delete cascade,
  session_id  uuid not null unique references sessions on delete cascade,
  caption     text check (char_length(caption) <= 500),
  photo_path  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table likes (
  post_id     uuid not null references posts on delete cascade,
  user_id     uuid not null references profiles on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references posts on delete cascade,
  user_id     uuid not null references profiles on delete cascade,
  body        text not null check (char_length(body) between 1 and 1000),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table gyms (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references profiles on delete cascade,
  name        text not null check (char_length(name) <= 80),
  lat         double precision,
  lng         double precision,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table live_status (
  user_id      uuid primary key references profiles on delete cascade,
  session_id   uuid not null references sessions on delete cascade,
  gym_id       uuid references gyms on delete set null,
  place_label  text,
  lat          double precision,
  lng          double precision,
  precision    text not null default 'gym' check (precision in ('gym', 'area', 'exact')),
  source       text not null default 'picked' check (source in ('picked', 'gps')),
  started_at   timestamptz not null default now(),
  expires_at   timestamptz not null default now() + interval '3 hours'
);

-- updated_at triggers
do $$
declare t text;
begin
  foreach t in array array['profiles','exercises','workout_templates','plans','sessions','session_sets','posts','comments','gyms'] loop
    execute format('create trigger %I_updated before update on %I for each row execute function set_updated_at()', t, t);
  end loop;
end $$;

-- Timeline: one query per page, counts included.
create view posts_feed with (security_invoker = true) as
  select p.*,
         (select count(*) from likes l where l.post_id = p.id) as like_count,
         (select count(*) from comments c where c.post_id = p.id) as comment_count
  from posts p;
