/* Settings: units, rest default, posting workouts, sound, backup, version.
 * Opens from the gear on Profile (#settings sits under the Profile tab). */
(function () {
  var KD = window.KD;
  var h = KD.h;

  function seg(name, options, value, onpick) {
    return h('div.seg', { role: 'group' }, options.map(function (o) {
      return h('button' + (o[0] === value ? '.on' : ''), { type: 'button', dataset: { value: o[0] }, onclick: function () { onpick(o[0]); } }, o[1]);
    }));
  }

  function toggle(label, key) {
    return h('label.toggle', h('span', label),
      h('input.switch', { type: 'checkbox', checked: !!KD.prefs.get(key), onchange: function (e) { KD.prefs.set(key, e.target.checked); } }));
  }

  KD.views.settings = {
    render: function (main) {
      return KD.sync.pending().then(function (pending) {
        var p = KD.prefs.values;
        main.appendChild(h('header.page', h('a.back', { href: '#me' }, 'Profile'), h('h1', 'Settings')));

        if (KD.cloud.configured()) {
          var c = KD.cloud.state;
          var who = c.profile ? c.profile.display_name + (c.profile.handle ? ' (@' + c.profile.handle + ')' : '') : c.user ? 'Signed in, invite needed' : 'Not signed in';
          var what = c.profile ? (KD.sync.state.error ? KD.sync.state.error : 'Workouts back up to your account')
            : 'Sign in to back up your workouts';
          main.appendChild(h('a.card.tap#account-link', { href: '#account' },
            h('div.row', h('div.grow', h('div.label', 'Account'), h('div.title', who), h('div.sub', what)), h('span.chev', '\u203a'))));
        }

        main.appendChild(h('section',
          h('h3', 'Training'),
          h('a.card.tap#program-link', { href: '#program' }, h('div.row', h('div.grow', h('div.title', 'Your program'),
            h('div.sub', 'Phases, this week, and the phase review')), h('span.chev', '\u203a'))),
          h('a.card.tap#setup-link', { href: '#answers' }, h('div.row', h('div.grow', h('div.title', 'Setup answers'),
            h('div.sub', 'Age, body stats, goal, schedule and equipment. Private to you.')), h('span.chev', '\u203a'))),
          h('a.card.tap#library-link', { href: '#library' }, h('div.row', h('div.grow', h('div.title', 'Exercise library'),
            h('div.sub', KD.library.list ? KD.library.list.length + ' exercises with steps and photos' : 'Exercises with steps and photos')), h('span.chev', '\u203a')))));

        main.appendChild(h('section.form',
          h('div.label', 'Units'),
          seg('units', [['kg', 'Kilograms'], ['lb', 'Pounds']], p.units, function (v) {
            KD.prefs.set('units', v).then(KD.nav.refresh);
            KD.cloud.updateProfile({ units: v }).catch(function () {});
          }),
          h('div.label', 'Default rest between sets'),
          seg('rest', [[60, '60 s'], [90, '90 s'], [120, '2 min'], [180, '3 min']], p.restSeconds, function (v) { KD.prefs.set('restSeconds', v).then(KD.nav.refresh); }),
          h('div.label', 'Post finished workouts'),
          seg('post-workouts', [['auto', 'Automatically'], ['choose', 'Only if I choose']], KD.social.shareByDefault() ? 'auto' : 'choose', function (v) {
            var sh = Object.assign({}, KD.config.defaults.share, KD.prefs.get('share') || {}, { activity: v === 'auto' });
            KD.prefs.set('share', sh).then(KD.nav.refresh);
          }),
          h('p.hint#post-workouts-hint', KD.social.shareByDefault()
            ? 'Each finished workout goes on the Friends timeline. Switch one off on the finish screen, or make it private later.'
            : 'Finished workouts stay private unless you switch on Share with friends when you finish.'),
          toggle('Sound when rest ends', 'sound'),
          toggle('Vibrate when rest ends', 'vibrate')));

        // Notifications: each kind can be switched off (prefs 'notify').
        // The server checks the same switches before it makes one.
        var nt = Object.assign({}, KD.config.defaults.notify, KD.prefs.get('notify') || {});
        main.appendChild(h('section#notify-settings',
          h('h3', 'Notifications'),
          h('div.switches', KD.config.notifyKinds.map(function (k) {
            return h('label.switchrow', { dataset: { notify: k.id } },
              h('span.sw-text', h('span.sw-title', k.label), h('span.sw-sub', k.sub)),
              h('input.switch', { type: 'checkbox', checked: nt[k.id] !== false, name: 'notify-' + k.id, onchange: function (e) {
                nt[k.id] = e.target.checked;
                KD.prefs.set('notify', Object.assign({}, nt));
                KD.usage.track('setting_change', { setting: 'notify.' + k.id });
              } }));
          }))));

        var armed = false;
        var erase = h('button.btn.danger.wide', {
          onclick: function () {
            if (!armed) { armed = true; erase.textContent = 'Tap again to erase everything on this device'; return; }
            KD.db.erase().then(function () { location.hash = '#today'; location.reload(); });
          }
        }, 'Erase all data on this device');

        main.appendChild(h('section',
          h('h3', 'Your data'),
          h('p.sub', (KD.sync.enabled() ? 'Workouts and settings are saved on this phone first, then backed up to your account. '
            : 'Workouts and settings are saved on this phone. Sign in to back them up. ') + pending + ' change' + (pending === 1 ? '' : 's') + ' waiting to sync.'),
          h('button.btn.wide#export', {
            onclick: function () {
              KD.db.dump().then(function (d) {
                var blob = new Blob([JSON.stringify(d, null, 1)], { type: 'application/json' });
                var a = h('a', { href: URL.createObjectURL(blob), download: 'kindred-backup-' + KD.util.nowIso().slice(0, 10) + '.json' });
                document.body.appendChild(a); a.click(); a.remove();
              });
            }
          }, 'Download a backup'),
          erase));

        main.appendChild(h('section',
          h('h3', 'About'),
          KD.brand.lockup({ small: true }),
          h('a.card.tap#intro-link', { href: '#welcome' }, h('div.row', h('div.grow', h('div.title', 'Welcome to Kindred'),
            h('div.sub', 'Watch the intro again')), h('span.chev', '\u203a'))),
          h('a.card.tap#privacy-link', { href: '#privacy' }, h('div.row', h('div.grow', h('div.title', 'Privacy and terms'),
            h('div.sub', 'What Kindred keeps, who sees it, and your choices')), h('span.chev', '\u203a'))),
          h('p.sub#usage-note', 'Kindred records how the app is used, to make it better: which screens and features you use, and when. Never what you write. Only the admin sees it.'),
          h('p.sub', 'Kindred version ' + KD.VERSION),
          h('p.attribution', KD.library.meta ? KD.library.meta.attribution : 'Exercise data from Free Exercise DB, public domain.'),
          h('button.btn.wide', { onclick: function () { KD.update.check(true); } }, 'Check for updates')));
      });
    }
  };
})();
