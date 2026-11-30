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
      letSlide: ''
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

    // Effort scale on the finish screen.
    effortMax: 10,

    // How long an unfinished workout stays resumable before it is offered as abandoned.
    staleSessionHours: 12
  };
})();
