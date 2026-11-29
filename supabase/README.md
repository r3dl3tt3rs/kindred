# Supabase setup

Kindred talks to one Supabase project. Its URL and publishable key are in
`js/core/config.js`; both are meant to be public, and the database rules
(row level security) protect the data. The secret or service role key never
goes in this repo or the app.

## One-time setup

Do these in the Supabase dashboard, in order.

### 1. Create the tables and rules

1. Open **SQL Editor** and click **New query**.
2. Paste all of `001_schema.sql` and click **Run**. It should say "Success. No rows returned".
3. New query again, paste `002_policies.sql`, **Run**.
4. New query again, paste `003_accounts.sql`, **Run**.

### 2. Create the owner's invite

In a new query, run this with a code you make up (keep it private):

    insert into invites (code, role) values ('choose-a-private-code', 'admin');

Invites for friends later use `role` `'member'` (the default):

    insert into invites (code) values ('another-code');

### 3. Let the app sign people in with a code

1. **Authentication > URL Configuration**: set **Site URL** to
   `https://r3dl3tt3rs.github.io/kindred/` and add the same address under
   **Redirect URLs**.
2. **Authentication > Emails** (Templates): in both **Confirm signup** and
   **Magic Link**, add this line to the message body and save:

        <p>Your Kindred code: <strong>{{ .Token }}</strong></p>

   The app asks for this code. A code works inside the installed iPhone app,
   where a link would open Safari instead.

### 4. Join

Open Kindred, go to **Settings > Account**, enter your email, type the code
from the email, then enter the invite code from step 2 and your name.

## Checks

Every table must have row level security. This must return no rows:

    select tablename from pg_tables where schemaname = 'public' and not rowsecurity;

The built-in email sender allows only a few emails an hour. That is fine for
one person; set up a free sender (for example Resend) before inviting friends.

## Files

- `001_schema.sql` tables, `002_policies.sql` access rules, `003_accounts.sql`
  invite roles, inline plan items and `redeem_invite()`.
- They are checked on plain Postgres 16 with a stub `auth` schema before each
  change. New changes go in a new numbered file; never edit one that has run.
