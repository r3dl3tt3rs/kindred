/* Profile: how other members see you. Name, handle, short bio, photo, and who
 * can see your profile. Your email and body stats are never part of it.
 *   #profile               edit
 *   #profile?welcome=1&next=setup   after joining, then on to the setup questions */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var C = KD.cloud;
  var pending = null;   // unsaved edits, kept if the screen redraws (e.g. after a photo upload)

  function seg(options, value, onpick) {
    var box = h('div.seg', { role: 'group' });
    function draw() {
      box.textContent = '';
      options.forEach(function (o) {
        box.appendChild(h('button' + (o[0] === value ? '.on' : ''), { type: 'button', dataset: { value: o[0] },
          onclick: function () { value = o[0]; draw(); onpick(o[0]); } }, o[1]));
      });
    }
    draw();
    return box;
  }

  KD.views.profile = {
    render: function (main, route) {
      var q = route.query || {};
      main.appendChild(h('header.page', q.welcome ? null : h('a.back', { href: '#me' }, 'Profile'),
        h('h1', q.welcome ? 'Set up your profile' : 'Profile')));
      if (!C.isMember()) {
        main.appendChild(h('p.sub', 'Sign in and join Kindred to set up a profile.'));
        main.appendChild(h('a.btn.primary.wide', { href: '#account' }, 'Go to Account'));
        return;
      }
      var p = C.state.profile;
      var draft = pending && pending.id === p.id ? pending
        : { id: p.id, display_name: p.display_name || '', handle: p.handle || '', bio: p.bio || '', visibility: p.visibility || 'members' };
      pending = draft;
      var err = h('p.error', { role: 'alert', hidden: true });
      function showErr(e) { err.hidden = false; err.textContent = (e && e.message) || String(e); }

      if (q.welcome) main.appendChild(h('p.sub', 'This is what friends will see. You can change it any time from the Profile tab.'));

      // Photo.
      var photoBox = h('div.photo', KD.avatar(p, 'big'));
      var file = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: function () {
        var f = file.files && file.files[0];
        if (!f) return;
        pick.disabled = true; pick.textContent = 'Uploading...';
        KD.shrinkPhoto(f).then(C.uploadAvatar).then(function () {
          KD.toast('Photo saved'); KD.nav.refresh();
        }, function (e) { pick.disabled = false; pick.textContent = 'Choose a photo'; showErr(e); });
      } });
      var pick = h('button.btn#pick-photo', { type: 'button', onclick: function () { file.click(); } }, p.avatar_path ? 'Change photo' : 'Choose a photo');
      main.appendChild(h('section.photorow', photoBox, h('div.grow', pick,
        p.avatar_path ? h('button.link.danger', { type: 'button', onclick: function () { C.removeAvatar().then(KD.nav.refresh, showErr); } }, 'Remove photo') : null,
        file)));

      var name = h('input.text', { type: 'text', name: 'display-name', maxLength: 60, value: draft.display_name, autocomplete: 'nickname',
        oninput: function () { draft.display_name = name.value; drawPreview(); } });
      var handle = h('input.text', { type: 'text', name: 'handle', maxLength: 30, value: draft.handle, autocapitalize: 'off', spellcheck: false,
        placeholder: 'e.g. sam_lifts', oninput: function () {
          handle.value = handle.value.toLowerCase().replace(/[^a-z0-9_]/g, '');
          draft.handle = handle.value; drawPreview();
        } });
      var bio = h('textarea', { name: 'bio', rows: 3, maxLength: 300, placeholder: 'A line about you and your training',
        oninput: function () { draft.bio = bio.value; drawPreview(); } }, draft.bio);

      var visNote = h('p.hint');
      function drawVis() {
        visNote.textContent = draft.visibility === 'members'
          ? 'Everyone in Kindred can see your name, handle, photo and bio.'
          : 'Only you can see your profile. Other members will not find you.';
      }
      drawVis();

      main.appendChild(h('section.form',
        h('label', 'Name', name),
        h('label', 'Handle', h('div.prefixed', h('span', '@'), handle)),
        h('label', 'About you', bio),
        h('div.label', 'Who can see your profile'),
        seg([['members', 'Kindred members'], ['private', 'Only me']], draft.visibility, function (v) { draft.visibility = v; drawVis(); }),
        visNote));

      // What others see.
      var preview = h('div.card.preview#profile-preview');
      function drawPreview() {
        preview.textContent = '';
        preview.appendChild(h('div.row', KD.avatar(p),
          h('div.grow', h('div.title', draft.display_name.trim() || 'Your name'),
            draft.handle ? h('div.sub', '@' + draft.handle) : null,
            draft.bio.trim() ? h('div.small', draft.bio.trim()) : null)));
      }
      drawPreview();
      main.appendChild(h('section', h('h3', 'What others see'), preview,
        h('p.hint', 'Never shown to anyone: your email, age, height, weight and other setup answers.')));

      var save = h('button.btn.primary.big.wide#save-profile', {
        onclick: function () {
          err.hidden = true;
          var fields = { display_name: draft.display_name.trim(), handle: draft.handle || null, bio: draft.bio.trim() || null, visibility: draft.visibility };
          if (!fields.display_name) return showErr('Enter your name.');
          if (fields.handle && !/^[a-z0-9_]{2,30}$/.test(fields.handle)) return showErr('A handle is 2 to 30 letters, numbers or underscores.');
          save.disabled = true;
          C.updateProfile(fields).then(function () {
            KD.usage && KD.usage.track('profile_edit', { handle: !!fields.handle, bio: !!fields.bio, visibility: fields.visibility });
            pending = null;
            KD.toast('Profile saved');
            if (q.next === 'setup') KD.nav.go('setup', null, { welcome: 1 }, true);
            else if (q.welcome) KD.nav.go('today', null, null, true);
            else { save.disabled = false; }
          }, function (e) { save.disabled = false; showErr(e); });
        }
      }, q.welcome ? 'Save and continue' : 'Save profile');
      main.appendChild(h('section', err, save));
    }
  };
})();
