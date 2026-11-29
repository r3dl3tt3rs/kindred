/* Config over code: lists and defaults that shape behavior live here. */
(function () {
  var KD = window.KD;

  KD.config = {
    appName: 'Kindred',

    // Supabase is not set up yet. When it is, put the project URL and the
    // public anon key here (both are designed to be public; RLS protects data).
    // Leave empty and the app stays fully local.
    supabase: { url: '', anonKey: '' },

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
      weightStep: { kg: 2.5, lb: 5 }
    },

    // Rough timing used to estimate how long a planned workout takes.
    estimate: { secondsPerRep: 3, setupSeconds: 30 },

    // Effort scale on the finish screen.
    effortMax: 10,

    // How long an unfinished workout stays resumable before it is offered as abandoned.
    staleSessionHours: 12
  };
})();
