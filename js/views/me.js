/* Profile tab: you, what friends will see, and your private setup.
 *   #me
 * The editor for name, handle, bio and photo is #profile. What friends see is
 * your stats card (KD.insights.card) with each part switchable here (prefs
 * 'share'). Nothing is shared until the timeline exists; the switches are
 * ready for it. */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;

  function share() { return Object.assign({}, KD.config.defaults.share, KD.prefs.get('share') || {}); }

  function switchRow(item, on, onchange) {
    return h('label.switchrow', { dataset: { share: item.id } },
      h('span.sw-text', h('span.sw-title', item.label), h('span.sw-sub', item.sub)),
      h('input.switch', { type: 'checkbox', checked: on, name: 'share-' + item.id, onchange: function (e) { onchange(e.target.checked); } }));
  }

  /* The card a friend would see. */
  function friendCard(prof, st, sh) {
    var c = st ? KD.insights.card(st, sh) : null;
    var u = KD.prefs.get('units');
    var nums = [];
    if (c && c.workouts != null) nums.push(h('div', h('div.v', String(c.workouts)), h('div.k', 'workouts')));
    if (c && c.streak != null) nums.push(h('div', h('div.v', String(c.streak)), h('div.k', 'week streak')));
    if (c && c.perWeek != null) nums.push(h('div', h('div.v', String(c.perWeek)), h('div.k', 'a week')));
    var priv = prof && prof.visibility === 'private';
    return h('div.card.statcard.friendcard#friend-card',
      h('div.row', KD.avatar(prof),
        h('div.grow', h('div.sc-name', (prof && prof.display_name) || 'You'), prof && prof.handle ? h('div.sub', '@' + prof.handle) : null),
        h('span.badge' + (priv ? '' : '.best'), priv ? 'Only you' : prof ? 'Members' : 'Preview')),
      prof && prof.bio ? h('p.small.bio', prof.bio) : null,
      nums.length ? h('div.sc-big', nums) : h('p.small.muted', st ? 'No stats shown.' : 'Your stats appear here after your first workout.'),
      c && c.top.length ? h('div.sc-lifts', c.top.map(function (t) {
        return h('div.sc-lift', h('span', t.name), h('strong', KD.units.format(t.weight, u) + ' x ' + t.reps));
      })) : null);
  }

  KD.views.me = {
    render: function (main) {
      return Promise.all([KD.library.load(), KD.workout.history(), KD.db.all('session_sets'), KD.athlete.get()]).then(function (r) {
        var sessions = r[1], sets = r[2], athlete = r[3];
        var member = C.isMember && C.isMember();
        var prof = member ? C.state.profile : null;
        var st = sessions.length ? KD.insights.compute(sessions, sets, KD.library.get, Date.now()) : null;
        var sh = share();

        // Who you are.
        main.appendChild(h('header.page.mehead',
          h('div.me-top', KD.avatar(prof, 'big'),
            h('div.grow', h('h1#me-name', (prof && prof.display_name) || 'Your profile'),
              prof && prof.handle ? h('div.sub', '@' + prof.handle) : h('div.sub', member ? 'Add a handle so friends can find you' : 'Sign in to set up a profile friends can see'))),
          prof && prof.bio ? h('p.bio', prof.bio) : null,
          member ? h('a.btn.wide#edit-profile', { href: '#profile' }, 'Edit profile and photo')
            : h('a.btn.primary.wide#me-signin', { href: '#account' }, 'Sign in or join')));

        if (st) {
          main.appendChild(h('section.summary.three#me-stats',
            h('div.stat', h('div.v', String(st.totals.workouts)), h('div.k', 'Workouts')),
            h('div.stat', h('div.v', String(st.streak.current)), h('div.k', 'Week streak')),
            h('div.stat', h('div.v', String(st.records.length)), h('div.k', 'Lifts with a record'))));
        }

        // What friends will see, and the switches.
        var cardBox = h('div', friendCard(prof, st, sh));
        main.appendChild(h('section#share',
          h('h3', 'What friends will see'),
          h('p.sub', 'Friends are not on Kindred yet, so nothing is shared. When they join, this card is what they see. Switch off anything you want to keep to yourself.'),
          cardBox,
          h('div.switches', KD.config.shareItems.map(function (it) {
            return switchRow(it, sh[it.id] !== false, function (on) {
              sh[it.id] = on;
              KD.prefs.set('share', Object.assign({}, sh)).then(function () {
                cardBox.textContent = '';
                cardBox.appendChild(friendCard(prof, st, sh));
              });
            });
          })),
          member ? h('a.link#visibility-link', { href: '#profile' }, prof.visibility === 'private' ? 'Your profile is hidden from other members. Change' : 'Every Kindred member can find your profile. Change') : null));

        // Private to you.
        var a = athlete || {};
        main.appendChild(h('section#private',
          h('h3', 'Only you see this'),
          h('a.card.tap#answers-link', { href: '#answers' }, h('div.row', h('div.grow', h('div.title', 'Setup answers'),
            h('div.sub', KD.athlete.complete(a) ? 'Goal, schedule, equipment and body stats. Tap to see or change them.' : 'Not finished yet. Tap to answer the rest.')),
            h('span.chev', '›'))),
          h('p.hint', 'Never shown to anyone: your email, age, height, weight and other setup answers.')));

        if (C.configured && C.configured()) {
          main.appendChild(h('a.card.tap#me-account', { href: '#account' }, h('div.row', h('div.grow', h('div.title', 'Account'),
            h('div.sub', member ? 'Sign-in, backup and invites' : 'Sign in to back up your workouts')), h('span.chev', '›'))));
        }
      });
    }
  };
})();
