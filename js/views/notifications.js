/* Notifications tab.
 *   #notifications
 * Cheers and comments on your posts, goal reminders and program check-ins
 * land here. The list itself arrives with the notifications update; until
 * then this says what is coming. */
(function () {
  var KD = window.KD;
  var h = KD.h;

  KD.views.notifications = {
    render: function (main) {
      main.appendChild(h('header.page', h('h1#notifications-title', 'Notifications')));
      main.appendChild(h('div.empty#notifications-empty',
        h('p', 'Nothing yet.'),
        h('p.sub', 'Cheers and comments on your posts, goal deadlines and your next phase show up here.')));
    }
  };
})();
