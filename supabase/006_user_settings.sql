-- Kindred settings on the server, file 6. Run after 001 to 005.
-- Adds:
--   user_settings  your app settings, one row per person: units, rest,
--                  sound, the share switches on Profile, lifts on the
--                  Dashboard, machines whose weight varies. Until now these
--                  lived only on the phone; with this a new phone or a new
--                  app gets them back on sign-in.
--                  Private: only the owner can read or change their row.
--                  The share switches decide what friends will see. When the
--                  timeline is built, a view that runs as its owner will read
--                  them here and return only what is switched on; members
--                  never read this table directly.
--   workout_templates  an index for loading your own plans.
--
-- Safe to run more than once.

create table if not exists user_settings (
  user_id     uuid primary key references profiles on delete cascade,
  prefs       jsonb not null default '{}' check (jsonb_typeof(prefs) = 'object'),
  share       jsonb not null default '{}' check (jsonb_typeof(share) = 'object'),
  stamps      jsonb not null default '{}' check (jsonb_typeof(stamps) = 'object'),  -- when each setting last changed
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (pg_column_size(prefs) + pg_column_size(share) + pg_column_size(stamps) < 262144)
);

alter table user_settings enable row level security;

drop policy if exists user_settings_own on user_settings;
create policy user_settings_own on user_settings for all
  using (user_id = auth.uid())
  with check (user_id = auth.uid() and is_member());

drop trigger if exists user_settings_updated on user_settings;
create trigger user_settings_updated before update on user_settings
  for each row execute function set_updated_at();

create index if not exists workout_templates_owner on workout_templates (owner_id);
