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
5. New query again, paste `004_programs_profiles.sql`, **Run**. This adds
   programs, the private setup answers, profile visibility and the private
   `avatars` storage bucket for profile photos.

6. New query again, paste `005_invite_notes.sql`, **Run** (a note on each
   invite saying who it is for).

7. New query again, paste `006_user_settings.sql`, **Run**. This backs up
   each person's app settings (units, rest, sound, the share switches on
   Profile, Dashboard lifts, machines whose weight varies), private to them.

8. New query again, paste `007_delete_account.sql`, **Run**. This lets
   people delete their own account from the app (Settings > Account > Delete
   my account), which App Store apps must offer. It deletes the sign-in and
   every row the person owns; the app removes their photos first.

9. New query again, paste `008_goals.sql`, **Run**. This adds goals and
   weigh-ins (private to their owner; friends read only the shareable part of
   shared goals, through `member_goals`), makes a timeline post when a shared
   goal is hit, and limits posts, cheers (likes) and comments to people who
   can see the post.

10. New query again, paste `009_timeline.sql`, **Run**. This turns on the
   Friends timeline: the paged feed, comments, posts of your own words
   (notes) and friend cards (`member_cards`, which shows only the parts each
   person switched on, applied by the database). It also stops members from
   reading the full workout behind a post, notes included; a post carries
   its own summary instead.

11. New query again, paste `010_usage.sql`, **Run**. This records how the
   app is used (screens opened, features used, when; never what anyone
   writes) and turns on Insights for the admin (Profile > Insights). Each
   person can add and read only their own events; the admin sees summaries
   through `admin_usage()` and `admin_usage_person()`, which refuse everyone
   else. Events are deleted with the account.

12. New query again, paste `011_usage_drill.sql`, **Run**. This opens up
   every number on Insights (double-tap it: who, when, time on each screen,
   down to single events) and adds reports by email. It turns on two free
   Supabase extensions, `pg_net` (sends the email) and `pg_cron` (Monday
   reports). If it says either is not available, switch it on under
   **Database > Extensions** and run the file again.

   To send reports by email (once):
   1. In Brevo, open **SMTP & API > API Keys** and generate an API key (free
      plan). It starts with `xkeysib-`. This is not the SMTP key.
   2. In Supabase, open **Vault** (Project Settings > Vault, or Integrations
      > Vault) and add two secrets: `brevo_api_key` with that key, and
      `report_sender` with the sender address already verified in Brevo.
      Never put either in this repo.
   3. In the app: Profile > Insights > Reports by email. Reports go to the
      admin's own sign-in email.

13. New query again, paste `012_notifications.sql`, **Run**. This turns on
   notifications: the database makes one when someone cheers or comments on
   your post, comments after you on a post, or joins with your invite, and
   your phone adds goal deadlines and "next phase ready". Only the person a
   notification is for can read it (admins included). Read ones older than
   120 days are cleared nightly with `pg_cron` (step 12 turned it on; if it
   is off, the file says so and keeps them).

14. New query again, paste `013_chat.sql`, **Run**. This turns on Chat:
   private messages between two members. Only the two people in a
   conversation can read it (no rule lets admins in). Either one can block
   the other, which stops new messages both ways. Messages are not
   end-to-end encrypted: like all Kindred data they sit in this database,
   which only the project owner can open in the Supabase dashboard.

15. New query again, paste `014_invite_levels.sql`, **Run**. This adds
   invite levels: admins invite Ambassadors or Members, Ambassadors invite
   Members, Members cannot invite. Everyone already in is a Member until an
   admin changes their level on their profile. Levels sit in an admin-only
   table, so nobody else can read theirs. Before this step only admins can
   invite, as before.

16. New query again, paste `015_weight_precision.sql`, **Run**. Body weight
   is then kept to 0.01 kg, so a weight typed in pounds shows back exactly
   as typed. Until then the server keeps 0.1 kg (193 lb comes back as
   192.9 lb).

17. New query again, paste `016_report_status.sql`, **Run**. Each emailed
   report then keeps its own result, so Insights can say Sending, then Sent
   or Not sent, while one goes out. Reports stuck on "Sending" are settled
   (no answer from Brevo after 10 minutes counts as not sent). Until then
   Insights says a report is on its way without checking.

18. New query again, paste `017_goal_posts.sql`, **Run**. Shared goals
   then post to the timeline when set, changed, reset or missed (hits
   already did), and your phone can tell you when a goal's date passed.
   Goals already set get their "set a goal" post, dated when they were set,
   and goals missed in the last 30 days get their missed post. Until then
   only hits post, and the missed-goal notification is not added (Home and
   the goal still ask you to reset it).

19. New query again, paste `018_goal_post_time.sql`, **Run**. A goal changed
   again soon after (like a reset right after an edit) then shows on the
   timeline at the time of the latest change, not the earlier one.

20. New query again, paste `019_onboarding.sql`, **Run**. The invite
   landing page then says who sent the invite and whether it still works,
   and admins get the Members list (Side menu > Members).

