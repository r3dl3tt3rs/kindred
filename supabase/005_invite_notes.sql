-- Kindred invites from the app, file 5. Run after 001 to 004.
-- Admins already create, list and cancel invites from the app (the invites
-- table is admin-only under row level security). This adds a short note so
-- an invite can say who it is for, e.g. "Jamie".
alter table invites add column if not exists note text check (char_length(note) <= 60);
