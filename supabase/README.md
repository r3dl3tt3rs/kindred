# Supabase setup (not done yet)

These files are drafts for when the Supabase project exists. They have been
checked to run on a plain Postgres 16 with a stub `auth` schema, but have not
been applied to a real project.

1. Create a free Supabase project.
2. In the SQL editor, run `001_schema.sql`, then `002_policies.sql`.
3. Put the project URL and anon key in `js/core/config.js` (`supabase`).
   Both are designed to be public; the policies protect the data.
4. Storage buckets, the invite function and sync come in later files.

Every table has row level security. Check after any change:

    select tablename from pg_tables where schemaname = 'public' and not rowsecurity;

must return no rows.