21. New query again, paste `020_consent.sql`, **Run**. This keeps a record
   of each member agreeing to the Privacy Policy and Terms (which version,
   and when). Until it runs, agreements stay on each phone and are sent
   once it has.

Already set up before version 0.4.0? Run steps 5 to 21. On 0.31.x? Step 21. On 0.28.x? Step 20, plus 19 if it has not run, then 21. Already on 0.4.0?
Steps 6 to 18. On 0.4.1 to 0.12.x? Steps 7 to 18. On 0.13.x? Steps 8 to 18.
On 0.14.x? Steps 9 to 18. On 0.15.x? Steps 10 to 18. On 0.16.x or 0.17.x?
Steps 11 to 18. On 0.18.x? Steps 12 to 18. On 0.19.x to 0.22.x? Steps 13
to 18. On 0.23.x? Steps 14 to 18. On 0.24.x or 0.25.x? Steps 15 to 18. On 0.26.0 to 0.26.2? Steps 16 to 18.
On 0.26.3? Step 17 if it has not run, then 18. On 0.27.0 or later? Only step 18 if it has not run.
Until a step has run, the app keeps everything on the phone, still backs up
workouts (Friends says the database needs updating until step 10), and Account shows "needs a database update" (Delete my account
says so too, and deletes nothing).

### 2. Create the owner's invite

In a new query, run this with a code you make up (keep it private):

    insert into invites (code, role) values ('choose-a-private-code', 'admin');

After that, invite friends from the app: **Settings > Account > Invite
friends** makes a single-use code and a join link to text. (By hand, an invite
for a member is `insert into invites (code) values ('another-code');`.)

### 3. Point sign-in at the app

1. **Authentication > URL Configuration**: set **Site URL** to
   `https://r3dl3tt3rs.github.io/kindred/` and add the same address under
   **Redirect URLs**.
2. Emails go through a custom sender (SMTP), because Supabase's built-in one
   allows only about 2 emails an hour. The free Brevo plan works: under
   **Authentication > Emails > SMTP Settings** use host
   `smtp-relay.brevo.com`, port `587`, the Brevo SMTP login and key, and a
   verified sender address. Raise **Authentication > Rate Limits** to about 30
   emails an hour.
3. With custom SMTP the templates are editable. Sign-in is by code: paste
   [`email/sign-in-code.html`](email/sign-in-code.html) into **Magic Link**
   and **Confirm signup** under **Authentication > Emails > Templates**, with
   the subject `Your Kindred code: {{ .Token }}`. It has the code only, no
   link: a tapped link would sign in the browser, not the home screen app.
   The app still accepts a link pasted in from an older email.

### 4. Join

Open Kindred, go to **Settings > Account**, enter your email, type the code
from the email, then enter the invite code from step 2 and
your name.

## Checks

Every table must have row level security. This must return no rows:

    select tablename from pg_tables where schemaname = 'public' and not rowsecurity;

Privacy: email addresses live only in Supabase auth (`auth.users`), which the
app's rules never expose. Setup answers (`athlete_profiles`) and programs are
readable only by their owner, and so are app settings (`user_settings`),
including the switches for what friends will see. Goals and weigh-ins are the owner's
alone too; other members see only a shared goal's title, percent and one
line (for body weight goals, the change, never the weight), through the
`member_goals` view, and only from profiles that are not private. A profile set to "Only me" is hidden from other
members, and so is its photo.

Deleting an account: `delete_my_account()` can only ever delete the person
calling it (`auth.uid()`). Every table with personal rows points at
`profiles` with `on delete cascade`, so a new table that holds personal data
must do the same (or be cleared in that function), or deletion leaves it
behind.

## Files

- `001_schema.sql` tables, `002_policies.sql` access rules, `003_accounts.sql`
  invite roles, inline plan items and `redeem_invite()`, `004_programs_profiles.sql`
  programs, setup answers, set ratings, profile visibility and photos,
  `005_invite_notes.sql` a note on invites, `006_user_settings.sql` app
  settings and share switches, `007_delete_account.sql` delete my account,
  `008_goals.sql` goals, weigh-ins, goal-hit posts and who can see posts,
  cheers and comments, `009_timeline.sql` the timeline, `010_usage.sql` and
  `011_usage_drill.sql` usage tracking and reports, `012_notifications.sql`
  notifications, `013_chat.sql` private messages and blocks,
  `014_invite_levels.sql` invite levels (Admin, Ambassador, Member),
  `015_weight_precision.sql` body weight kept to 0.01 kg,
  `016_report_status.sql` each emailed report keeps its result,
  `017_goal_posts.sql` goal set, missed and changed posts,
  `018_goal_post_time.sql` a changed goal's post moves to the time of the change,
  `019_onboarding.sql` the invite landing page's preview and the admin Members list,
  `020_consent.sql` who agreed to which version of the Privacy Policy and Terms, and when.
  `email/` the sign-in email template to paste into the dashboard.
- They are checked on plain Postgres 16 with stub `auth` and `storage` schemas before each
  change. New changes go in a new numbered file; never edit one that has run.

## Backups and recovery

Nightly backups, restoring, and the safe way to run risky SQL are in
[RECOVERY.md](RECOVERY.md).
