/* Training rules: the numbers and lists behind recommended programs.
 * Config over code: js/logic/program.js reads only this, so tuning a goal,
 * a split or the progression is an edit here, not a code change.
 *
 * Exercise keys are free-exercise-db source ids (without the "free-exercise-db:"
 * prefix). tools/test.js checks every key here exists in the library.
 */
(function () {
  var KD = window.KD;

  KD.config.training = {
    // Answers offered during setup.
    goals: [
      { id: 'muscle', label: 'Build muscle', sub: 'Look and feel stronger, add size' },
      { id: 'strength', label: 'Get stronger', sub: 'Lift heavier on the big lifts' },
      { id: 'fat_loss', label: 'Lose fat and get fit', sub: 'Strength work plus conditioning' },
      { id: 'general', label: 'Stay healthy', sub: 'A bit of everything, sustainable' },
      { id: 'endurance', label: 'Build endurance', sub: 'Higher reps, shorter rests, more cardio' }
    ],
    experience: [
      { id: 'beginner', label: 'New to lifting', sub: 'Less than 6 months, or a long break' },
      { id: 'intermediate', label: 'Some experience', sub: '6 months to 2 years of steady training' },
      { id: 'advanced', label: 'Experienced', sub: 'More than 2 years, comfortable with the big lifts' }
    ],
    // Where you train. Each choice maps to the equipment it unlocks.
    places: [
      { id: 'gym', label: 'A full gym', equipment: ['none', 'barbell', 'dumbbell', 'cable', 'machine', 'kettlebell', 'ez bar', 'band', 'exercise ball', 'pullup bar'] },
      { id: 'home', label: 'Home with dumbbells', equipment: ['none', 'dumbbell', 'band'] },
      { id: 'bodyweight', label: 'No equipment', equipment: ['none'] }
    ],
    // Extra equipment someone can tick on top of the place.
    extras: ['barbell', 'dumbbell', 'kettlebell', 'band', 'pullup bar', 'exercise ball', 'cable', 'machine'],
    limits: [
      { id: 'knees', label: 'Knees' },
      { id: 'lower_back', label: 'Lower back' },
      { id: 'shoulders', label: 'Shoulders' }
    ],
    daysChoices: [2, 3, 4, 5, 6],
    minutesChoices: [30, 45, 60, 75, 90],
    // Which weekdays (Mon 0 to Sun 6) the workouts fall on, by days a week.
    // People can change them on the Program screen.
    weekdays: { 1: [0], 2: [0, 3], 3: [0, 2, 4], 4: [0, 1, 3, 4], 5: [0, 1, 2, 4, 5], 6: [0, 1, 2, 3, 4, 5], 7: [0, 1, 2, 3, 4, 5, 6] },
    // A program started on or after this weekday (Fri) begins the following Monday.
    wrapUpDay: 4,
    // A missed workout can be made up until the end of this many calendar
    // weeks after its own week. It still counts for its planned day.
    makeUpWeeks: 1,
    // A workout left running long after its last set (the phone went in a
    // pocket) ends this long after that set, so it does not count 19 hours.
    idleEndMinutes: 60,
    idleGraceMinutes: 2,

    // Equipment an exercise needs, when the library's own list is not the
    // whole story (a goblet squat works with a dumbbell; pull-ups need a bar).
    needs: {
      Goblet_Squat: ['dumbbell', 'kettlebell'],
      Pullups: ['pullup bar'],
      'Chin-Up': ['pullup bar'],
      Inverted_Row: ['pullup bar', 'barbell'],
      Hanging_Leg_Raise: ['pullup bar'],
      Bench_Dips: ['none'],
      Hyperextensions_Back_Extensions: ['machine']
    },

    // Movement slots. Candidates are in order of preference; the first one the
    // person can do is used, and "variant" picks a later one for variety.
    // avoid: limits that rule the whole slot out unless a candidate is marked safe.
    slots: {
      squat: { label: 'Squat', lower: true, candidates: ['Barbell_Squat', 'Leg_Press', 'Goblet_Squat', 'Dumbbell_Squat', 'Smith_Machine_Squat', 'Bodyweight_Squat'], kneeSafe: ['Leg_Press'] },
      hinge: { label: 'Hinge', lower: true, candidates: ['Romanian_Deadlift', 'Stiff-Legged_Dumbbell_Deadlift', 'Barbell_Deadlift', 'One-Arm_Kettlebell_Swings', 'Smith_Machine_Stiff-Legged_Deadlift', 'Single_Leg_Glute_Bridge'], backSafe: ['Single_Leg_Glute_Bridge'] },
      lunge: { label: 'Single leg', lower: true, candidates: ['Split_Squat_with_Dumbbells', 'Dumbbell_Lunges', 'Barbell_Walking_Lunge', 'Dumbbell_Step_Ups', 'Bodyweight_Walking_Lunge', 'Step-up_with_Knee_Raise'] },
      glute: { label: 'Glutes', lower: true, candidates: ['Barbell_Hip_Thrust', 'Barbell_Glute_Bridge', 'Single_Leg_Glute_Bridge', 'Butt_Lift_Bridge'] },
      quad_iso: { label: 'Quads', lower: true, candidates: ['Leg_Extensions', 'Single-Leg_Leg_Extension'] },
      ham_curl: { label: 'Hamstrings', lower: true, candidates: ['Lying_Leg_Curls', 'Seated_Leg_Curl', 'Ball_Leg_Curl', 'Stiff-Legged_Dumbbell_Deadlift'] },
      calves: { label: 'Calves', lower: true, candidates: ['Standing_Calf_Raises', 'Seated_Calf_Raise', 'Standing_Dumbbell_Calf_Raise', 'Calf_Raises_-_With_Bands'] },
      h_push: { label: 'Chest press', candidates: ['Barbell_Bench_Press_-_Medium_Grip', 'Dumbbell_Bench_Press', 'Machine_Bench_Press', 'Pushups'] },
      incline_push: { label: 'Incline press', candidates: ['Incline_Dumbbell_Press', 'Barbell_Incline_Bench_Press_-_Medium_Grip', 'Smith_Machine_Incline_Bench_Press', 'Push-Ups_With_Feet_Elevated'] },
      v_push: { label: 'Overhead press', candidates: ['Standing_Military_Press', 'Seated_Dumbbell_Press', 'Machine_Shoulder_Military_Press', 'Arnold_Dumbbell_Press', 'Push-Ups_With_Feet_Elevated'] },
      h_pull: { label: 'Row', candidates: ['Seated_Cable_Rows', 'One-Arm_Dumbbell_Row', 'Bent_Over_Two-Dumbbell_Row', 'Bent_Over_Barbell_Row', 'Smith_Machine_Bent_Over_Row', 'Inverted_Row', 'Superman'], backSafe: ['Seated_Cable_Rows', 'One-Arm_Dumbbell_Row', 'Inverted_Row', 'Superman'] },
      v_pull: { label: 'Pulldown', candidates: ['Wide-Grip_Lat_Pulldown', 'Pullups', 'Close-Grip_Front_Lat_Pulldown', 'Chin-Up', 'Bent-Arm_Dumbbell_Pullover', 'Bent_Over_Two-Dumbbell_Row_With_Palms_In', 'One-Arm_Dumbbell_Row', 'Superman'] },
      chest_fly: { label: 'Chest fly', candidates: ['Cable_Crossover', 'Dumbbell_Flyes', 'Push-Up_Wide'] },
      lateral: { label: 'Side delts', candidates: ['Side_Lateral_Raise', 'Smith_Machine_One-Arm_Upright_Row', 'Band_Pull_Apart'] },
      rear_delt: { label: 'Rear delts', candidates: ['Face_Pull', 'Reverse_Flyes', 'Band_Pull_Apart', 'Superman'] },
      biceps: { label: 'Biceps', candidates: ['Dumbbell_Bicep_Curl', 'Barbell_Curl', 'Hammer_Curls', 'Standing_Biceps_Cable_Curl', 'Machine_Bicep_Curl', 'Chin-Up'] },
      triceps: { label: 'Triceps', candidates: ['Triceps_Pushdown', 'Standing_Dumbbell_Triceps_Extension', 'Lying_Triceps_Press', 'Machine_Triceps_Extension', 'Tricep_Dumbbell_Kickback', 'Bench_Dips', 'Standing_Towel_Triceps_Extension'] },
      core: { label: 'Core', candidates: ['Plank', 'Dead_Bug', 'Cable_Crunch', 'Pallof_Press', 'Side_Bridge', 'Crunches'] },
      conditioning: { label: 'Conditioning', candidates: ['Rowing_Stationary', 'Bicycling_Stationary', 'Jogging_Treadmill', 'Mountain_Climbers', 'Star_Jump'] }
    },

    // What each limit rules out: whole slots (replaced by "instead") and
    // single exercises. Kept short on purpose: this is a nudge, not medical advice.
    limitRules: {
      knees: { slots: ['lunge', 'quad_iso'], instead: { lunge: 'glute', quad_iso: 'ham_curl' }, exercises: ['Barbell_Squat', 'Dumbbell_Squat', 'Smith_Machine_Squat', 'Mountain_Climbers', 'Jogging_Treadmill', 'Star_Jump'] },
      lower_back: { slots: [], instead: {}, exercises: ['Barbell_Deadlift', 'Romanian_Deadlift', 'Bent_Over_Barbell_Row', 'Smith_Machine_Bent_Over_Row', 'Bent_Over_Two-Dumbbell_Row', 'Bent_Over_Two-Dumbbell_Row_With_Palms_In', 'Barbell_Squat', 'Standing_Military_Press', 'Smith_Machine_Stiff-Legged_Deadlift', 'One-Arm_Kettlebell_Swings', 'Stiff-Legged_Dumbbell_Deadlift'] },
      shoulders: { slots: [], instead: {}, exercises: ['Standing_Military_Press', 'Barbell_Bench_Press_-_Medium_Grip', 'Bench_Dips', 'Smith_Machine_One-Arm_Upright_Row', 'Arnold_Dumbbell_Press', 'Pullups'] }
    },

    // Day types: a name with fun first and the split after it in brackets
    // (the split helps people follow along), then slots in priority order
    // (the first two are the main lifts).
    // [slot, variant]. Lower priority slots are dropped to fit the time.
    days: {
      full_a: { name: 'Bedrock (Full body)', focus: 'Squat, press, row', slots: [['squat', 0], ['h_push', 0], ['h_pull', 0], ['hinge', 0], ['lateral', 0], ['core', 0], ['biceps', 0]] },
      full_b: { name: 'Ironclad (Full body)', focus: 'Hinge, overhead press, pull', slots: [['hinge', 0], ['v_push', 0], ['v_pull', 0], ['lunge', 0], ['rear_delt', 0], ['core', 1], ['triceps', 0]] },
      full_c: { name: 'Wildcard (Full body)', focus: 'Legs, incline press, row', slots: [['squat', 1], ['incline_push', 0], ['h_pull', 1], ['glute', 0], ['chest_fly', 0], ['calves', 0], ['core', 2]] },
      upper_a: { name: 'Armor (Upper)', focus: 'Chest, back, arms', slots: [['h_push', 0], ['h_pull', 0], ['v_push', 0], ['v_pull', 0], ['triceps', 0], ['biceps', 0], ['lateral', 0]] },
      upper_b: { name: 'Wingspan (Upper)', focus: 'Shoulders, back, chest', slots: [['v_push', 1], ['v_pull', 0], ['incline_push', 0], ['h_pull', 1], ['rear_delt', 0], ['biceps', 2], ['triceps', 1]] },
      lower_a: { name: 'Pillars (Lower)', focus: 'Squat focus', slots: [['squat', 0], ['hinge', 0], ['lunge', 0], ['ham_curl', 0], ['calves', 0], ['core', 0]] },
      lower_b: { name: 'Engine Room (Lower)', focus: 'Hinge focus', slots: [['hinge', 0], ['squat', 1], ['glute', 0], ['quad_iso', 0], ['calves', 1], ['core', 1]] },
      push: { name: 'Battering Ram (Push)', focus: 'Chest, shoulders, triceps', slots: [['h_push', 0], ['v_push', 0], ['incline_push', 0], ['lateral', 0], ['triceps', 0], ['chest_fly', 0]] },
      pull: { name: 'Tug of War (Pull)', focus: 'Back, rear delts, biceps', slots: [['v_pull', 0], ['h_pull', 0], ['h_pull', 1], ['rear_delt', 0], ['biceps', 0], ['biceps', 2]] },
      legs: { name: 'Earthquake (Legs)', focus: 'Quads, hamstrings, glutes', slots: [['squat', 0], ['hinge', 0], ['lunge', 0], ['ham_curl', 0], ['calves', 0], ['core', 0]] }
    },

    // When a day ends up thin (little equipment, several limits), these slots
    // fill it up to minItems.
    fillers: ['core', 'glute', 'lunge', 'calves', 'triceps', 'biceps'],
    minItems: 4,

    // Split by days per week. Beginners get full body more often.
    splits: {
      1: { name: 'Full body', days: ['full_a'] },
      2: { name: 'Full body', days: ['full_a', 'full_b'] },
      3: { name: 'Full body', days: ['full_a', 'full_b', 'full_c'] },
      '3-advanced': { name: 'Push, pull, legs', days: ['push', 'pull', 'legs'] },
      4: { name: 'Upper and lower', days: ['upper_a', 'lower_a', 'upper_b', 'lower_b'] },
      5: { name: 'Upper, lower, push, pull, legs', days: ['upper_a', 'lower_a', 'push', 'pull', 'legs'] },
      6: { name: 'Push, pull, legs twice', days: ['push', 'pull', 'legs', 'push', 'pull', 'legs'] }
    },

    // Reps, sets and rest by goal, for main lifts and the rest.
    goalsRx: {
      strength: { main: { reps: [4, 6], sets: 4, rest: 180 }, accessory: { reps: [8, 12], sets: 3, rest: 90 } },
      muscle: { main: { reps: [6, 10], sets: 3, rest: 120 }, accessory: { reps: [10, 15], sets: 3, rest: 75 } },
      fat_loss: { main: { reps: [8, 12], sets: 3, rest: 90 }, accessory: { reps: [12, 15], sets: 2, rest: 45 }, finisher: 8 },
      general: { main: { reps: [8, 12], sets: 3, rest: 90 }, accessory: { reps: [10, 15], sets: 2, rest: 60 } },
      endurance: { main: { reps: [12, 15], sets: 3, rest: 60 }, accessory: { reps: [15, 20], sets: 2, rest: 45 }, finisher: 12 }
    },
    timedSeconds: { beginner: 30, intermediate: 40, advanced: 45 },

    // The weeks of a phase by experience: reps left in reserve (rir), extra
    // sets on the main lifts, and a lighter last week (deload).
    weeks: {
      beginner: [
        { label: 'Find your weights', rir: 3, extraSets: 0 },
        { label: 'Build', rir: 3, extraSets: 0 },
        { label: 'Build', rir: 2, extraSets: 0 },
        { label: 'Push', rir: 2, extraSets: 1 },
        { label: 'Recover', rir: 4, deload: true }
      ],
      intermediate: [
        { label: 'Find your weights', rir: 3, extraSets: 0 },
        { label: 'Build', rir: 2, extraSets: 0 },
        { label: 'Build', rir: 2, extraSets: 1 },
        { label: 'Push', rir: 1, extraSets: 1 },
        { label: 'Recover', rir: 4, deload: true }
      ],
      advanced: [
        { label: 'Settle in', rir: 2, extraSets: 0 },
        { label: 'Build', rir: 2, extraSets: 1 },
        { label: 'Push', rir: 1, extraSets: 1 },
        { label: 'Recover', rir: 4, deload: true }
      ]
    },
    deload: { setsFactor: 0.6, loadFactor: 0.9 },

    // Phase sequence by goal. Each adjusts the goal's base prescription.
    phases: {
      strength: [
        { name: 'Foundation', about: 'Moderate weights and more reps to learn the lifts and build a base.', repShift: 2, accessorySets: 0 },
        { name: 'Strength', about: 'Heavier weights and fewer reps on the main lifts.', repShift: 0, accessorySets: 0 },
        { name: 'Peak', about: 'The heaviest phase: low reps, long rests, fewer extras.', repShift: -1, accessorySets: -1 }
      ],
      muscle: [
        { name: 'Foundation', about: 'Learn the movements and find your working weights.', repShift: 0, accessorySets: 0 },
        { name: 'Volume', about: 'More sets for more growth.', repShift: 0, accessorySets: 1 },
        { name: 'Intensity', about: 'Heavier main lifts with slightly fewer reps.', repShift: -2, accessorySets: 0 }
      ],
      default: [
        { name: 'Foundation', about: 'Learn the movements and find your working weights.', repShift: 0, accessorySets: 0 },
        { name: 'Build', about: 'A little more work each week.', repShift: 0, accessorySets: 1 },
        { name: 'Build further', about: 'New accessory exercises and a touch more volume.', repShift: -1, accessorySets: 1 }
      ]
    },

    // Load steps in kilograms. Lower body compounds move faster.
    steps: { lower: 5, upper: 2.5, isolation: 1, dumbbell: 2 },
    maxWeeklyIncrease: 0.07,   // never more than 7% heavier than last time
    breakDays: 14,             // this long since the last time: ease back in
    breakFactor: 0.9,
    // Ratings after a set, as reps left in reserve.
    ratings: [
      { id: 'easy', label: 'Easy', rir: 4 },
      { id: 'good', label: 'Good', rir: 2 },
      { id: 'hard', label: 'Hard', rir: 1 },
      { id: 'max', label: 'Max', rir: 0 }
    ],
    // Very conservative first-week guesses, as a share of body weight, for a
    // weight to do about 10 reps with 3 left in the tank. Only for barbell lifts.
    startRatios: {
      Barbell_Squat: 0.45, 'Barbell_Bench_Press_-_Medium_Grip': 0.35, Romanian_Deadlift: 0.4, Barbell_Deadlift: 0.5,
      Bent_Over_Barbell_Row: 0.3, Standing_Military_Press: 0.2, Barbell_Hip_Thrust: 0.4,
      'Barbell_Incline_Bench_Press_-_Medium_Grip': 0.3
    },
    experienceFactor: { beginner: 0.8, intermediate: 1.1, advanced: 1.4 },
    emptyBarKg: 20,

    // How the next phase adapts to the last one.
    review: {
      lowAdherence: 0.6,     // finished less than this share of workouts: shorter days
      goodAdherence: 0.8,
      tooHardShare: 0.25,    // more than this share of sets rated Max: back off
      goodGain: 0.02         // main lifts up 2% or more: progress as planned
    }
  };
})();
