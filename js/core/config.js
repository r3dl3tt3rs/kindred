/* Config over code: lists and defaults that shape behavior live here. */
(function () {
  var KD = window.KD;

  KD.config = {
    appName: 'Kindred',

    // Supabase project. The URL and the publishable key are designed to be
    // public: the database rules (RLS) protect the data. Never put the
    // service role or secret key here. Empty values keep the app fully local.
    supabase: {
      url: 'https://ijmtivxdupzlbxoruvxs.supabase.co',
      anonKey: 'sb_publishable_9TPyANVJOHbCgS6_y795Vw_7U-SbvWc'
    },

    library: {
      file: 'data/exercises.json',
      starterFile: 'data/starter-workouts.json'
    },

    categories: ['strength', 'cardio', 'mobility', 'plyometric', 'powerlifting', 'olympic', 'strongman', 'other'],
    // Categories logged by time rather than reps.
    timedCategories: ['cardio', 'mobility'],
    // Holds such as a plank are logged by time too.
    timedForces: ['static'],

    equipment: ['none', 'dumbbell', 'barbell', 'kettlebell', 'cable', 'machine', 'band',
      'medicine ball', 'exercise ball', 'foam roller', 'ez bar', 'other'],
    equipmentLabels: { none: 'Bodyweight', 'ez bar': 'EZ bar' },

    muscles: ['abdominals', 'abductors', 'adductors', 'biceps', 'calves', 'chest', 'forearms',
      'glutes', 'hamstrings', 'lats', 'lower back', 'middle back', 'neck', 'quadriceps',
      'shoulders', 'traps', 'triceps'],

    levels: ['beginner', 'intermediate', 'advanced'],
    goals: ['strength', 'hypertrophy', 'endurance', 'general'],

    defaults: {
      units: 'kg',          // 'kg' or 'lb'
      restSeconds: 90,
      sets: 3,
      reps: 10,
      timedSeconds: 30,
      sound: true,
      vibrate: true,
      weightStep: { kg: 2.5, lb: 5 },
      // What friends see on your card and the timeline (Profile tab).
      share: { workouts: true, streak: true, perWeek: true, lifts: true, activity: true, height: false, weight: false, age: false },
      // Lifts you added to or took off the Dashboard ({ key: true|false }); see coreLifts.
      tracked: {},
      // A slipped program workout the person chose not to move ('programId:week/day').
      letSlide: '',
      // A week of missed program workouts the person chose not to make up ('programId:week').
      letMissed: '',
      // The Welcome to Kindred intro version this account has seen (0: never).
      introSeen: 0,
      // The Privacy Policy and Terms version this account agreed to, and when
      // ({ version, at }); see js/core/policy.js and js/features/consent.js.
      agreed: null,
      // Notification kinds switched on (Settings > Notifications); see notifyKinds.
      notify: { cheer: true, comment: true, joined: true, goals: true, program: true }
    },

    // Settings > Notifications, one switch each. The server reads the same
    // switches (supabase/012_notifications.sql, notify_wanted).
    notifyKinds: [
      { id: 'cheer', label: 'Cheers', sub: 'Someone cheered your workout or post' },
      { id: 'comment', label: 'Comments', sub: 'On your posts, and replies on posts you commented on' },
      { id: 'joined', label: 'New members', sub: 'Someone joined with your invite' },
      { id: 'goals', label: 'Goal deadlines', sub: 'A goal is due within a week, or its date passed' },
      { id: 'program', label: 'Your program', sub: 'Your next phase is ready to review' }
    ],

    // Welcome to Kindred: the intro new members see once after joining
    // (js/views/welcome.js), replayable from Settings. Edit the slides here;
    // art picks a drawing from KD.views.welcome.art. Raise version when the
    // intro changes enough that members should see it again.
    intro: {
      version: 1,
      slides: [
        { id: 'hello', art: 'brand', title: 'Welcome to Kindred', tag: 'Lift each other.',
          body: 'Fitness for you and your tribe. Here is how it works.' },
        { id: 'plan', art: 'week', title: 'A plan built around your week',
          body: 'Answer a few questions and Kindred lays out your training days, lifts and targets. Weights go up from what you actually log.' },
        { id: 'log', art: 'log', title: 'Log every set as you go',
          body: 'Pick your workout and hit Start when you are ready. Tap each set when it is done, the rest timer runs, and the next lift is lined up.' },
        { id: 'friends', art: 'cheer', title: 'Your tribe has your back',
          body: 'Finished workouts land on the Friends timeline. Double-tap a post to cheer someone on. You choose what gets shared.' },
        { id: 'progress', art: 'bars', title: 'Watch yourself get stronger',
          body: 'Your Dashboard turns every set into progress: lifts over time, new bests, streaks and goals you set yourself.' }
      ],
      next: 'Next',
      done: 'Let\'s go',
      skip: 'Skip'
    },

    // Rotating lines in Kindred's voice (js/logic/voice.js).
    voice: {
      win: ['Hell yeah', 'Killing it', 'LFG'],
      props: ['Smash that like button.', 'Props are in order.', 'Show some love.']
    },

    // The parts of your stats card a friend could see; each can be switched off.
    shareItems: [
      { id: 'workouts', label: 'Workouts logged', sub: 'How many workouts you have done' },
      { id: 'streak', label: 'Week streak', sub: 'Weeks in a row with a workout' },
      { id: 'perWeek', label: 'Workouts a week', sub: 'Your average over the last 7 weeks' },
      { id: 'lifts', label: 'Top lifts', sub: 'Your three best sets by estimated max' },
      // Set in Settings (Post finished workouts: Automatically or Only if I choose).
      { id: 'activity', label: 'Post finished workouts', sub: 'Automatically, unless switched off when you finish', settings: true },
      { id: 'height', label: 'Height', sub: 'From your setup answers', body: true },
      { id: 'weight', label: 'Body weight', sub: 'From your setup answers', body: true },
      { id: 'age', label: 'Age', sub: 'Worked out from your birth year', body: true }
    ],

    // The lifts the Dashboard tracks over time and against body weight. Each is
    // a family of library exercises, logged and charted one exercise at a time
    // (a Smith machine bench is not mixed with a barbell bench). You can add any
    // other weighted lift, or take one of these off (prefs 'tracked').
    coreLifts: [
      { id: 'bench', label: 'Bench press', keys: ['Barbell_Bench_Press_-_Medium_Grip', 'Bench_Press_-_Powerlifting', 'Wide-Grip_Barbell_Bench_Press',
        'Close-Grip_Barbell_Bench_Press', 'Smith_Machine_Bench_Press', 'Dumbbell_Bench_Press', 'Machine_Bench_Press'] },
      { id: 'squat', label: 'Squat', keys: ['Barbell_Squat', 'Barbell_Full_Squat', 'Front_Barbell_Squat', 'Wide_Stance_Barbell_Squat', 'Box_Squat',
        'Smith_Machine_Squat'] },
      { id: 'deadlift', label: 'Deadlift', keys: ['Barbell_Deadlift', 'Sumo_Deadlift', 'Trap_Bar_Deadlift'] }
    ],

    // Lift progress ranges on the Dashboard.
    ranges: [
      { id: '1m', label: '1M', days: 30, name: 'this month' },
      { id: '3m', label: '3M', days: 91, name: 'the last 3 months' },
      { id: '1y', label: '1Y', days: 365, name: 'the last year' },
      { id: 'all', label: 'All', days: null, name: 'all time' }
    ],

    // Rough timing used to estimate how long a planned workout takes.
    estimate: { secondsPerRep: 3, setupSeconds: 30 },

    // Goals (js/features/goals.js). Kindred never suggests a target: people
    // type their own. New goals are shared with members unless switched off.
    goalSetting: { visibility: 'members' },

    // How long an invite code from the app stays valid.
    inviteDays: 30,
    // Invite levels (supabase/014_invite_levels.sql). Only admins ever see
    // these names; rename them here. Admin is profiles.role, the others
    // live in member_levels. A Member cannot invite.
    accessLevels: {
      admin: { label: 'Admin', sub: 'Invites Ambassadors and Members' },
      ambassador: { label: 'Ambassador', sub: 'Can invite Members' },
      member: { label: 'Member', sub: 'Joins and uses Kindred, cannot invite' }
    },
    // What an admin can invite someone to, default first.
    inviteLevels: ['member', 'ambassador'],
    // The invite text Send puts in Messages (js/views/invites.js): this, the
    // code, the steps numbered, then the link. Keep it short.
    inviteText: {
      intro: 'Join me on Kindred, our workout app.',
      code: 'Your invite code:',
      steps: [
        'Tap the link below and open it in Chrome',
        'Add it to your home screen (iPhone: Share icon, then Add to Home Screen. Android: \u22ee menu, then Add to Home screen)',
        'Open Kindred from your home screen and sign in with your email'
      ]
    },

    // Usage tracking (js/features/usage.js, supabase/010_usage.sql) and the
    // admin Insights screen (js/views/insights.js). Behavior only, never
    // content. Only events named here are recorded; label is what Insights
    // shows, group puts features side by side.
    // The side menu (js/ui/drawer.js), top to bottom. admin: admins only;
    // invite: only people who can invite; foot: pinned to the bottom.
    menu: [
      { id: 'profile', label: 'Profile', href: '#me' },
      { id: 'dashboard', label: 'Dashboard', href: '#dashboard' },
      { id: 'library', label: 'Workout library', href: '#library' },
      { id: 'progress', label: 'Progress', href: '#history' },
      { id: 'goals', label: 'Goals', href: '#goals' },
      { id: 'program', label: 'Your program', href: '#program' },
      { id: 'invites', label: 'Invite friends', href: '#invites', invite: true },
      { id: 'members', label: 'Members', href: '#members', admin: true },
      { id: 'insights', label: 'Insights', href: '#insights', admin: true },
      { id: 'settings', label: 'Settings', href: '#settings', foot: true }
    ],
    usage: {
      events: {
        app_open:        { label: 'Opened the app', group: 'App' },
        app_hide:        { label: 'Left the app', group: 'App' },
        screen:          { label: 'Opened a screen', group: 'App' },
        workout_start:   { label: 'Started a workout', group: 'Workouts' },
        set_log:         { label: 'Logged a set', group: 'Workouts' },
        set_edit:        { label: 'Edited a set', group: 'Workouts' },
        exercise_swap:   { label: 'Swapped an exercise', group: 'Workouts' },
        exercise_end:    { label: 'Ended an exercise early', group: 'Workouts' },
        workout_finish:  { label: 'Finished a workout', group: 'Workouts' },
        workout_abandon: { label: 'Ended a workout early', group: 'Workouts' },
        plan_create:     { label: 'Planned a workout', group: 'Workouts' },
        program_create:  { label: 'Started a program', group: 'Programs' },
        program_advance: { label: 'Moved to the next phase', group: 'Programs' },
        workout_move:    { label: 'Moved a program workout', group: 'Programs' },
        program_add:     { label: 'Added an exercise to a program workout', group: 'Programs' },
        goal_create:     { label: 'Set a goal', group: 'Goals' },
        goal_hit:        { label: 'Hit a goal', group: 'Goals' },
        goal_reset:      { label: 'Reset a missed goal', group: 'Goals' },
        goal_close:      { label: 'Closed a missed goal', group: 'Goals' },
        weigh_in:        { label: 'Logged body weight', group: 'Goals' },
        post_workout:    { label: 'Posted a workout', group: 'Friends' },
        post_note:       { label: 'Posted a note', group: 'Friends' },
        post_private:    { label: 'Made a post private', group: 'Friends' },
        post_remove:     { label: 'Removed a post', group: 'Friends' },
        cheer:           { label: 'Cheered a post', group: 'Friends' },
        comment:         { label: 'Commented', group: 'Friends' },
        invite_create:   { label: 'Made an invite', group: 'Friends' },
        invite_text:     { label: 'Texted an invite', group: 'Friends' },
        profile_edit:    { label: 'Edited their profile', group: 'Profile' },
        photo_set:       { label: 'Changed their photo', group: 'Profile' },
        setting_change:  { label: 'Changed a setting', group: 'Profile' },
        data_download:   { label: 'Downloaded their data', group: 'Profile' },
        intro_done:      { label: 'Finished the welcome intro', group: 'App' },
        intro_skip:      { label: 'Skipped the welcome intro', group: 'App' },
        terms_agree:     { label: 'Agreed to the privacy policy and terms', group: 'App' },
        menu_open:       { label: 'Opened the side menu', group: 'App' },
        notification_open: { label: 'Opened a notification', group: 'Friends' },
        chat_start:      { label: 'Started a chat', group: 'Friends' },
        message_send:    { label: 'Sent a message', group: 'Friends' },
        events_dropped:  { label: 'Events not recorded (phone queue full)', group: 'App' }
      },
      // Screen names for Insights; a screen not listed shows its own name.
      screens: {
        today: 'Home', friends: 'Friends', week: 'Schedule', notifications: 'Notifications', chat: 'Chat', 'chat/one': 'A chat', 'chat/new': 'New message', dashboard: 'Dashboard', me: 'Profile',
        welcome: 'Welcome intro', settings: 'Settings', account: 'Account', invites: 'Invite friends', profile: 'Edit profile', library: 'Exercise library',
        exercise: 'An exercise', overview: 'Workout overview', plan: 'Plan a workout', workout: 'Workout player',
        'workout/finish': 'Workout complete', history: 'Progress', 'history/one': 'A past workout', viz: 'Workout visualized',
        program: 'Your program', setup: 'Setup questions', answers: 'Setup answers', day: 'A day', goals: 'Goals', goal: 'A goal',
        join: 'Invite landing page', members: 'Members', privacy: 'Privacy and terms', agree: 'Agree to privacy and terms',
        post: 'A post', person: 'A member', insights: 'Insights', 'insights/person': 'Insights: a member', drill: 'Insights: details'
      },
      visitGapMinutes: 30,   // away this long, and the next open is a new visit
      maxQueue: 3000,        // events kept on the phone while offline; the oldest go first, counted
      batch: 200,            // events sent per request
      ranges: [
        { days: 7, label: '7D' }, { days: 30, label: '30D' }, { days: 90, label: '90D' }, { days: 365, label: '1Y' }
      ],
      // Rising, steady or fading: active days a week over the last `recent`
      // weeks against the `base` weeks before. A change under `minChange`
      // (relative) or `minDays` (days a week) is steady.
      trend: { recent: 2, base: 4, minChange: 0.3, minDays: 0.5, quietDays: 14, newDays: 14 }
    },

    // Swap exercise: similar exercises, worked out by rules (js/logic/similar.js).
    // An exercise must share a main muscle (or a program slot) to be offered;
    // these points rank what is left. Timed and rep exercises never swap for
    // each other, and stretches only for stretches.
    swap: {
      shown: 6,              // suggestions on the sheet; the library has the rest
      points: {
        slot: 100,           // listed for the same program slot (squat, row...)
        mainMuscle: 30,      // same first main muscle
        otherMuscle: 12,     // shares another main muscle
        force: 10,           // push, pull or static, same as the original
        mechanic: 10,        // compound or isolation, same as the original
        equipment: 6,        // same equipment
        secondary: 2,        // each shared secondary muscle (up to 3)
        nameWord: 4,         // each shared word in the name ("press", "row"), up to 3
        level: 3,            // same level
        advanced: -15        // advanced moves rank lower for everyone
      }
    },

    // Effort scale on the finish screen.
    effortMax: 10,

    // How long an unfinished workout stays resumable before it is offered as abandoned.
    staleSessionHours: 12
  };
})();
