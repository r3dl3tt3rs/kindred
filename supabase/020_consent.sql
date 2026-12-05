-- Kindred privacy policy and terms agreement, file 20. Run after 001 to 019.
-- Adds:
--   consents   one row each time a member agrees to a version of the
--              Privacy Policy and Terms (js/core/policy.js): which version
--              and when. New members agree when they join; existing members
--              are asked once on their next open, and again whenever the
--              version goes up.
--
-- Owner only: a member can read and add their own rows, nobody else (no
-- admin rule). Rows are never changed or removed by the app: a record of
-- agreement stays as it was made. They go with the account (on delete
-- cascade from profiles), so delete_my_account() removes them too.
--
-- Safe to run more than once.

create table if not exists consents (
  user_id      uuid not null references profiles on delete cascade,
  version      int not null check (version >= 1),
  accepted_at  timestamptz not null default now(),
  -- When the phone could not reach the server, the agreement is sent later
  -- with the time it was made; never a time in the future.
  check (accepted_at <= now() + interval '5 minutes'),
  primary key (user_id, version)
);

alter table consents enable row level security;

drop policy if exists consents_read_own on consents;
create policy consents_read_own on consents for select
  using (user_id = auth.uid());

drop policy if exists consents_add_own on consents;
create policy consents_add_own on consents for insert
  with check (user_id = auth.uid());

revoke all on consents from anon, authenticated;
grant select, insert on consents to authenticated;
