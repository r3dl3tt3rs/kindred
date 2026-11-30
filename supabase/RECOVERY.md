# Backups and disaster recovery

Supabase's free plan keeps no backups you can restore. Kindred makes its own:
a nightly copy of the whole database, kept for 30 days in a **private**
GitHub repo, plus a one-click restore into a new project.

What protects what:

| What | Where the copy lives | How it comes back |
|---|---|---|
| App code | This repo (every version in git history) | Revert the commit or PR |
| Tables, functions, security rules | `supabase/0NN_*.sql` here, and `schema.sql` in each nightly backup | Restore workflow, or re-run the SQL files |
| Everyone's data, sign-in accounts, invites | Nightly backup (`data.sql`), private repo, 30 days | Restore workflow (below) |
| Workouts on a phone | The phone itself (the app saves locally first) | Syncs up again on sign-in |
| Profile photos | Not backed up (files live outside the database) | People add them again |
| Dashboard settings (sign-in email sender, Site URL) | `supabase/README.md`, section 3 | Redo by hand in a new project |

Never put a backup in this repo. It is public, and a backup holds private
data. The workflow files here are templates only and refuse to run in a
public repo.

## One-time setup (about 10 minutes)

### 1. Create the private backups repo

1. On GitHub, signed in as the account that owns this repo, click **+** (top
   right) then **New repository**.
2. Name it `kindred-backups`. Choose **Private**. Tick **Add a README file**.
   Click **Create repository**.

### 2. Get the database connection string

1. In Supabase, open the Kindred project and click **Connect** (top bar).
2. Click the **Direct** tile ("Connection string"), then pick type **URI**
   and method **Session pooler**. (The "Direct connection" method only works
   over IPv6, which GitHub's machines don't have.) The same string is also
   the `DIRECT_URL` line on the **ORM** tile; not `DATABASE_URL`, which is the
   transaction pooler.
3. Copy the string. It looks like
   `postgresql://postgres.<project-ref>:[YOUR-PASSWORD]@aws-0-<region>.pooler.supabase.com:5432/postgres`.
4. Replace `[YOUR-PASSWORD]` (brackets included) with the database password.
   Don't know it? **Project Settings > Database > Reset database password**.
   Resetting is safe: the app uses its API key, not this password. Use only
   letters and numbers so the string needs no escaping.

### 3. Add it as a secret in the backups repo

1. In `kindred-backups`: **Settings > Secrets and variables > Actions > New
   repository secret**.
2. Name `SUPABASE_DB_URL`, value: the string from step 2. **Add secret**.

### 4. Add the workflows

Either let Claude push them (give the Claude GitHub app access to
`kindred-backups`: GitHub **Settings > Applications > Claude > Configure >
Repository access**, add it, **Save**), or by hand:

1. In `kindred-backups`, **Add file > Create new file**.
2. Name it `.github/workflows/backup.yml` and paste all of
   `tools/backup/backup.yml` from this repo. **Commit changes**.
3. Same again for `.github/workflows/restore.yml` with
   `tools/backup/restore.yml`.

### 5. Run the first backup and check it

1. In `kindred-backups`, open **Actions**, pick **Nightly database backup**,
   click **Run workflow**, then **Run workflow** again.
2. After a minute or two the run should show a green tick. Open it: the
   summary lists each table and its row count (your sessions, sets, programs
   and so on should match what you expect), and **Artifacts** at the bottom
   holds `kindred-db-<date>`.
3. From then on it runs every night at 08:17 UTC. If a run fails, GitHub
   emails you. Backups older than 30 days are deleted automatically.

Cost: free. A run takes about a minute of the 2,000 free Actions minutes a
month for private repos, and a small database is far under the 500 MB free
artifact storage.

### 6. Test a restore once (recommended)

A backup you have never restored is a guess. Do this once now, and again
after big database changes.

1. In Supabase, make a second free project (**New project**, any name such as
   `kindred-restore-test`, any password). Free accounts may have two.
2. Copy its **Session pooler** string as in step 2 and add it to
   `kindred-backups` as the secret `RESTORE_DB_URL`.
3. **Actions > Restore a backup into an empty project > Run workflow**. Leave
   the run ID empty (latest backup), type `RESTORE`, run.
4. Green tick and a summary where every table's "Restored" count matches "In
   backup" means the backup works. In that test project's SQL Editor, run
   `tools/backup/after-restore.sql`; the last query should return no rows.
5. Pause or delete the test project afterwards.

The restore workflow refuses to touch a project that already has Kindred's
tables, and refuses if `RESTORE_DB_URL` is the live database. It can't
overwrite the real thing by mistake.

## When something goes wrong

First, stop making it worse: don't run more SQL to "fix" it, and note the
time it happened. Then pick the case.

### A. A bad change to a few rows or one table

For example a `delete` or `update` that hit too many rows.

1. Run the restore workflow into a spare empty project (as in setup step 6).
   Pick the run ID of the last backup **before** the mistake (open the backup
   run; the ID is the number in its web address).
2. In the spare project's SQL Editor, look at the rows you need back.
3. Ask Claude to write the SQL that copies those rows into the live project
   (insert what's missing, or put back the old values). Run it inside the
   BEGIN / ROLLBACK habit below first, then for real.

Anything changed after the backup and before the mistake is not in the
backup. Workouts logged on phones in that window usually come back anyway,
since each phone holds its own copy and syncs.

### B. The live project is badly broken or gone

Restore everything into a new project and point the app at it.

1. Create a new Supabase project (on the free plan, pause or delete the
   broken one first if you already have two).
2. Put its Session pooler string in the `RESTORE_DB_URL` secret.
3. Run the restore workflow (latest backup, or the last one before the
   damage). Check the counts in the summary.
4. In the new project's SQL Editor run `tools/backup/after-restore.sql`.
5. Redo the dashboard settings in `supabase/README.md` section 3 (Site URL,
   redirect URL, email sender, code in the email templates, rate limit).
6. Ask Claude to change `supabase.url` and `supabase.anonKey` in
   `js/core/config.js` to the new project's URL and publishable key, and
   ship it. Everyone signs in again once; their data is there.
7. Change `SUPABASE_DB_URL` in `kindred-backups` to the new project, so
   nightly backups follow it.

## Habit: preview risky SQL before it counts

Anything that changes or deletes rows, drops something or alters a table:
run it wrapped like this first.

```sql
begin;

-- the change, for example:
delete from sessions where started_at < '2026-01-01';

-- look at the result before deciding
select count(*) from sessions;

rollback;   -- undoes everything above
```

The SQL Editor shows the counts, and `rollback` throws the change away. If
it looked right, run the same change again with `commit;` in place of
`rollback;`. Also:

- Run a manual backup first (**Run workflow** in `kindred-backups`) before
  any big or destructive change.
- A `delete` or `update` always has a `where`. Run the same `where` as a
  `select count(*)` first.
- Let Claude write destructive SQL, as a new numbered file in `supabase/`
  where it is a schema change.

## Later

Once real friends depend on Kindred, Supabase Pro ($25 a month) adds daily
backups restorable from the dashboard, and point-in-time recovery is an
add-on on top. The nightly copy here stays useful even then, as a copy held
outside Supabase.
