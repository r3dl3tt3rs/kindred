# Kindred: rules for building

Kindred is a small, invite-only workout PWA: guided workouts, a live timer and
logging, and a shared Friends timeline. Static site on GitHub Pages, plain JS,
no build step. Supabase (free tier) will hold shared data once it is set up;
until then everything is local on the device.

## Hard rules

1. **No personal info in this public repo.** No real names, emails, account
   handles or personal data in code, commits, PR text or test fixtures. Use
   generic placeholders ("Owner", "Test User A").
2. **No LLM or Claude API calls in the app.** Recommendations are rule-based
   (`js/logic/`), with weights in `js/core/config.js`.
3. **Free or near free.** Prefer free tiers and static hosting. Flag anything
   that could cost money before adding it.
4. **Every Supabase table has row level security.** Schema changes are new
   numbered files in `supabase/` (SQL first, then app code). Never put the
   service role key in the repo or the browser.
5. **No silent filters.** Any drop, skip or remap of data is counted and
   reported (see `data/library-report.json`), never hidden.
6. **Owner-facing text has no em dashes.**

## Patterns

- One namespace, `window.KD`. Classic `<script>` tags in `index.html`, in
  dependency order. A new feature is a new file plus one script tag (and one
  line in `sw.js` SHELL).
- One file per concern:
  - `js/core/` plumbing: namespace, config, IndexedDB store, prefs, navigation, updates
  - `js/logic/` pure functions, no DOM: timer math, units, stats
  - `js/features/` data and outside services: library, workout sessions, sync
  - `js/features/library/` one adapter file per exercise source
  - `js/views/` one file per screen
  - `js/ui/` shared UI: element builder, sound, wake lock
- Config over code: lists and defaults live in `js/core/config.js`.
- Navigation lives in the URL hash (`#library/<key>?pick=1`). Views never keep
  navigation in private state.
- Screens form a stack per tab (`js/core/nav.js`): each history entry stores
  its depth in `history.state.kd`. Back links call `KD.nav.back()`, which goes
  back in history or to the screen's `parent()` when opened by link. A new
  screen needs a `parent()` case and, if it sits under another tab, `TAB_OF`.
- Screen changes feel native: nav.js keeps a snapshot of each screen in the
  stack (`cache`) and shows it in a `.page-layer` (closed shadow root, so ids
  never repeat) underneath or on top while `#main` slides. Swipe back drags
  `#main` over the snapshot from `KD.nav.peekBack()`; nothing flashes. Keep
  `html, body { overflow-x: clip }` so slides never widen the page.
- Deep screens get a native top bar (`.navbar`): nav.js moves the
  `header.page > .back` link into it as a chevron and fades the `h1` title in
  once it scrolls away. Write the back link as usual; do not style it.
- The workout is an overlay (`js/ui/player.js`), not a tab: `#workout` and
  `#workout/finish` open as a sheet over the screen in `#main`, which stays
  put (nav.js `OVERLAY`). A mini player shows above the tabs while a
  workout runs. The tabs are Home (`#today`), Friends (`#friends`), Schedule
  (`#week`), Notifications (`#notifications`) and Chat (`#chat`).
- Side menu (`js/ui/drawer.js`, items in `KD.config.menu`): slides in from
  the left like X, with your avatar, name and handle at its top (they open
  Profile). It opens by swiping right on a tab's first screen (installed
  app; deeper screens keep swipe back) or from the menu button on Home
  (Home only, so Safari has a way in). Profile (`#me`), Dashboard, Workout
  library, Progress, Goals, Your program, Settings and the admin screens
  open from it as pushed screens under the tab you were on (nav.js
  `tabOf`: only `day` is fixed to a tab; a post or member opened straight
  from a link goes under Friends). Settings
  also opens from the gear on Profile. Progress (`#history`) and the
  workout visualized (`#viz/<id>`) sit under Dashboard. Home keeps a
  Dashboard card.
