/* The Privacy Policy and Terms, shown at #privacy (js/views/privacy.js) and
 * agreed to when joining (js/features/consent.js).
 *
 * Words only, no logic. Keep it true to what the app does: when a feature
 * starts keeping something new, or shares something in a new way, say so
 * here, raise version and set updated. Raising version asks every member to
 * agree again on their next open (the consents table, supabase/020_consent.sql).
 * Fixing a typo does not need a new version.
 *
 * Plain English, no em dashes. Each section: { id, title, body: [paragraph
 * or { list: [...] }] }. */
(function () {
  var KD = window.KD;

  KD.policy = {
    version: 1,
    updated: '2026-12-05',
    title: 'Privacy and terms',

    // Shown at the top and on the agree screen.
    short: [
      'Kindred keeps your workouts, goals and profile so it can plan your training, track your progress and back you up across phones.',
      'Your email only signs you in. Nobody else in Kindred can see it.',
      'Your body stats and setup answers are private. Friends see only what you post and what you switch on.',
      'No ads. Your data is never sold, and it is not sent to AI services.',
      'You can download everything or delete your account any time, in Account.',
      'Kindred gives general fitness guidance, not medical advice. You train at your own risk.'
    ],

    sections: [
      { id: 'who', title: 'Who runs Kindred', body: [
        'Kindred is a small, invite-only workout app, run by its admin for people they know. It is free and has no ads.',
        'Questions about this page or your data? Message the admin in Chat, or ask the person who invited you to pass it on.'
      ] },

      { id: 'keeps', title: 'What Kindred keeps', body: [
        { list: [
          'Your sign-in email. Used only to send your sign-in code.',
          'Your profile: name, handle, photo and bio, if you add them.',
          'Your setup answers: sex, birth year, height, body weight, training goal, experience, schedule, equipment and any limits you list.',
          'Your training: workouts, sets, weights, reps, how each set felt, notes, your program and schedule.',
          'Your goals and body weight log.',
          'What you share: posts, comments, cheers and chat messages.',
          'Your settings, including what you share and which notifications you get.',
          'How the app is used: which screens and features you open, and when. Never what you write, and never your weights or body stats.'
        ] }
      ] },

      { id: 'why', title: 'Why', body: [
        { list: [
          'To run the app: build your program, set targets from what you logged, show your progress and goals, and keep your data safe when you change phones.',
          'To share with your tribe the things you choose to share.',
          'To make Kindred better: the admin looks at how the app is used, in totals and per member, to see what works and what does not.'
        ] },
        'Kindred does not sell your data, show ads or track you on other apps or sites. Workout plans and targets come from fixed rules inside the app; your data is not sent to AI services.'
      ] },

      { id: 'see', title: 'Who can see what', body: [
        { list: [
          'Other members see your name, handle, photo and bio, your posts, comments and cheers, your shared goals, and the parts of your stats card you leave on. Body weight goals show the change, never your weight. Height, weight and age stay hidden unless you switch them on in Profile. Set your profile to Only me to hide your profile from other members.',
          'Finished workouts post to the Friends timeline automatically. You can change that in Settings, switch it off for one workout when you finish, and make any post private or remove it later.',
          'Only you see your email, setup answers, program, notes, how sets felt, private goals, body weight log and settings.',
          'Chat messages are between you and the person you are messaging. They are protected on the way to the server but are not end-to-end encrypted, so they are stored where someone with full access to the database could read them. The app gives nobody, including the admin, a way to read your chats.',
          'The admin sees who is a member, when they joined and were last active, how often and how long they use the app, how many workouts they logged and who invited them, plus the usage described above.'
        ] }
      ] },

      { id: 'where', title: 'Where it is kept', body: [
        { list: [
          'Supabase hosts the database, sign-in and profile photos. Database rules decide who can read each row, so the limits above are enforced on the server, not just in the app.',
          'Brevo sends the sign-in code emails (and the admin\u2019s usage reports), so it sees the address each one goes to.',
          'GitHub hosts the app itself. Like any website, it sees basic request details such as your IP address when the app loads.',
          'The database is backed up every night to a private store, and each backup is kept for 30 days. Profile photos are not in the backups.',
          'Your phone keeps a copy of your own data so the app works offline. Signing out backs it up, then clears it from the phone.'
        ] },
        'Everything travels over encrypted connections (HTTPS).'
      ] },

      { id: 'keep', title: 'How long', body: [
        'Your data stays while you have an account. When you delete your account, your profile, photo, setup answers, workouts, goals, posts, comments, cheers, chats, settings and usage records are removed from Kindred straight away. Copies in the nightly backups are gone within 30 days.'
      ] },

      { id: 'rights', title: 'Your choices', body: [
        { list: [
          'See and download everything: Account > Download my data.',
          'Fix anything: edit your profile, setup answers, workouts and goals in the app.',
          'Decide what friends see: the switches on Profile and in Settings, and the private option on goals and posts.',
          'Switch off any kind of notification in Settings.',
          'Delete your account and everything in it: Account > Delete my account.'
        ] },
        'If you live somewhere privacy laws give you more rights (like the GDPR in Europe or the UK), you have them here too. Ask the admin and they will help.'
      ] },

      { id: 'age', title: 'Who can join', body: [
        'Kindred is for adults, 18 and over, by invite only. Keep your invite code to the person it was meant for.'
      ] },

      { id: 'health', title: 'Not medical advice', body: [
        'Programs, targets, stats and tips in Kindred are general fitness information worked out by rules. They are not medical advice, and they do not know your health the way a doctor or coach would.',
        'Check with a doctor before starting a new program, especially if you have an injury or a health condition. Use good form, use a spotter on heavy lifts, and stop if something hurts or you feel unwell.',
        'You train at your own risk. As far as the law allows, Kindred and its admin are not responsible for injuries or other harm from training.'
      ] },

      { id: 'conduct', title: 'Be good to your tribe', body: [
        'Be respectful. No harassment, hate, threats or explicit content, and nothing illegal. Only post photos you have the right to share, and keep other members’ posts and messages within Kindred.',
        'The admin can remove content or close an account that breaks these rules.'
      ] },

      { id: 'terms', title: 'The app', body: [
        'Kindred is provided as is. It is a small project: it may change, have bugs or stop, and it can lose data despite the backups. Download your data now and then if it matters to you.'
      ] },

      { id: 'changes', title: 'Changes to this page', body: [
        'The version and date are at the top. If this page changes in a way that matters, Kindred asks you to agree again before you carry on.'
      ] }
    ]
  };
})();
