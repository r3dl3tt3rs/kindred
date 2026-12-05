/* One timeline post, as a card. Shared by the Friends tab (#friends), a post
 * (#post/<id>) and a person (#person/<id>).
 *   KD.postCard(row, { onRemoved, full })
 * row is a feed() row (supabase/009_timeline.sql): a workout, a goal hit or
 * a note (your own words). Double-tap the card, or
 * tap the heart, to cheer. Your own posts get a menu: private or shared,
 * open the workout, remove from the timeline. Weights are stored in kg and
 * shown in your units.
 */
(function () {
  var KD = window.KD;
  var h = KD.h;
  var NS = 'http://www.w3.org/2000/svg';

  function icon(d, cls) {
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    var p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
    return svg;
  }
  var HEART = 'M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.7 4.5c2.1 0 3.6 1.2 4.3 2.4h2c.7-1.2 2.2-2.4 4.3-2.4 3.7 0 5.8 3.9 4.3 7.3C19.5 16.4 12 21 12 21z';
  var BUBBLE = 'M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z';
  var TARGET = 'M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm0 4a6 6 0 1 1-6 6 6 6 0 0 1 6-6zm0 3a3 3 0 1 0 3 3 3 3 0 0 0-3-3z';
  KD.icons = { heart: function (c) { return icon(HEART, c); }, bubble: function (c) { return icon(BUBBLE, c); } };

  function mine(row) { var u = KD.cloud.state.user; return !!u && row.user_id === u.id; }
  function author(row) { return { display_name: row.author_name || 'A member', avatar_path: row.author_avatar }; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many || one + 's'); }

  function setLine(e, u) {
    if (e.duration_s && !e.reps) return plural(e.sets, 'set') + ', best ' + KD.timer.span(e.duration_s);
    var best = e.weight ? KD.units.format(e.weight, u) + ' x ' + (e.reps || 0) : (e.reps ? e.reps + ' reps' : '');
    return plural(e.sets, 'set') + (best ? ', top ' + best : '');
  }

  /* The one line a feed card shows under the numbers: a new best first,
   * else the heaviest lift. Timed-only workouts have none. */
  function highlight(ex, u) {
    var bests = ex.filter(function (e) { return e.best; });
    if (bests.length) {
      var b = bests[0];
      return { best: true, label: bests.length > 1 ? plural(bests.length, 'new best') : 'New best',
        text: b.name + ' ' + KD.units.format(b.weight, u) + (b.reps ? ' x ' + b.reps : '') };
    }
    var top = ex.filter(function (e) { return e.weight; }).sort(function (a, b) { return b.weight - a.weight; })[0];
    return top ? { label: 'Top lift', text: top.name + ' ' + KD.units.format(top.weight, u) + (top.reps ? ' x ' + top.reps : '') } : null;
  }

  /* The feed shows the short version: name, numbers, one highlight and a
   * link to the whole workout (#post/<id>), which lists every exercise. */
  function workoutBody(row, u, full) {
    var b = row.body || {};
    var bits = [];
    if (b.seconds) bits.push(KD.util.duration(b.seconds));
    if (b.sets) bits.push(plural(b.sets, 'set'));
    if (b.volume_kg) bits.push(KD.units.formatVolume(b.volume_kg, u));
    var ex = b.exercises || [];
    var total = ex.length + (b.more || 0);
    var top = [
      h('div.post-title', b.name || 'Workout'),
      bits.length ? h('div.post-stats', bits.join(' · ')) : null,
      row.caption ? h('p.post-caption', row.caption) : null
    ];
    if (!full) {
      var hi = highlight(ex, u);
      return top.concat([
        hi ? h('div.post-hi', h('span.badge' + (hi.best ? '.best' : ''), hi.label), h('span.ph-text', hi.text)) : null,
        total ? h('a.post-more-link', { href: KD.nav.href('post', row.id) },
          h('span.grow', total === 1 ? 'See the exercise' : 'See all ' + total + ' exercises'), h('span.chev', { 'aria-hidden': 'true' }, '›')) : null
      ]);
    }
    return top.concat([
      ex.length ? h('ul.post-ex', ex.map(function (e) {
        return h('li', h('span.pe-name', e.name), e.best ? h('span.badge.best', 'New best') : null, h('span.pe-sets', setLine(e, u)));
      })) : null,
      b.more ? h('div.small.muted', '+ ' + plural(b.more, 'more exercise')) : null
    ]);
  }

  /* Goal posts, all made by the database (supabase/017_goal_posts.sql):
   * set, hit, missed, changed or reset. Honest about a miss, never a lecture. */
  function day(key) { return key ? KD.util.date(KD.schedule.parse(key).toISOString()) : ''; }
  function goalBody(row) {
    var b = row.body || {};
    var label = 'Hit a goal', lines = [];
    if (row.kind === 'goal_set') {
      label = 'Set a goal';
      lines.push(b.due_on ? 'By ' + day(b.due_on) : 'No end date');
    } else if (row.kind === 'goal_missed') {
      label = 'Missed a goal';
      if (b.line) lines.push(b.line);
      lines.push('Date passed ' + day(b.due_on) + (b.pct ? ', ' + Math.round(b.pct * 100) + '% of the way there' : ''));
    } else if (row.kind === 'goal_update') {
      label = b.reset ? 'Reset a goal' : 'Changed a goal';
      if (b.prev_title) lines.push('Was ' + b.prev_title);
      if (b.reset || b.prev_due) lines.push((b.reset ? 'Back at it. ' : '') + (b.due_on ? 'New date ' + day(b.due_on) : 'No end date now'));
    } else if (b.line) lines.push(b.line);
    var bar = row.kind === 'goal_missed' && b.pct ? h('div.gbar', h('span', { style: { width: Math.round(b.pct * 100) + '%' } })) : null;
    return h('div.post-goal', icon(TARGET, 'pg-icon'),
      h('div.grow', h('div.label', label), h('div.post-title', b.title || 'A goal'), bar,
        lines.map(function (l) { return h('div.sub', l); })));
  }

  function menu(row, card, opts) {
    var actions;
    var note = row.kind === 'note';
    if (/^goal_/.test(row.kind)) {
      actions = [{ id: 'open-goal', label: 'Open goal', fn: function () { KD.nav.go('goal', row.goal_id); } }];
    } else {
      var priv = row.visibility === 'private';
      actions = [
        { id: 'visibility', label: priv ? 'Share with friends' : 'Make private', fn: function () {
          KD.social.setVisibility(row.id, priv ? 'members' : 'private').then(function () {
            row.visibility = priv ? 'members' : 'private';
            KD.toast(priv ? 'Shared with friends' : 'Only you can see this post now');
            card.replaceWith(KD.postCard(row, opts));
            KD.sync.run({ pull: false });
          });
        } },
        note ? null : { id: 'open-workout', label: 'Open workout', fn: function () { KD.nav.go('history', row.session_id); } },
        { id: 'remove', label: note ? 'Delete post' : 'Remove from timeline', danger: true, fn: function () {
          KD.confirm('Remove this post?', 'Remove post', function () {
            KD.social.remove(row.id).then(function () {
              KD.toast(note ? 'Post removed' : 'Post removed. The workout stays in your history.');
              KD.sync.run({ pull: false });
              if (opts.onRemoved) opts.onRemoved(row); else card.remove();
            });
          });
        } }
      ];
    }
    KD.sheet({ title: /^goal_/.test(row.kind) ? 'Your goal post' : 'Your post', actions: actions.filter(Boolean) });
  }

  /* A friend card: name, photo, bio, and the stats that were shared.
   * c: { workouts, streak, perWeek, top [{ name, weight, reps }], height_cm,
   * weight_kg, age }, any of them missing. opts: { badge, best, none }. */
  KD.friendCard = function (prof, c, opts) {
    c = c || {};
    opts = opts || {};
    var u = KD.prefs.get('units');
    var nums = [];
    if (c.workouts != null) nums.push(h('div', h('div.v', String(c.workouts)), h('div.k', 'workouts')));
    if (c.streak != null) nums.push(h('div', h('div.v', String(c.streak)), h('div.k', 'week streak')));
    if (c.perWeek != null) nums.push(h('div', h('div.v', String(c.perWeek)), h('div.k', 'a week')));
    var body = [];
    if (c.height_cm) body.push(h('span.chip#fc-height', KD.units.formatHeight(Number(c.height_cm), u)));
    if (c.weight_kg) body.push(h('span.chip#fc-weight', KD.units.format(Number(c.weight_kg), u)));
    if (c.age) body.push(h('span.chip#fc-age', c.age + ' years old'));
    var top = c.top || [];
    return h('div.card.statcard.friendcard#friend-card',
      h('div.row', KD.avatar(prof),
        h('div.grow', h('div.sc-name', (prof && prof.display_name) || 'You'), prof && prof.handle ? h('div.sub', '@' + prof.handle) : null),
        opts.badge ? h('span.badge' + (opts.best ? '.best' : ''), opts.badge) : null),
      prof && prof.bio ? h('p.small.bio', prof.bio) : null,
      body.length ? h('div.chips.fc-body', body) : null,
      nums.length ? h('div.sc-big', nums) : h('p.small.muted', opts.none || 'No stats shared.'),
      top.length ? h('div.sc-lifts', top.map(function (t) {
        return h('div.sc-lift', h('span', t.name), h('strong', KD.units.format(t.weight, u) + ' x ' + t.reps));
      })) : null);
  };

  KD.postCard = function (row, opts) {
    opts = opts || {};
    var u = KD.prefs.get('units');
    var count = h('span.pa-count', row.like_count ? String(row.like_count) : '');
    var heartBtn = h('button.pa.cheer' + (row.liked ? '.on' : ''), { type: 'button', 'aria-pressed': row.liked ? 'true' : 'false',
      'aria-label': row.liked ? 'Take back your cheer' : 'Cheer', onclick: function () { toggle(!row.liked); } },
      KD.icons.heart(), count);
    var burst = h('div.post-burst', { 'aria-hidden': 'true' }, KD.icons.heart());
    // A friend's post you have not cheered yet gets a nudge in Kindred's voice.
    var hint = mine(row) ? null : h('span.pa-hint', KD.voice.pick('props', row.id));

    function draw() {
      heartBtn.classList.toggle('on', row.liked);
      heartBtn.setAttribute('aria-pressed', row.liked ? 'true' : 'false');
      heartBtn.setAttribute('aria-label', row.liked ? 'Take back your cheer' : 'Cheer');
      count.textContent = row.like_count ? String(row.like_count) : '';
      if (hint) hint.hidden = !!row.liked;
    }
    function toggle(on) {
      var p = KD.social.cheer(row, on);
      draw();
      if (on) { KD.haptic(); heartBtn.classList.remove('pop'); void heartBtn.offsetWidth; heartBtn.classList.add('pop'); }
      p.then(draw, function (e) { draw(); KD.toast(e.message); });
    }

    var head = h('div.post-head',
      h('a.post-who', { href: KD.nav.href('person', row.user_id) }, KD.avatar(author(row)),
        h('span.grow', h('span.post-name', row.author_name || 'A member'),
          h('span.post-when', KD.posts.ago(row.created_at) + (row.visibility === 'private' ? ' · Only you' : '')))),
      mine(row) ? h('button.post-more', { type: 'button', 'aria-label': 'Post options', onclick: function () { menu(row, card, opts); } }, '⋯') : null);

    var card = h('article.card.post' + (row.visibility === 'private' ? '.private' : ''), { dataset: { post: row.id, kind: row.kind } },
      head,
      h('div.post-body', /^goal_/.test(row.kind) ? goalBody(row) : row.kind === 'note' ? h('p.post-note', row.caption || '') : workoutBody(row, u, opts.full)),
      burst,
      h('div.post-actions', heartBtn,
        opts.full ? h('span.pa.static', KD.icons.bubble(), h('span.pa-count', row.comment_count ? String(row.comment_count) : ''))
          : h('a.pa.comments', { href: KD.nav.href('post', row.id), 'aria-label': row.comment_count ? plural(row.comment_count, 'comment') : 'Comment' },
            KD.icons.bubble(), h('span.pa-count', row.comment_count ? String(row.comment_count) : '')),
        hint));
    draw();

    // Double-tap the card to cheer (never to take a cheer back).
    KD.gestures.doubleTap(card, function (e) {
      if (e.target.closest('a, button')) return;
      burst.classList.remove('go'); void burst.offsetWidth; burst.classList.add('go');
      if (!row.liked) toggle(true);
    });
    return card;
  };
})();