- Logging in the player: after an exercise's last set the player asks how it
  felt, then moves to the next exercise with sets left (`KD.workout.nextOpen`);
  when every set is in it goes to `#workout/finish` ("Workout complete").
  Tap a logged set to edit it. Skip for now (no sets yet) moves on and the
  exercise waits; End exercise (some sets in) makes the logged sets what it
  was (`KD.workout.endItem`), nothing marked skipped. Swap (`js/ui/swap.js`,
  also in the day plan's ⋯ menu) offers similar exercises by rules
  (`js/logic/similar.js`, points in `KD.config.swap`: same program slot or main
  muscle, same kind, equipment from setup answers); program workouts ask "Just
  this workout" (default: a copy in `edits.add` with `swap_of`, the planned one
  in `edits.drop`) or "Every <day> in this phase" (`KD.programs.swapExercise`).
  Sets already logged stay on the old exercise, which ends there; the new one
  follows with the sets left (`KD.workout.replaceItem`). Bodyweight moves (`KD.library.isBodyweight`)
  log weight only when something is added. Exercises whose weight varies
  between machines (`KD.library.varies`, per exercise in prefs, Smith
  machines on by default) get targets by feel (`program.byFeel`), not a number.
  Timed exercises (a 15 min bike) get a clock instead of "Done set": elapsed
  of total with Start, Pause and Finish (`session.clock`, counted in workout
  seconds by `KD.timer.clock*`, kept on the phone only). It starts only on
  Start. Times are typed as minutes and seconds (`KD.timeField`); every
  number box takes typing (fields must never inherit `user-select: none`).
- The workout sheet has its own surface tokens (`#player-sheet` redefines
  `--bg`, `--surface`...), a dimmed scrim behind it and a gap at the top.
- Gestures (`js/ui/gestures.js`): swipe back, swipe to open the side menu
  and pull to refresh run only in the installed app. Use `KD.gestures.longPress`, `doubleTap` and `swipe` and
  `KD.haptic`; mark anything that drags sideways `data-noswipe`. Menus and
  confirms are bottom sheets (`KD.sheet`, `KD.confirm`); photos open in
  `KD.viewer`.
- Local first: every write goes to IndexedDB at once. Synced tables
  (`sessions`, `session_sets`, `workout_templates`, `programs`, `athlete_profiles`,
  `user_settings`, `goals`, `weigh_ins`, `posts`) also append to the
  `outbox` store, which `js/features/sync.js` drains to Supabase for signed-in
  members. Local stores use the Supabase column names. Rows brought down from
  the server are written with `KD.db.putRaw` so they are not re-queued.
  Rows missing from the server on a pull (deleted on another device) are
  removed with `KD.db.delRaw`, unless they still have changes queued. Pulls
  read every row page by page (`every()` in sync.js, until an empty page);
  never write a bare select that a server row limit could cut short.
- The server is the source of truth for everything a person would miss on a
  new phone or app. Nothing personal stays device-only: preferences live in
  `KD.prefs` (synced `user_settings` row, merged key by key with per-key
  timestamps), never in localStorage or the `settings` store. A new setting
  is a `KD.config.defaults` entry plus `KD.prefs.set`; a new switch map goes in
  `MAPS` in `js/core/prefs.js`.
- Accounts (`js/core/cloud.js`): sign-in by a code from the email (typed;
  template in `supabase/email/`, code only, since a tapped link signs in the
  browser, not the home screen app; a pasted link still works), then membership by invite (`redeem_invite`), then profile setup. The
  app never waits on the network. The email is never shown to anyone but its
  owner, and then masked; body stats and programs are owner-only (body stats can be shared later only by their own switch).
- One phone, one account (`js/features/account.js`): the device setting
  `owner` is the account the local data belongs to. Sync runs only once
  `KD.account.claim()` has settled it (`KD.account.mine()`). Signing in as
  another account, or signing out, puts that account's unsynced changes
  aside (`stash:<id>`, restored when it signs in again) and clears the
  synced stores. Download my data (`KD.account.collect`) reads every
  personal table page by page and lists any it could not read. Delete my
  account removes photos, then calls `delete_my_account()`
  (`supabase/007_delete_account.sql`); a new table with personal rows must
  cascade from `profiles` and be added to `MINE` in account.js.
- Programs: setup answers (`js/features/athlete.js`) feed the rule engine
  (`js/logic/program.js`), whose numbers, exercise lists and splits live in
  `js/core/training.js`. Program workouts are worked out fresh from the plan
  plus logged sets (`js/features/programs.js`); weights progress only from
  what was logged and rated.
- Changing one program workout (`js/ui/dayplan.js`, `KD.programs.addExercise`,
  `reorder`, `removeItem`): on the day screen and the overview, before Start,
  and from the workout sheet. Adds ask "Just this workout" (default,
  `phase.edits['w/d'].add`) or "Every <day> in this phase" (into
  `phase.days[d].items`, `added: true`); drag by the `.grip` handle
  (`KD.reorder`) or hold for a sheet; order and left-out items are per
  workout (`edits.order`, `edits.drop`). Program workouts are built from
  `KD.programs.dayItems`; session items keep `plan_item_id`, and while that
  workout runs every change goes to the session too, so the two always match.
