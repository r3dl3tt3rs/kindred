/* Profile tab: you, what friends will see, and your private setup.
 *   #me
 * The editor for name, handle, bio and photo is #profile. What friends see is
 * your stats card (KD.insights.card) with each part switchable here (prefs
 * 'share'). Height, weight and age come from the setup answers and are off
 * until switched on. The server applies the switches (member_cards,
 * supabase/009_timeline.sql). Settings open from the gear. Goals (#goals) sit here too: they are yours,
 * and shared with members unless you make one private. */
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

  /* The card a friend would see (drawn by KD.friendCard, js/ui/post.js). */
  function friendCard(prof, st, sh, athlete) {
    var priv = prof && prof.visibility === 'private';
    return KD.friendCard(prof, KD.insights.card(st, sh, athlete), {
      badge: priv ? 'Only you' : prof ? 'Members' : 'Preview', best: !priv,
      none: st ? 'No stats shown.' : 'Your stats appear here after your first workout.' });
  }

  function gear() {
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', 'M12 8.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7zm8.4 2.3l1.6 1.2-2 3.4-1.9-.7a7.6 7.6 0 0 1-1.7 1l-.3 2H12h-4.1l-.3-2a7.6 7.6 0 0 1-1.7-1l-1.9.7-2-3.4 1.6-1.2a7.7 7.7 0 0 1 0-2l-1.6-1.2 2-3.4 1.9.7a7.6 7.6 0 0 1 1.7-1l.3-2h8.2l.3 2a7.6 7.6 0 0 1 1.7 1l1.9-.7 2 3.4-1.6 1.2a7.7 7.7 0 0 1 0 2z');
    svg.appendChild(p);
    return svg;
  }

  function shareList(items, sh, redraw) {
    return h('div.switches', items.map(function (it) {
      var on = it.body ? sh[it.id] === true : sh[it.id] !== false;
      return switchRow(it, on, function (v) {
        sh[it.id] = v;
        KD.prefs.set('share', Object.assign({}, sh)).then(redraw);
      });
    }));
  }

  /* The latest weigh-in (else the setup answer) and a Log body weight button. */
  function bodyWeight(latest, athlete) {
    var u = KD.prefs.get('units');
    var kg = latest ? latest.weight_kg : athlete && athlete.weight_kg;
    var when = latest ? 'Logged ' + KD.usageRules.ago(latest.measured_at).toLowerCase()
      : kg ? 'From your setup answers' : 'Log it after you weigh in';
    return h('section.card#me-weight',
      h('div.row',
        h('div.grow',
          h('div.label', 'Body weight'),
          h('div.bw-now#me-weight-now', kg ? KD.units.format(kg, u) : 'None yet'),
          h('div.sub', when + '. Only you see this.')),
        h('button.btn.primary#log-body-weight', { type: 'button', onclick: function () {
          KD.goalsUI.weighSheet(kg, function () { KD.toast('Body weight saved'); KD.nav.refresh(); });
        } }, 'Log body weight')));
  }

  KD.views.me = {
    render: function (main) {
      return Promise.all([KD.library.load(), KD.workout.history(), KD.db.all('session_sets'), KD.athlete.get(),
        KD.goals.refresh().then(KD.goals.list), KD.goals.context(), KD.goals.weighIns()]).then(function (r) {
        var sessions = r[1], sets = r[2], athlete = r[3], goals = r[4], gctx = r[5], ins = r[6];
        var member = C.isMember && C.isMember();
        var prof = member ? C.state.profile : null;
        var st = sessions.length ? KD.insights.trackedOnly(KD.insights.compute(sessions, sets, KD.library.get, Date.now()), KD.library.tracked) : null;
        var sh = share();

        // Who you are.
        main.appendChild(h('header.page.mehead',
          h('a.gear#settings-link', { href: '#settings', 'aria-label': 'Settings' }, gear()),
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

        // Body weight: one tap to log a weigh-in. Private, never shared as a number.
        main.appendChild(bodyWeight(ins[0], athlete));

        // Goals: in between, yours and (unless private) shared.
        var openGoals = goals.filter(function (g) { return g.status === 'active'; });
        var showGoals = (openGoals.length ? openGoals : goals.filter(function (g) { return g.status === 'achieved'; })).slice(0, 3);
        main.appendChild(h('section#me-goals',
          h('div.row', h('h3', 'Goals'), goals.length ? h('a.link#all-goals', { href: '#goals' }, 'See all ' + goals.length) : null),
          showGoals.length ? showGoals.map(function (g) { return KD.goalsUI.card(g, gctx); })
            : h('p.sub', 'Set a goal of your own: a lift, a habit or a body weight. Shared goals let friends cheer you on.'),
          h('a.btn.wide#me-new-goal', { href: '#goal/new' }, 'Set a goal')));

        // What friends will see, and the switches.
        var a = athlete || {};
        var cardBox = h('div', friendCard(prof, st, sh, a));
        function redraw() {
          cardBox.textContent = '';
          cardBox.appendChild(friendCard(prof, st, sh, a));
        }
        main.appendChild(h('section#share',
          h('h3', 'What friends see'),
          h('p.sub', 'Members see this card when they tap your name on the Friends timeline. Switch off anything you want to keep to yourself.'),
          cardBox,
          shareList(KD.config.shareItems.filter(function (it) { return !it.body && !it.settings; }), sh, redraw),
          h('h4.sw-head', 'Body stats'),
          h('p.small', 'Off unless you turn them on. Change the numbers in your setup answers.'),
          shareList(KD.config.shareItems.filter(function (it) { return it.body; }).map(function (it) {
            var have = it.id === 'height' ? a.height_cm : it.id === 'weight' ? a.weight_kg : a.birth_year;
            return have ? it : Object.assign({}, it, { sub: 'Not in your setup answers yet' });
          }), sh, redraw),
          member ? h('a.link#visibility-link', { href: '#profile' }, prof.visibility === 'private' ? 'Your profile is hidden from other members. Change' : 'Every Kindred member can find your profile. Change') : null));

        // Private to you.
        main.appendChild(h('section#private',
          h('h3', 'Only you see this'),
          h('a.card.tap#answers-link', { href: '#answers' }, h('div.row', h('div.grow', h('div.title', 'Setup answers'),
            h('div.sub', KD.athlete.complete(a) ? 'Goal, schedule, equipment and body stats. Tap to see or change them.' : 'Not finished yet. Tap to answer the rest.')),
            h('span.chev', '›'))),
          h('p.hint', 'Never shown to anyone: your email, goal, schedule, equipment and limits. Height, weight and age only if you switch them on above.')));

        if (C.isAdmin && C.isAdmin()) {
          main.appendChild(h('a.card.tap#insights-link', { href: '#insights' }, h('div.row', h('div.grow', h('div.title', 'Insights'),
            h('div.sub', 'Who is active, what gets used and when. Only you see this.')), h('span.chev', '›'))));
        }
        if (C.configured && C.configured()) {
          main.appendChild(h('a.card.tap#me-account', { href: '#account' }, h('div.row', h('div.grow', h('div.title', 'Account'),
            h('div.sub', member ? 'Sign-in, backup and invites' : 'Sign in to back up your workouts')), h('span.chev', '›'))));
        }
      });
    }
  };
})();