- Program calendar (`js/logic/schedule.js`): each program day has a weekday
  (`data.schedule`), each program week a calendar week (`phase.anchors`).
  When a calendar week ends, unfinished days are marked missed (unless none
  were done; then the week moves). A week's targets are made once when it
  begins (`phase.plans`) and compared with the week before (up, down, same,
  new, assumed). A workout done on another day (early or late) counts for its
  planned day everywhere (`KD.programs.calendar` gives `doneOn` and `when`);
  week strips with a program count program workouts (`KD.programs.tally`). Unlogged exercises keep their target, marked as assumed.
  A missed workout can be made up until the end of the next calendar week
  (`KD.schedule.makeUpBy`, `training.makeUpWeeks`; `KD.programs.makeUps`):
  Home, the day screen and the overview offer "Make it up" (plan, then
  Start), it counts for its planned day ("Made up today"), and the current
  week's kept ('assumed') targets for days not done yet are worked out again
  from its sets (`KD.programs.catchUp`, `plans[w].caught`). "Leave it missed"
  only hides the offer (prefs `letMissed`); missed stays recorded.
  A missed workout that can still be made up waits above the days on
  Schedule ("Missed last week") and can be dragged onto a day this week
  (`phase.makeups`, `'w/d' -> day key`, `KD.programs.planMakeUp`,
  `makeUpDays`); it still counts for its own week, never this week's tally.
  A workout done on another day of its own calendar week moved there: it is
  listed once, on the day it was done ("Done, planned for Friday",
  `entry.planned`); one done in another week stays on its planned day and the
  day it was done says which day it counted for (`KD.programs.countsFor`).
  A workout not started can be dragged even from a day gone by, to today or
  later. A workout left running more than `training.idleEndMinutes` after its
  last set ends just after that set (`KD.workout.idleEnd`, `tidyIdle`).
  A single workout can move to another day of its week (`phase.moves`,
  `'week/day' -> weekday`, via `KD.programs.moveDay`); "Every week" changes
  `data.schedule` from that week on (`moveEvery`). On Schedule you hold and
  drag a card; the day screen and a sheet (`KD.moveWorkout`) are the fallback.
- Dashboard (`js/views/dashboard.js`): worked out on the device from sessions
  and sets (`js/logic/insights.js`: `compute`, `progress` over a range,
  `relative` to body weight; `standards` is the slot for sourced percentile
  tables, never invented numbers). The statistics sections live in
  `js/views/stats.js` (`KD.statsView.sections`). `#viz/<id>` (`js/views/viz.js`)
  draws one workout: session flow, a timeline lane per exercise, set by set.
  Exercise colors are the validated categorical order in `--v1..--v8`; every
  series is labelled. `KD.insights.card(st, share)` is what friends will see;
  Profile's switches (prefs `share`) decide its parts. Height, weight
  and age (from setup answers) are share items that stay off until switched
  on. The server applies the switches in `member_cards` (body stats read
  from the owner-only `athlete_profiles` only when switched on).
- Lift stats (Dashboard core lifts, strength for your size, records, new
  bests, the friend card's top lifts) cover tracked lifts only:
  `KD.config.coreLifts` (bench, squat, deadlift families, charted one
  exercise at a time) plus lifts added with Choose lifts (prefs `tracked`,
  `KD.library.tracked`, via `KD.insights.trackedOnly`). Totals, volume,
  streaks, muscle balance and the workout visualized count every exercise.
- Goals (`js/features/goals.js`, rules in `js/logic/goals.js`, screens in
  `js/views/goals.js`): lift, consistency and body weight goals at `#goals`
  and `#goal/<id>` under Profile, a strip on the Dashboard, a celebration on
  the workout summary and a toast when a set hits one. Never suggest or
  prefill a target (the owner's rule); show the person's own numbers only.
  Goals are shared with members by default and can be private. Friends read
  only `member_goals` (title, `public` { pct, line }); body weight goals share
  the change, never the weight. Accountability: database triggers post a
  goal when it is set (`goal_set`), hit (`goal_hit`), missed (`goal_missed`,
  once per date) or changed and reset (`goal_update`; edits within a day
  make one post, moved to the time of the latest change, file 018), all
  following the goal's shared or private switch
  (`supabase/017_goal_posts.sql`). A post's time is always when the event
  happened. A missed goal asks for an answer on Home,
  on the goal and in a `goal_missed` notification: Reset goal
  (`#goal/<id>?reset=1`, a new date required, target kept or changed by the
  person) or Close it out (status `ended`, listed under Closed). The client
  never offers to remove a goal post; `likes` are the cheers.
- Timeline (`js/features/social.js`, cards in `js/ui/post.js`, body rules in
  `js/logic/posts.js`, SQL in `supabase/009_timeline.sql`): posts are
  workouts (post id = session id; body is a summary, never notes, effort,
  ratings or body stats), goal hits (made by a trigger) and notes (your own
  words). Your own posts are a synced local store (`posts`); the feed is read
  from the server with `feed()`, cursor-paged by (created_at, id), never by
  offset. Finished workouts post automatically unless Settings says "Only if
  I choose" (prefs `share.activity`); the finish screen has a per-workout
  switch and any post can be made private or removed. Friend cards read
  `member_cards`, which applies the share switches on the server; the phone
  saves only workouts, streak, workouts a week and top lifts to
  `profile_cards`. Likes are cheers (double-tap).
- Notifications (`js/features/notify.js`, screen `js/views/notifications.js`,
  SQL `supabase/012_notifications.sql`): rows in `notifications`, readable
  only by the person they are for (admins too). The database makes cheers,
  comments, replies and "joined with your invite" with triggers; the phone
  adds only its own reminders (`goal_deadline`, `goal_missed`, `phase_ready`) once per
  `key`, after a sync (`KD.notify.check`). Time-based copy is exact and
  worked out when shown (`KD.goalRules.dueWords`: "2 days left", "Due
  tomorrow"), never rounded to a week. Read through `my_notifications()`
  cursor-paged by (created_at, id); the badge is `unread_notifications()`;
  opening the tab calls `mark_notifications_read()`. Kinds switch off in
  Settings (prefs `notify`), and the server checks the same switches
  (`notify_wanted`). A new kind is a check value in SQL, a `describe` case
  in the view and, if it can be switched off, a `KD.config.notifyKinds`
  entry. Never put message or comment text in usage events.
- Chat (`js/features/chat.js`, screens `js/views/chat.js`, SQL
  `supabase/013_chat.sql`): private 1:1 messages. `#chat` lists your
  conversations (`my_chats()`, cursor (last_at, id)), `#chat/new` picks a
  member (from `member_cards`), `#chat/<id>` is one conversation
  (`chat_messages()`, cursor (created_at, id), new ones polled every few
  seconds while open). Conversations are made only by `start_chat()`;
  RLS lets only the two members read or write (no admin rule, ever).
  Message ids are made on the phone so a retry is never a double. Blocks
  stop messages both ways. The Chat badge is `unread_chats()`. Messages
  are never kept on the phone and never in usage events (only
  `message_send`, `chat_start`).
- Usage tracking (`js/features/usage.js`, SQL in `supabase/010_usage.sql`):
  `KD.usage.track(name, props)` records behavior, never content (no post,
  comment or note text, no weights or body stats). Only names in
  `KD.config.usage.events` are recorded; a new feature adds its event there
  and one `track` call. Screens are recorded from the hash with ids left out.
  Events queue in the `events` store (not the outbox) and sync sends them in
  batches to `app_events`, upserting by id so resends are ignored; a failure
  never stops a backup. The queue is capped (`maxQueue`) and drops are
  recorded as `events_dropped`. Settings and the join screen say what is
  recorded.
- Insights (`#insights`, `#insights/<member id>`, `js/views/insights.js`,
  rules in `js/logic/usage.js`): admin only, under Profile. Read only through
  `admin_usage()` and `admin_usage_person()`, which aggregate on the server
  and refuse non-admins; never select raw `app_events` for this. Thresholds
  for rising, steady and fading are `KD.config.usage.trend`.
- Drill-downs (`#drill?by=&<filters>`, `js/views/drill.js`, SQL
  `admin_usage_drill` in `supabase/011_usage_drill.sql`): every number,
  bar, column and square on Insights opens on double-tap (single tap reads
  it and offers See who). Levels: people, then a person's visits, then a
  visit's events (ground level, with time on each screen). Filters live in
  the address and show as removable chips. Lists are cursor-paged by
  (time, id). Time on screen is worked out on the server from the event
  order (next screen, `app_hide`, or the visit's last event; at most 30 min).
- Reports by email (`admin_email_report`, `admin_report_schedule`): sent by
  the database through Brevo's API with `pg_net`, Mondays with `pg_cron`.
  The API key and sender are Vault secrets, recipients are admins' sign-in
  emails; nothing personal in the repo. The email's labels come from
  `KD.config.usage` (sent with each request).
- Brand (`js/ui/brand.js`): the High five K icon (`icons/icon.svg`; PNGs from
  `node tools/make-icons.js`), the name, "Lift each other." and "Fitness for
  you and your tribe." on sign in, join and About. Voice: the friend who
  spots you; hype for real wins, never corny. Rotating lines live in
  `KD.config.voice` and are picked by id (`KD.voice.pick`, `js/logic/voice.js`)
  so one moment always reads the same. A program workout whose day slipped by
  offers to move to a day left this week, or "Not this week" (prefs
  `letSlide`); never a skip.
- Welcome to Kindred (`#welcome`, `js/views/welcome.js`): a full-screen,
  swipeable intro new members see once after joining, before profile setup;
  replayable from Settings. The cards' words live in `KD.config.intro.slides`
  (each names a drawing in `KD.views.welcome.art`, plain HTML and CSS that
  animate only on the card on screen; reduced motion shows them finished).
  Finishing or skipping stores the version in prefs `introSeen` (synced);
  raise `KD.config.intro.version` to show a changed intro again.
- Onboarding: invite links open `#join?invite=<code>` (`js/views/join.js`,
  full screen), which says who invited you (`invite_preview()`, file 019)
  and gives home screen steps for the phone and browser it detects. On
  iPhone the home screen app has its own storage, so the code is shown to
  copy and the join form has Paste (`KD.cloud.findInvite` pulls the code out
  of any pasted text). The installed app's first open, signed out, goes to
  sign in. Admins and Ambassadors send invites from `#invites`: number,
  level, Send opens Messages (`sms:` link, free; text in
  `KD.config.inviteText`). Admins see `#members` (`admin_members()`): level,
  joined, last active, visits, time in app, workouts, who invited them, and
  invites not used yet.
- Setup answers: `#answers` lists them; `#setup/<n>?edit=1` changes one.
- Privacy Policy and Terms (`#privacy`, words in `js/core/policy.js`, screens
  in `js/views/privacy.js`): plain English, true to what the code keeps and
  shares. A feature that keeps something new or shares it in a new way
  updates the policy too; a change that matters raises `KD.policy.version`
  and `updated`. Joining needs the "I agree" tick (`KD.consent.tick`, saved
  by `accept` once a member). A member the server says has not agreed to the
  current version is sent to `#agree` (full screen) by nav.js before any
  other screen (`KD.consent.blocks`; Account and Privacy stay open). Record:
  `consents` (owner only, insert only, `supabase/020_consent.sql`) plus
  prefs `agreed`; an agreement made offline is sent on the next check.
  Never stop anyone on a network guess.
- Third-party code is vendored in `vendor/` with an exact version in the file
  name and its licence beside it. No npm or build step in the app.
- The workout timer stores timestamps, never a running count.
- Weights are stored in kilograms, converted for display.
- Text is set with `textContent` (via `KD.h`), never `innerHTML`.
- CSS animation names must be unique (prefix `kd-`).

## Exercise library

The app reads only `data/exercises.json`. To refresh it from the source:

    node tools/import-library.js

That runs the adapter in `js/features/library/free-exercise-db.js` and writes
the data file plus `data/library-report.json`. A new source is a new adapter
with the same `meta`, `fetchAll()`, `normalize()` contract.

## Test and release

1. `node tools/test.js` runs the headless suite at phone (400x860) and
   desktop (1440x900) widths with fake images; it must pass with no script
   errors. `--shots` saves screenshots to `screenshots/` (ignored by git).
   Accounts and sync run against `tools/fake-supabase.js`, never a real
   project; `--accounts` runs only those, `--programs` only the program flow,
   `--gestures` only touch gestures and navigation, `--weekly` the program
   calendar and week-to-week targets, `--overlay` the workout sheet and mini player, `--dayedit` changing a program workout, `--swap` Swap and End exercise, `--stats` the statistics,
   `--goals` goals, `--timeline` the Friends timeline, `--usage` usage
   tracking and Insights, `--privacy` the privacy policy and agreeing to it.
2. Bump the version in three places together: `KD.VERSION` in `js/main.js`,
   `version.json` (with a one-line note), and `CACHE` in `sw.js`.
3. Check `git status` for stray data or backup files before committing.
4. Work on a branch and open a PR; GitHub Pages deploys from `main`.
